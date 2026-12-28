// 동기화의 머리: 이 기기의 Store와 인터넷 저장소(backend)를 맞춘다.
// backend는 바꿔 끼울 수 있다(실제로는 Firebase, 시험 때는 가짜).
//   backend.listen(uid, coll, cb(items, {fromCache})) → 그만 듣기 함수
//   backend.write(uid, ops[{type:'set'|'delete', coll, id, data}]) → Promise
function createSync(store, backend, opts) {
  opts = opts || {};
  const COLLS = ['lists', 'tasks', 'holidays'];
  const MKEY = 'monthly-planner.mergedUid';
  const OKEY = 'monthly-planner.ownerUid'; // 이 기기 일정의 주인 계정
  const ls = opts.storage || localStorage;
  const emit = s => { if (opts.onStatus) opts.onStatus(s); };
  // 속 깊은 곳(반복 규칙 등)까지 이름 순서를 맞춰서 비교한다.
  const sortDeep = v => Array.isArray(v) ? v.map(sortDeep)
    : (v && typeof v === 'object') ? Object.keys(v).sort().reduce((o, k) => { o[k] = sortDeep(v[k]); return o; }, {}) : v;
  const stable = o => JSON.stringify(sortDeep(o));
  const mapOf = items => new Map(items.map(x => [x.id, stable(x)]));

  let uid = null, merged = false, applying = false;
  let synced = {};        // coll → Map(id → 마지막으로 맞춘 모양)
  let remote = {};        // coll → 인터넷에서 받은 목록
  let serverSeen = {};    // coll → 인터넷에서 한 번이라도 받았나
  let unsubs = [];

  // 이 기기에서 바뀐 것을 올린다.
  function push() {
    if (!uid || !merged || applying) return;
    const ops = [];
    COLLS.forEach(c => {
      if (!synced[c]) return; // 아직 한 번도 못 받은 목록은 건드리지 않는다
      const cur = mapOf(store.raw(c));
      cur.forEach((js, id) => {
        if (synced[c].get(id) !== js) { ops.push({ type: 'set', coll: c, id, data: JSON.parse(js) }); synced[c].set(id, js); }
      });
      [...synced[c].keys()].forEach(id => {
        if (!cur.has(id)) { ops.push({ type: 'delete', coll: c, id }); synced[c].delete(id); }
      });
    });
    if (!ops.length) return;
    emit({ state: 'saving' });
    Promise.resolve(backend.write(uid, ops))
      .then(() => emit({ state: 'synced' }))
      .catch(e => emit({ state: 'error', message: e && e.message }));
  }

  // 받은 것으로 이 기기를 바꾼다(올리지는 않는다).
  function apply(parts) {
    applying = true;
    const ok = store.replaceCollections(parts);
    applying = false;
    if (ok) Object.keys(parts).forEach(c => { synced[c] = mapOf(store.raw(c)); });
    return ok;
  }

  // 이 기기에서 처음 로그인할 때: 인터넷 것 + 이 기기에만 있던 것을 합친다.
  function merge() {
    // 이 기기 일정이 다른 계정 것이면 합치지 않고 이 계정의 인터넷 일정만 쓴다(남의 일정이 섞여 올라가지 않게).
    const owner = ls.getItem(OKEY);
    if (owner && owner !== uid) {
      COLLS.forEach(c => { synced[c] = mapOf(remote[c]); });
      applying = true;
      store.replaceCollections({
        lists: remote.lists.length ? remote.lists : [
          { id: 'inbox', name: '기본함', color: '#4772FA' }, { id: 'personal', name: '개인함', color: '#3DBE8B' }],
        tasks: remote.tasks, holidays: remote.holidays,
      });
      applying = false;
      merged = true;
      ls.setItem(MKEY, uid); ls.setItem(OKEY, uid);
      push(); // 함이 비어 있던 새 계정이면 기본 함만 올라간다
      emit({ state: 'synced' });
      return;
    }
    const rl = remote.lists, idMap = {};
    const lists = rl.slice();
    store.raw('lists').forEach(l => {
      if (rl.some(r => r.id === l.id)) return;
      const same = rl.find(r => r.name === l.name && r.kind === l.kind); // 함은 함끼리, 폴더는 폴더끼리
      if (same) idMap[l.id] = same.id; else lists.push(Object.assign({}, l));
    });
    const hasDefault = rl.some(r => r.isDefault);
    lists.slice(rl.length).forEach(l => { // 이 기기에만 있던 함
      if (idMap[l.folder]) l.folder = idMap[l.folder];
      if (hasDefault && l.isDefault) l.isDefault = false; // 새 일정의 기본 함은 하나만
    });
    const rt = new Set(remote.tasks.map(t => t.id));
    const tasks = remote.tasks.concat(store.raw('tasks')
      .filter(t => !rt.has(t.id))
      .map(t => idMap[t.listId] ? Object.assign({}, t, { listId: idMap[t.listId], updatedAt: Date.now() }) : t));
    const rhId = new Set(remote.holidays.map(h => h.id));
    const rhKey = new Set(remote.holidays.map(h => h.date + '|' + h.name));
    const holidays = remote.holidays.concat(store.raw('holidays')
      .filter(h => !rhId.has(h.id) && !rhKey.has(h.date + '|' + h.name)));

    COLLS.forEach(c => { synced[c] = mapOf(remote[c]); }); // 인터넷에 있는 것 기준
    applying = true;
    store.replaceCollections({ lists: lists.length ? lists : store.raw('lists'), tasks, holidays });
    applying = false;
    merged = true;
    ls.setItem(MKEY, uid); ls.setItem(OKEY, uid);
    push(); // 이 기기에만 있던 것을 올린다
    emit({ state: 'synced' });
  }

  function onRemote(c, items, meta) {
    remote[c] = items;
    if (!merged) {
      if (!meta.fromCache) serverSeen[c] = true;
      if (COLLS.every(k => serverSeen[k])) merge();
      return;
    }
    const m = mapOf(items);
    const same = synced[c] && m.size === synced[c].size && [...m].every(([id, js]) => synced[c].get(id) === js);
    if (!same && !(c === 'lists' && !items.length)) apply({ [c]: items }); // 함이 0개인 일은 없다고 보고 무시
    emit({ state: meta.fromCache ? 'offline' : 'synced' });
  }

  store.onChange(push);

  return {
    start(newUid) {
      this.stop(true);
      uid = newUid;
      merged = ls.getItem(MKEY) === uid;
      synced = {}; remote = {}; serverSeen = {};
      emit({ state: merged ? 'synced' : 'merging' });
      unsubs = COLLS.map(c => backend.listen(uid, c, (items, meta) => onRemote(c, items, meta || {})));
    },
    stop(keepFlag) {
      unsubs.forEach(u => u && u());
      unsubs = [];
      if (!keepFlag && uid) ls.removeItem(MKEY); // 로그아웃 뒤 다시 들어오면 다시 합친다
      uid = null; merged = false;
    },
    push,
  };
}
if (typeof window !== 'undefined') window.createSync = createSync;
