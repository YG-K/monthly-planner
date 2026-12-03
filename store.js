// 저장소: 지금은 이 기기(브라우저) 안에 저장한다. 5단계에서 Firebase 동기화를 여기에 붙인다.
const Store = (() => {
  const KEY = 'monthly-planner.v1';
  const listeners = [];
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const now = () => Date.now();
  let state;

  function defaults() {
    return {
      version: 1,
      lists: [
        { id: 'inbox', name: '기본함', color: '#4772FA', updatedAt: now() },
        { id: 'personal', name: '개인함', color: '#3DBE8B', updatedAt: now() }, // 고정 id: 기기마다 같은 함이 되게
      ],
      tasks: [],
      holidays: [], // 직접 넣은 쉬는 날
      prefs: { hidden: [], lastList: 'inbox', sideOpen: false, showPublicHolidays: true },
    };
  }

  function normalize(s) {
    if (!s || !Array.isArray(s.lists) || !Array.isArray(s.tasks) || !s.lists.length) return null;
    // 불러온 백업 파일이 이상한 값을 넣지 못하게 모양을 맞춘다.
    const safeId = v => String(v).replace(/[^\w-]/g, '') || uid();
    const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v);
    s.lists.forEach(l => {
      l.id = safeId(l.id);
      l.name = String(l.name || '함');
      if (!/^#[0-9a-f]{6}$/i.test(l.color)) l.color = '#8D9BAA';
    });
    s.tasks = s.tasks.filter(t => t && isDate(t.start));
    s.prefs = Object.assign({ hidden: [], lastList: s.lists[0].id, sideOpen: false, showPublicHolidays: true }, s.prefs || {});
    s.holidays = (Array.isArray(s.holidays) ? s.holidays : [])
      .filter(h => h && isDate(h.date))
      .map(h => ({ id: safeId(h.id), date: h.date, name: String(h.name || '쉬는 날').slice(0, 40), updatedAt: +h.updatedAt || 0 }));
    s.tasks.forEach(t => {
      t.id = safeId(t.id);
      t.listId = safeId(t.listId);
      t.title = String(t.title || '');
      t.note = String(t.note || '');
      if (!isDate(t.end)) t.end = t.start;
      t.priority = [0, 1, 2, 3].includes(t.priority) ? t.priority : 0;
      t.time = /^\d{2}:\d{2}$/.test(t.time) ? t.time : '';
      t.endTime = /^\d{2}:\d{2}$/.test(t.endTime) ? t.endTime : '';
      if (!['none', 'daily', 'weekly', 'monthly', 'yearly', 'custom'].includes(t.repeat)) t.repeat = 'none';
      if (t.repeat === 'custom') t.rule = Rule.clean(t.rule, t.start); else delete t.rule;
      t.until = isDate(t.until) ? t.until : '';
      t.createdAt = +t.createdAt || 0;
      t.end = t.end || t.start;
      t.repeat = t.repeat || 'none';
      t.doneDates = Array.isArray(t.doneDates) ? t.doneDates.filter(isDate) : [];
      t.priority = t.priority || 0;
      if (t.allDay === undefined) t.allDay = true;
    });
    return s;
  }

  function load() {
    try { state = normalize(JSON.parse(localStorage.getItem(KEY))); } catch (e) { state = null; }
    if (!state) state = defaults();
  }

  function save() {
    localStorage.setItem(KEY, JSON.stringify(state));
    listeners.forEach(f => f());
  }

  const api = {
    get lists() { return state.lists; },
    get tasks() { return state.tasks; },
    get prefs() { return state.prefs; },
    get holidays() { return state.holidays; },
    addHoliday(date, name) {
      const h = { id: uid(), date, name: name || '쉬는 날', updatedAt: now() };
      state.holidays.push(h); save(); return h;
    },
    deleteHoliday(id) {
      const i = state.holidays.findIndex(h => h.id === id);
      if (i < 0) return null;
      const [h] = state.holidays.splice(i, 1); save(); return h;
    },
    restoreHoliday(h) { state.holidays.push(h); save(); },
    onChange(f) { listeners.push(f); },
    list(id) { return state.lists.find(l => l.id === id) || state.lists[0]; },
    task(id) { return state.tasks.find(t => t.id === id); },

    addTask(data) {
      const t = Object.assign({
        id: uid(), title: '', note: '', listId: state.lists[0].id,
        start: D.today(), end: null, allDay: true, time: '', endTime: '',
        repeat: 'none', until: '', priority: 0, done: false, doneDates: [],
        createdAt: now(),
      }, data);
      t.end = t.end || t.start;
      t.updatedAt = now();
      state.tasks.push(t);
      save();
      return t;
    },
    updateTask(id, patch) {
      const t = api.task(id); if (!t) return;
      Object.assign(t, patch, { updatedAt: now() });
      if (t.end < t.start) t.end = t.start;
      save();
    },
    deleteTask(id) {
      const i = state.tasks.findIndex(t => t.id === id);
      if (i < 0) return null;
      const [t] = state.tasks.splice(i, 1);
      save();
      return t;
    },
    restoreTask(t) { state.tasks.push(t); save(); },
    toggleDone(id, date) {
      const t = api.task(id); if (!t) return;
      if (t.repeat === 'custom' && t.rule && t.rule.basis === 'done') {
        // 완료일 기준: 지금 회차를 끝내면 끝낸 날부터 다음 회차를 잡는다.
        const len = D.diff(t.start, t.end);
        if (t.doneDates.includes(date)) {
          t.doneDates = t.doneDates.filter(d => d !== date);
          const latest = t.doneDates.reduce((a, b) => (b > a ? b : a), '');
          if (date > latest && date < t.start) { t.start = date; t.end = D.addDays(date, len); } // 마지막 완료를 취소하면 그 회차로 돌아감
        } else if (date === t.start) {
          t.doneDates = t.doneDates.concat(date);
          let next = Rule.nextFromDone(t, D.today()); // 실제로 끝낸 날(오늘)부터 셈
          if (next <= date) next = Rule.nextFromDone(t, date); // 미리 끝냈으면 그 회차 날부터
          t.start = next; t.end = D.addDays(next, len);
        }
      } else if (t.repeat && t.repeat !== 'none') {
        const s = new Set(t.doneDates);
        s.has(date) ? s.delete(date) : s.add(date);
        t.doneDates = [...s];
      } else {
        t.done = !t.done;
      }
      t.updatedAt = now();
      save();
    },

    addList(name, color) {
      const l = { id: uid(), name, color, updatedAt: now() };
      state.lists.push(l); save(); return l;
    },
    updateList(id, patch) {
      const l = state.lists.find(x => x.id === id); if (!l) return;
      Object.assign(l, patch, { updatedAt: now() }); save();
    },
    deleteList(id) {
      if (id === state.lists[0].id) return; // 첫 함(기본함)은 지우지 않는다
      const def = state.lists[0].id;
      state.tasks.forEach(t => { if (t.listId === id) { t.listId = def; t.updatedAt = now(); } });
      state.lists = state.lists.filter(l => l.id !== id);
      state.prefs.hidden = state.prefs.hidden.filter(h => h !== id);
      if (state.prefs.lastList === id) state.prefs.lastList = def;
      save();
    },
    toggleHidden(id) {
      const h = new Set(state.prefs.hidden);
      h.has(id) ? h.delete(id) : h.add(id);
      state.prefs.hidden = [...h]; save();
    },
    setPref(k, v) { state.prefs[k] = v; save(); },

    exportJSON() { return JSON.stringify(state, null, 2); },
    importJSON(text) {
      const s = normalize(JSON.parse(text));
      if (!s) throw new Error('백업 파일 모양이 맞지 않습니다');
      const old = JSON.stringify(state);
      state = s; save();
      return old;
    },
    replaceRaw(text) { state = normalize(JSON.parse(text)); save(); },

    // ----- 동기화(sync-core.js)용 -----
    raw(coll) { return state[coll]; },
    // 받은 목록으로 통째로 바꾼다. 모양이 이상하면 바꾸지 않는다.
    replaceCollections(parts) {
      const next = normalize(JSON.parse(JSON.stringify(Object.assign({}, state, parts))));
      if (!next) return false;
      state = next; save(); return true;
    },
  };

  load();
  return api;
})();
