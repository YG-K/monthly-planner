(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tint = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const PRIO = [
    { name: '없음', color: '#9aa0aa' },
    { name: '낮음', color: '#4772FA' },
    { name: '보통', color: '#F5A623' },
    { name: '높음', color: '#E5484D' },
  ];
  const SWATCHES = ['#4772FA', '#3DBE8B', '#F5C242', '#FF8A3D', '#F25F5C', '#B062E8',
    '#3BB4D8', '#E86AA6', '#2E9E6B', '#7A6CF0', '#A0785A', '#8D9BAA'];
  const REPEAT = [['none', '반복 안 함'], ['daily', '매일'], ['weekly', '매주'], ['monthly', '매월'], ['yearly', '매년'], ['custom', '사용자 지정…']];

  /* ---------- 공휴일: 한국 공휴일(holidays.js) + 직접 넣은 쉬는 날 ---------- */
  const HOL_KEY = 'monthly-planner.holidays';
  const HOL_COLOR = '#E5484D';
  let publicHol = [], publicHolUpdated = '';
  try {
    const c = JSON.parse(localStorage.getItem(HOL_KEY));
    if (c && Array.isArray(c.items)) { publicHol = c.items; publicHolUpdated = c.updatedAt || ''; }
  } catch (e) { /* 담아 둔 것이 없으면 그냥 넘어간다 */ }

  function loadPublicHolidays() {
    try {
      const j = window.PUBLIC_HOLIDAYS; // holidays.js 가 넣어 준다
      if (!j || !Array.isArray(j.items) || !j.items.length) return;
      publicHol = j.items
        .filter(h => h && /^\d{4}-\d{2}-\d{2}$/.test(h.date))
        .map(h => ({ date: h.date, name: String(h.name || '공휴일').slice(0, 40) }));
      publicHolUpdated = String(j.updatedAt || '');
      localStorage.setItem(HOL_KEY, JSON.stringify({ updatedAt: publicHolUpdated, items: publicHol }));
    } catch (e) { /* 이상하면 담아 둔 공휴일을 쓴다 */ }
  }

  // 반복의 '주말 건너뛰기'·'근무일'이 쓰는 쉬는 날(한국 공휴일은 달력에서 숨겨도 쉬는 날로 친다)
  let offSet = new Set();
  function refreshOff() { offSet = new Set(publicHol.map(h => h.date).concat(Store.holidays.map(h => h.date))); }
  OffDays.extra = d => offSet.has(d);

  function holidaysIn(from, to) {
    const out = [];
    if (Store.prefs.showPublicHolidays) publicHol.forEach(h => {
      if (h.date >= from && h.date <= to) out.push({ holiday: true, custom: false, date: h.date, end: h.date, name: h.name, key: `hol|p|${h.date}|${h.name}` });
    });
    Store.holidays.forEach(h => {
      if (h.date >= from && h.date <= to) out.push({ holiday: true, custom: true, id: h.id, date: h.date, end: h.date, name: h.name, key: `hol|c|${h.id}` });
    });
    return out;
  }

  const weeksEl = $('#weeks');
  let today = D.today(); // 밤 12시가 지나면 checkToday 가 바꾼다
  const t0 = D.parse(today);
  // start 가 있으면 그 주부터 weeks 줄을 보여 준다(휠로 한 주씩 옮긴 상태). 없으면 그 달 전체를 보여 준다.
  const view = { y: t0.getFullYear(), m: t0.getMonth(), start: null, weeks: 0 };
  let grid = { start: today, weeks: 5 };
  let occMap = new Map();
  let suppressClick = false;
  let slide = null; // 손가락으로 달력을 위아래로 미는 중

  /* ================= 달력 그리기 ================= */
  // 화면 한가운데 날짜가 속한 달을 제목으로 쓴다
  function monthFrom(start, weeks) {
    const mid = D.parse(D.addDays(start, Math.floor(weeks * 7 / 2)));
    view.y = mid.getFullYear(); view.m = mid.getMonth();
  }
  function showTitle() {
    $('#title').textContent = `${view.y}년 ${view.m + 1}월`;
    document.title = `${view.y}년 ${view.m + 1}월 · 월간 일정`;
  }

  function render() {
    if (slide && !slide.settling) return; // 손가락으로 미는 중이면 손을 뗀 뒤에 그린다
    if (slide) { clearTimeout(slide.timer); slide = null; weeksEl.classList.remove('sliding', 'settle'); }
    refreshOff();
    if (view.start) monthFrom(view.start, view.weeks);
    showTitle();

    const first = new Date(view.y, view.m, 1);
    const daysIn = new Date(view.y, view.m + 1, 0).getDate();
    const weeks = view.start ? view.weeks : Math.ceil((first.getDay() + daysIn) / 7);
    const start = view.start || D.addDays(D.key(first), -first.getDay());
    grid = { start, weeks };
    const { html, occs } = rowsHTML(start, weeks);
    occMap = new Map(occs.map(o => [o.key, o]));
    weeksEl.innerHTML = html;
  }

  // start 부터 weeks 줄을 그린다. 한 줄 높이는 지금 화면(grid.weeks 줄)에 맞춘다.
  function rowsHTML(start, weeks) {
    const end = D.addDays(start, weeks * 7 - 1);
    const cs = getComputedStyle(document.documentElement);
    const laneH = parseFloat(cs.getPropertyValue('--lane'));
    const numH = parseFloat(cs.getPropertyValue('--daynum'));
    const rowH = weeksEl.clientHeight / grid.weeks;
    const lanesFit = Math.max(1, Math.floor((rowH - numH - 2) / laneH));

    const hidden = new Set(Store.prefs.hidden);
    const occs = [];
    Store.tasks.forEach(t => { if (!hidden.has(t.listId)) occs.push(...expandTask(t, start, end)); });
    const hols = holidaysIn(start, end);
    const offDays = new Set(hols.map(h => h.date));
    occs.push(...hols);

    let html = '';
    for (let w = 0; w < weeks; w++) {
      const ws = D.addDays(start, w * 7), we = D.addDays(ws, 6);
      let bg = '';
      for (let i = 0; i < 7; i++) {
        const k = D.addDays(ws, i), d = D.parse(k);
        const cls = ['cell'];
        if (d.getMonth() !== view.m) cls.push('other');
        if (i === 0 || i === 6) cls.push('weekend');
        if (k === today) cls.push('today');
        if (offDays.has(k)) cls.push('hol');
        const lab = d.getDate() === 1 ? `${d.getMonth() + 1}월 1일` : d.getDate();
        bg += `<div class="${cls.join(' ')}" data-date="${k}"><div class="num"><span>${lab}</span></div></div>`;
      }
      html += `<div class="week" data-w="${w}"><div class="bg">${bg}</div><div class="fg">${layoutWeek(ws, we, occs, lanesFit)}</div></div>`;
    }
    return { html, occs };
  }

  function sortOcc(a, b) {
    if (a.holiday || b.holiday) return (b.holiday ? 1 : 0) - (a.holiday ? 1 : 0);
    return (a.done - b.done)
      || (b.task.allDay - a.task.allDay)
      || (a.task.allDay ? 0 : (a.task.time || '').localeCompare(b.task.time || ''))
      || (b.task.priority - a.task.priority)
      || (a.task.createdAt - b.task.createdAt);
  }

  function layoutWeek(ws, we, occs, lanesFit) {
    const items = occs.filter(o => o.date <= we && o.end >= ws).map(o => {
      const s = D.max(o.date, ws), e = D.min(o.end, we);
      return { o, col: D.diff(ws, s), span: D.diff(s, e) + 1, contL: o.date < ws, contR: o.end > we };
    });
    items.sort((a, b) => ((b.o.holiday ? 1 : 0) - (a.o.holiday ? 1 : 0)) || (a.col - b.col) || (b.span - a.span) || sortOcc(a.o, b.o));

    const lanes = [];
    items.forEach(it => {
      let l = 0;
      for (; ; l++) {
        lanes[l] = lanes[l] || Array(7).fill(false);
        let free = true;
        for (let c = it.col; c < it.col + it.span; c++) if (lanes[l][c]) { free = false; break; }
        if (free) break;
      }
      for (let c = it.col; c < it.col + it.span; c++) lanes[l][c] = true;
      it.lane = l;
    });

    const visible = lanes.length > lanesFit ? lanesFit - 1 : lanesFit;
    const hiddenCount = Array(7).fill(0);
    let out = '';
    items.forEach(it => {
      if (it.lane >= visible) {
        for (let c = it.col; c < it.col + it.span; c++) hiddenCount[c]++;
        return;
      }
      out += evHTML(it);
    });
    hiddenCount.forEach((n, c) => {
      if (n) out += `<div class="more" style="grid-column:${c + 1};grid-row:${visible + 1}" data-date="${D.addDays(ws, c)}">+${n}개</div>`;
    });
    return out;
  }

  function evHTML(it) {
    const { o } = it;
    if (o.holiday) {
      return `<div class="ev hol${o.custom ? ' custom' : ''}" data-key="${esc(o.key)}" title="${esc(o.name)}${o.custom ? ' (직접 넣은 쉬는 날)' : ''}"
        style="grid-column:${it.col + 1}/span 1;grid-row:${it.lane + 1};--c:${HOL_COLOR}"><span class="t">${esc(o.name)}</span></div>`;
    }
    const t = o.task;
    const list = Store.list(t.listId);
    const cls = ['ev'];
    if (o.done) cls.push('done');
    if (it.contL) cls.push('contL');
    if (it.contR) cls.push('contR');
    const tm = !t.allDay && t.time && !it.contL ? `<span class="tm">${t.time}</span>` : '';
    return `<div class="${cls.join(' ')}" data-key="${esc(o.key)}" title="${esc(t.title)}"
      style="grid-column:${it.col + 1}/span ${it.span};grid-row:${it.lane + 1};--c:${list.color};--pc:${PRIO[t.priority].color};background:${tint(list.color, 0.2)}">
      <span class="ck${o.done ? ' on' : ''}"></span>${tm}<span class="t">${esc(t.title) || '(제목 없음)'}</span></div>`;
  }

  /* ================= 옆 칸: 함 목록 ================= */
  function renderSide() {
    document.body.classList.toggle('side-open', !!Store.prefs.sideOpen);
    const hidden = new Set(Store.prefs.hidden);
    const counts = {};
    Store.tasks.forEach(t => { counts[t.listId] = (counts[t.listId] || 0) + 1; });
    const def = Store.defaultList, folders = Store.folders, folded = new Set(Store.prefs.folded);
    const folderOf = l => (folders.some(f => f.id === l.folder) ? l.folder : ''); // 없어진 폴더면 밖에 있는 것으로 본다
    const row = l => `
      <li data-id="${l.id}" data-in="${folderOf(l)}" class="${hidden.has(l.id) ? 'off' : ''}" style="--c:${l.color}">
        <button class="sw" title="달력에 보이기/숨기기" aria-label="${esc(l.name)} 보이기/숨기기"></button>
        <span class="nm" title="누르면 고치기, 끌면 폴더로 옮기기">${esc(l.name)}</span>
        ${def === l ? '<span class="df" title="새 일정을 쓸 때 먼저 골라지는 함">새 일정</span>' : ''}
        <span class="cnt">${counts[l.id] || ''}</span>
      </li>`;
    $('#lists').innerHTML = folders.map(f => {
      const inside = Store.lists.filter(l => l.folder === f.id), shut = folded.has(f.id);
      const off = inside.length > 0 && inside.every(l => hidden.has(l.id));
      return `
      <li data-folder="${f.id}" class="folder${shut ? ' shut' : ''}${off ? ' off' : ''}">
        <button class="arr" aria-label="${esc(f.name)} 접기/펼치기" aria-expanded="${!shut}"><svg viewBox="0 0 16 16" width="12" height="12"><path d="M3 5.5l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        <span class="nm" title="접기/펼치기">${esc(f.name)}</span>
        ${inside.length ? `<button class="eye" title="폴더 안의 함 모두 보이기/숨기기" aria-label="${esc(f.name)} 폴더 모두 보이기/숨기기"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="1.9"/>${off ? '<path d="M3 13.5l10-11"/>' : ''}</svg></button>` : ''}
        <button class="edit" title="폴더 고치기" aria-label="${esc(f.name)} 폴더 고치기"><svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><circle cx="3.5" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="12.5" cy="8" r="1.3"/></svg></button>
      </li>${shut ? '' : inside.map(row).join('') || `<li class="empty" data-in="${f.id}">여기로 함을 끌어 넣으세요</li>`}`;
    }).join('') + Store.lists.filter(l => !folderOf(l)).map(row).join('') + '<li class="out" data-in="">폴더 밖으로 빼기</li>';
    const upd = publicHolUpdated ? `공휴일 정보: ${publicHolUpdated.slice(0, 10)} 기준` : '아직 공휴일 정보를 받지 못했습니다';
    renderSync();
    $('#holSide').innerHTML = `
      <li data-act="pub" class="${Store.prefs.showPublicHolidays ? '' : 'off'}" style="--c:${HOL_COLOR}" title="${esc(upd)}">
        <button class="sw" aria-label="한국 공휴일 보이기/숨기기"></button>
        <span class="nm">한국 공휴일</span><span class="cnt">${publicHol.length ? '' : '정보 없음'}</span>
      </li>
      <li data-act="custom" style="--c:${HOL_COLOR}">
        <button class="sw plus" aria-label="쉬는 날 직접 넣기">+</button>
        <span class="nm">쉬는 날 직접 넣기</span><span class="cnt">${Store.holidays.length || ''}</span>
      </li>`;
  }

  $('#holSide').addEventListener('click', e => {
    const li = e.target.closest('li'); if (!li) return;
    if (li.dataset.act === 'pub') Store.setPref('showPublicHolidays', !Store.prefs.showPublicHolidays);
    else openHolidayManager();
  });

  /* ---------- 쉬는 날 직접 넣기 창 ---------- */
  function openHolidayManager(date) {
    const box = $('#modalBox');
    const close = () => { $('#modal').hidden = true; };
    const draw = keepDate => {
      const list = [...Store.holidays].sort((a, b) => a.date.localeCompare(b.date));
      box.innerHTML = `
        <h3>쉬는 날 직접 넣기</h3>
        <div class="p-meta" style="margin-bottom:10px">회사 휴일·임시공휴일처럼 공휴일 정보에 없는 날을 넣습니다. 달력에 빨간 날로 보입니다.</div>
        <div class="p-row"><input type="date" id="hDate" value="${keepDate || date || D.today()}"></div>
        <div class="p-row" style="margin-top:8px"><input class="q-input" id="hName" placeholder="이름 (예: 창립기념일)" maxlength="40" style="flex:1;width:auto"><button class="btn primary" id="hAdd">추가</button></div>
        <div class="hol-list">${list.length ? list.map(h => `
          <div class="hol-row"><span class="d">${h.date.slice(0, 4)}년 ${D.label(h.date)}</span><span class="t">${esc(h.name)}</span>
          <button class="icon-btn" data-del="${h.id}" aria-label="지우기"><svg viewBox="0 0 16 16" width="12" height="12"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div>`).join('')
          : '<div class="p-meta" style="padding:8px 0">아직 넣은 날이 없습니다</div>'}</div>
        <div class="m-foot"><button class="btn" id="hClose">닫기</button></div>`;
      const add = () => {
        const d = $('#hDate').value;
        if (!d) { $('#hDate').focus(); return; }
        Store.addHoliday(d, $('#hName').value.trim() || '쉬는 날');
        draw(d);
        $('#hName').focus();
      };
      $('#hAdd').onclick = add;
      $('#hName').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) add(); };
      $('#hClose').onclick = close;
      box.querySelector('.hol-list').onclick = e => {
        const b = e.target.closest('[data-del]'); if (!b) return;
        const h = Store.deleteHoliday(b.dataset.del);
        draw($('#hDate').value);
        if (h) toast(`'${h.name}'을 지웠습니다`, '되돌리기', () => { Store.restoreHoliday(h); if (!$('#modal').hidden) draw(); });
      };
    };
    draw();
    $('#modal').hidden = false;
    $('#modal').onclick = e => { if (e.target.id === 'modal') close(); };
    setTimeout(() => $('#hName').focus(), 0);
  }

  $('#lists').addEventListener('click', e => {
    const li = e.target.closest('li'); if (!li || suppressSideClick) return;
    const fid = li.dataset.folder;
    if (fid) {
      const ids = Store.lists.filter(l => l.folder === fid).map(l => l.id);
      if (e.target.closest('.edit')) openFolderEditor(fid);
      else if (e.target.closest('.eye')) Store.setHidden(ids, !ids.every(id => Store.prefs.hidden.includes(id)));
      else {
        const s = new Set(Store.prefs.folded);
        s.has(fid) ? s.delete(fid) : s.add(fid);
        Store.setPref('folded', [...s]);
      }
    } else if (!li.dataset.id) return;
    else if (e.target.closest('.sw')) Store.toggleHidden(li.dataset.id);
    else openListEditor(li.dataset.id);
  });
  $('#addList').onclick = () => openListEditor(null);
  $('#addFolder').onclick = () => openFolderEditor(null);

  /* ---------- 함을 끌어서 폴더에 넣고 빼기 (마우스는 바로, 손가락은 길게 눌러서) ---------- */
  let sideDrag = null, suppressSideClick = false;
  const listsEl = $('#lists');
  // 놓을 곳의 폴더 id. 폴더 밖이면 '', 함 목록을 벗어났으면 null
  function folderAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || !listsEl.contains(el)) return null;
    const li = el.closest('li');
    return li ? li.dataset.folder || li.dataset.in || '' : '';
  }
  listsEl.addEventListener('pointerdown', e => {
    const li = e.target.closest('li[data-id]');
    if (!li || e.button > 0 || !e.isPrimary || !Store.folders.length) return;
    sideDrag = { id: li.dataset.id, from: li.dataset.in, x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse', ghost: null, timer: null };
    if (sideDrag.touch) sideDrag.timer = setTimeout(() => startSideDrag(sideDrag.x, sideDrag.y), 300);
  });
  function startSideDrag(x, y) {
    const li = listsEl.querySelector(`li[data-id="${sideDrag.id}"]`);
    if (!li) { sideDrag = null; return; }
    const g = document.createElement('div');
    g.className = 'side-ghost';
    g.style.setProperty('--c', Store.list(sideDrag.id).color);
    g.textContent = Store.list(sideDrag.id).name;
    document.body.appendChild(g);
    sideDrag.ghost = g;
    li.classList.add('dragging');
    listsEl.classList.toggle('drag-in', !!sideDrag.from); // 폴더 안의 함이면 '밖으로 빼기' 칸을 보여 준다
    if (navigator.vibrate) navigator.vibrate(10);
    moveSideDrag(x, y);
  }
  function moveSideDrag(x, y) {
    sideDrag.ghost.style.left = (x + 10) + 'px';
    sideDrag.ghost.style.top = (y - 12) + 'px';
    const r = listsEl.getBoundingClientRect(); // 목록이 길면 끝에서 굴려 준다
    if (y < r.top + 20) listsEl.scrollTop -= 8; else if (y > r.bottom - 20) listsEl.scrollTop += 8;
    const to = folderAt(x, y);
    listsEl.querySelectorAll('li').forEach(li => {
      li.classList.toggle('drop', to !== null && to !== sideDrag.from && (li.dataset.folder || li.dataset.in || '') === to);
    });
  }
  window.addEventListener('pointermove', e => {
    if (!sideDrag) return;
    if (!sideDrag.ghost) {
      const dist = Math.hypot(e.clientX - sideDrag.x, e.clientY - sideDrag.y);
      if (sideDrag.touch) { if (dist > 8) { clearTimeout(sideDrag.timer); sideDrag = null; } return; }
      if (dist <= 5) return;
      startSideDrag(e.clientX, e.clientY);
      return;
    }
    moveSideDrag(e.clientX, e.clientY);
  });
  function endSideDrag(e, cancelled) {
    if (!sideDrag) return;
    const d = sideDrag; sideDrag = null;
    clearTimeout(d.timer);
    if (!d.ghost) return;
    const to = cancelled ? null : folderAt(e.clientX, e.clientY);
    d.ghost.remove();
    listsEl.classList.remove('drag-in');
    suppressSideClick = true; setTimeout(() => { suppressSideClick = false; }, 50);
    if (to === null || to === d.from) { renderSide(); return; }
    Store.updateList(d.id, { folder: to });
    const f = Store.folders.find(x => x.id === to);
    toast(f ? `'${Store.list(d.id).name}'을 '${f.name}' 폴더에 넣었습니다` : `'${Store.list(d.id).name}'을 폴더 밖으로 뺐습니다`,
      '되돌리기', () => Store.updateList(d.id, { folder: d.from }));
  }
  window.addEventListener('pointerup', e => endSideDrag(e, false));
  window.addEventListener('pointercancel', e => endSideDrag(e, true));
  // 손가락으로 끄는 동안에는 목록이 굴러가거나 메뉴가 뜨지 않게 한다.
  listsEl.addEventListener('touchmove', e => { if (sideDrag && sideDrag.ghost) e.preventDefault(); }, { passive: false });
  listsEl.addEventListener('contextmenu', e => { if (sideDrag && sideDrag.touch) e.preventDefault(); });

  $('#sideBtn').onclick = () => Store.setPref('sideOpen', !Store.prefs.sideOpen);
  $('#scrim').onclick = () => Store.setPref('sideOpen', false);

  function openFolderEditor(id) {
    const f = id ? Store.folders.find(x => x.id === id) : null;
    const box = $('#modalBox');
    const where = l => { const o = Store.folders.find(x => x.id === l.folder); return o && o !== f ? `지금 '${esc(o.name)}'` : ''; };
    box.innerHTML = `
      <h3>${f ? '폴더 고치기' : '새 폴더'}</h3>
      <input class="q-input" id="fName" placeholder="폴더 이름 (예: 회사)" value="${esc(f ? f.name : '')}" maxlength="30">
      <div class="p-lab" style="margin-top:12px">넣을 함 (나중에 끌어서 넣어도 됩니다)</div>
      <div class="f-lists">${Store.lists.map(l => `
        <label style="--c:${l.color}"><input type="checkbox" value="${l.id}"${f && l.folder === f.id ? ' checked' : ''}><i></i><span class="t">${esc(l.name)}</span><span class="p-meta">${where(l)}</span></label>`).join('')}</div>
      <div class="m-foot">
        ${f ? '<button class="danger" id="fDel">폴더 지우기</button>' : ''}
        <button class="btn" id="fCancel">취소</button>
        <button class="btn primary" id="fSave">저장</button>
      </div>`;
    const close = () => { $('#modal').hidden = true; };
    const save = () => {
      const name = $('#fName').value.trim(); if (!name) { $('#fName').focus(); return; }
      Store.saveFolder(id, name, [...box.querySelectorAll('.f-lists input:checked')].map(i => i.value));
      close();
    };
    $('#fSave').onclick = save;
    $('#fCancel').onclick = close;
    $('#fName').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) save(); };
    if (f) $('#fDel').onclick = () => {
      Store.deleteFolder(f.id);
      close();
      toast(`'${f.name}' 폴더를 지웠습니다. 안에 있던 함과 일정은 그대로 있습니다.`);
    };
    $('#modal').hidden = false;
    $('#modal').onclick = e => { if (e.target.id === 'modal') close(); };
    setTimeout(() => $('#fName').focus(), 0);
  }

  function openListEditor(id) {
    const l = id ? Store.lists.find(x => x.id === id) : null;
    let color = l ? l.color : SWATCHES[(Store.lists.length) % SWATCHES.length];
    const isDefault = l && l.id === Store.lists[0].id;
    const box = $('#modalBox');
    box.innerHTML = `
      <h3>${l ? '함 고치기' : '새 함'}</h3>
      <input class="q-input" id="lName" placeholder="함 이름 (예: 회사함)" value="${esc(l ? l.name : '')}" maxlength="30">
      <div class="swatches">${SWATCHES.map(c => `<button style="--c:${c}" data-c="${c}" aria-label="${c}"></button>`).join('')}</div>
      <div class="p-row"><span class="p-lab" style="margin:0">직접 고르기</span><input type="color" id="lColor" value="${color}"></div>
      ${Store.folders.length ? `<div class="p-row" style="margin-top:10px"><span class="p-lab" style="margin:0">폴더</span><select id="lFolder"><option value="">폴더 없음</option>${Store.folders.map(f => `<option value="${f.id}"${l && l.folder === f.id ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select></div>` : ''}
      <label class="r-check"><input type="checkbox" id="lDefault"${l && Store.defaultList === l ? ' checked' : ''}>새 일정의 기본으로 쓰기</label>
      <div class="m-foot">
        ${l && !isDefault ? '<button class="danger" id="lDel">함 지우기</button>' : ''}
        <button class="btn" id="lCancel">취소</button>
        <button class="btn primary" id="lSave">저장</button>
      </div>`;
    const mark = () => box.querySelectorAll('.swatches button').forEach(b => b.classList.toggle('on', b.dataset.c.toLowerCase() === color.toLowerCase()));
    mark();
    box.querySelector('.swatches').onclick = e => { const b = e.target.closest('button'); if (!b) return; color = b.dataset.c; $('#lColor').value = color; mark(); };
    $('#lColor').oninput = e => { color = e.target.value; mark(); };
    const close = () => { $('#modal').hidden = true; };
    const save = () => {
      const name = $('#lName').value.trim(); if (!name) { $('#lName').focus(); return; }
      const folder = $('#lFolder') ? $('#lFolder').value : '', wasDef = !!l && Store.defaultList === l, def = $('#lDefault').checked;
      const saved = l || Store.addList(name, color, folder);
      if (l) Store.updateList(l.id, { name, color, folder });
      if (def !== wasDef) Store.setDefaultList(saved.id, def);
      close();
    };
    $('#lSave').onclick = save;
    $('#lCancel').onclick = close;
    $('#lName').onkeydown = e => { if (e.key === 'Enter') save(); };
    if ($('#lDel')) $('#lDel').onclick = () => {
      const n = Store.tasks.filter(t => t.listId === l.id).length;
      Store.deleteList(l.id);
      close();
      toast(`'${l.name}'을 지웠습니다${n ? ` (할 일 ${n}개는 ${Store.lists[0].name}으로 옮김)` : ''}`);
    };
    $('#modal').hidden = false;
    $('#modal').onclick = e => { if (e.target.id === 'modal') close(); };
    setTimeout(() => $('#lName').focus(), 0);
  }

  /* ================= 빠른 추가 ================= */
  const quick = $('#quick');
  function openQuick(date, anchor) {
    closePops();
    // 정해 둔 기본 함이 있으면 그 함, 없으면 마지막에 쓴 함
    let listId = Store.defaultList ? Store.defaultList.id : Store.lists.some(l => l.id === Store.prefs.lastList) ? Store.prefs.lastList : Store.lists[0].id;
    quick.innerHTML = `
      <div class="ph q-head"><button class="icon-btn" id="qClose" aria-label="닫기"><svg viewBox="0 0 16 16" width="16" height="16"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button><span>${D.label(date)}에 추가</span></div>
      <input class="q-input" placeholder="할 일을 쓰고 Enter" maxlength="200">
      <div class="chips">${Store.lists.map(l => `<button class="chip" data-id="${l.id}" style="--c:${l.color};--tint:${tint(l.color, .15)}"><i></i>${esc(l.name)}</button>`).join('')}</div>
      <div class="q-hint">Enter 저장 · Esc 닫기</div>`;
    const mark = () => quick.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.id === listId));
    mark();
    quick.querySelector('.chips').onclick = e => { const c = e.target.closest('.chip'); if (!c) return; listId = c.dataset.id; mark(); quick.querySelector('input').focus(); };
    $('#qClose').onclick = closePops;
    const input = quick.querySelector('input');
    input.onkeydown = e => {
      if (e.key === 'Enter' && !e.isComposing) {
        const title = input.value.trim();
        if (!title) return;
        Store.setPref('lastList', listId);
        Store.addTask({ title, start: date, end: date, listId });
        closePops();
      }
    };
    placePop(quick, anchor);
    input.focus();
  }

  function placePop(pop, anchor) {
    pop.hidden = false;
    const w = pop.offsetWidth, h = pop.offsetHeight;
    let x = innerWidth / 2 - w / 2, y = innerHeight / 3;
    if (anchor) {
      const r = anchor.getBoundingClientRect();
      x = r.left; y = r.top + 26;
    }
    pop.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
  }

  function closePops() { quick.hidden = true; $('#dayPop').hidden = true; }

  /* ================= 하루 목록(+N개) ================= */
  function openDay(date, anchor) {
    closePops();
    const pop = $('#dayPop');
    const hidden = new Set(Store.prefs.hidden);
    const items = [];
    Store.tasks.forEach(t => { if (!hidden.has(t.listId)) items.push(...expandTask(t, date, date)); });
    items.sort(sortOcc);
    const hols = holidaysIn(date, date).map(h => `<div class="day-item hol-item" style="--c:${HOL_COLOR}">
        <span class="bar"></span><span class="t">${esc(h.name)}</span><span class="p-meta">${h.custom ? '직접 넣은 쉬는 날' : '공휴일'}</span></div>`).join('');
    pop.innerHTML = `<div class="ph">${D.label(date)}</div>` + hols + items.map(o => {
      const l = Store.list(o.task.listId);
      return `<div class="day-item${o.done ? ' done' : ''}" data-key="${esc(o.key)}" style="--c:${l.color};--pc:${PRIO[o.task.priority].color}">
        <span class="bar"></span><span class="ck${o.done ? ' on' : ''}"></span><span class="t">${esc(o.task.title) || '(제목 없음)'}</span>
        ${!o.task.allDay && o.task.time ? `<span class="p-meta">${o.task.time}</span>` : ''}</div>`;
    }).join('');
    pop.onclick = e => {
      const it = e.target.closest('.day-item'); if (!it || !it.dataset.key) return;
      const [id, d] = it.dataset.key.split('|');
      if (e.target.closest('.ck')) { Store.toggleDone(id, d); openDay(date, anchor); }
      else { closePops(); openPanel(id, d); }
    };
    placePop(pop, anchor);
  }

  /* ================= 상세 창 ================= */
  const panel = $('#panel');
  let panelTask = null, panelDate = null;

  function openPanel(id, date) {
    closePops();
    panelTask = id; panelDate = date;
    renderPanel();
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
  }
  function closePanel() {
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    panelTask = null;
  }

  function renderPanel() {
    const t = Store.task(panelTask);
    if (!t) { closePanel(); return; }
    const rep = t.repeat !== 'none';
    const custom = t.repeat === 'custom' && t.rule;
    const doneBasis = custom && t.rule.basis === 'done';
    const done = rep ? t.doneDates.includes(panelDate) : t.done;
    panel.innerHTML = `
      <div class="p-top">
        <button class="icon-btn" id="pClose" aria-label="닫기"><svg viewBox="0 0 16 16" width="16" height="16"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
        <span class="ck big${done ? ' on' : ''}" id="pCk" style="--pc:${PRIO[t.priority].color}" title="완료"></span>
        <input class="p-title" id="pTitle" value="${esc(t.title)}" placeholder="제목" maxlength="200">
      </div>
      <div class="p-sec"><div class="p-lab">함</div>
        <div class="chips" id="pLists" style="margin:0">${Store.lists.map(l => `<button class="chip${l.id === t.listId ? ' on' : ''}" data-id="${l.id}" style="--c:${l.color};--tint:${tint(l.color, .15)}"><i></i>${esc(l.name)}</button>`).join('')}</div>
      </div>
      <div class="p-sec"><div class="p-lab">날짜</div>
        <div class="p-row"><input type="date" id="pStart" value="${t.start}"> ~ <input type="date" id="pEnd" value="${t.end}"></div>
        <div class="p-row" style="margin-top:8px">
          <label><input type="checkbox" id="pAllDay" ${t.allDay ? 'checked' : ''}> 하루 종일</label>
          ${t.allDay ? '' : `<input type="time" id="pTime" value="${t.time}"> ~ <input type="time" id="pEndTime" value="${t.endTime}">`}
        </div>
      </div>
      <div class="p-sec"><div class="p-lab">반복</div>
        <div class="p-row">
          <select id="pRepeat">${REPEAT.map(([v, n]) => `<option value="${v}" ${t.repeat === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
          ${rep && !custom ? `<span>끝나는 날</span><input type="date" id="pUntil" value="${t.until}" min="${t.start}">` : ''}
          ${custom ? '<button class="btn" id="pRule">바꾸기</button>' : ''}
        </div>
        ${custom ? `<div class="r-sum" style="margin-top:8px">${esc(Rule.text(t.rule))}${t.until ? ` · ${t.until}까지` : ''}</div>` : ''}
        ${rep ? `<div class="p-meta" style="margin-top:6px">${doneBasis
          ? `완료일 기준: 이 회차를 끝내면 끝낸 날부터 다음 회차가 생깁니다`
          : `지금 연 회차: ${D.label(panelDate)} · 체크는 이 회차에만 적용됩니다`}</div>` : ''}
      </div>
      <div class="p-sec"><div class="p-lab">우선순위</div>
        <div class="prio" id="pPrio">${PRIO.map((p, i) => `<button data-p="${i}" class="${t.priority === i ? 'on' : ''}" style="--pc:${p.color}">${p.name}</button>`).join('')}</div>
      </div>
      <div class="p-sec"><div class="p-lab">메모</div>
        <textarea class="p-note" id="pNote" placeholder="메모">${esc(t.note)}</textarea>
      </div>
      <div class="p-foot">
        <button class="danger" id="pDel">${rep ? '반복 일정 전체 지우기' : '지우기'}</button>
        <span class="p-meta">고친 내용은 바로 저장됩니다</span>
      </div>`;

    const up = patch => Store.updateTask(t.id, patch);
    $('#pClose').onclick = closePanel;
    $('#pCk').onclick = () => Store.toggleDone(t.id, panelDate);
    $('#pTitle').oninput = e => up({ title: e.target.value });
    $('#pLists').onclick = e => { const c = e.target.closest('.chip'); if (c) up({ listId: c.dataset.id }); };
    $('#pStart').onchange = e => {
      if (!e.target.value) return;
      const len = D.diff(t.start, t.end);
      panelDate = rep ? panelDate : e.target.value;
      up({ start: e.target.value, end: D.addDays(e.target.value, len) });
    };
    $('#pEnd').onchange = e => { if (e.target.value) up({ end: D.max(e.target.value, t.start) }); };
    $('#pAllDay').onchange = e => up({ allDay: e.target.checked, time: e.target.checked ? '' : (t.time || '09:00') });
    if ($('#pTime')) $('#pTime').onchange = e => up({ time: e.target.value });
    if ($('#pEndTime')) $('#pEndTime').onchange = e => up({ endTime: e.target.value });
    $('#pRepeat').onchange = e => {
      if (e.target.value === 'custom') openRuleEditor(t);
      else up({ repeat: e.target.value, rule: null, doneDates: [], done: false });
    };
    if ($('#pRule')) $('#pRule').onclick = () => openRuleEditor(t);
    if ($('#pUntil')) $('#pUntil').onchange = e => up({ until: e.target.value });
    $('#pPrio').onclick = e => { const b = e.target.closest('button'); if (b) up({ priority: +b.dataset.p }); };
    $('#pNote').oninput = e => up({ note: e.target.value });
    $('#pDel').onclick = () => { closePanel(); deleteWithUndo(t.id); };
  }

  /* ================= 사용자 지정 반복 창 ================= */
  function openRuleEditor(t) {
    const r = Rule.clean(t.repeat === 'custom' ? t.rule : null, t.start);
    let endMode = r.count ? 'count' : (t.until ? 'until' : 'never');
    let until = t.until || D.addDays(t.start, 365);
    let count = r.count || 10;
    const box = $('#modalBox');
    const close = () => { $('#modal').hidden = true; box.classList.remove('wide'); renderPanel(); };
    const opt = (v, n, cur) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${n}</option>`;

    const draw = () => {
      const due = r.basis === 'due';
      const month = due && r.freq === 'month';
      let body = '';
      if (due && r.freq === 'week') {
        body = `<div class="r-wds">${D.WD.map((w, i) => `<button data-wd="${i}" class="${r.weekdays.includes(i) ? 'on' : ''}">${w}</button>`).join('')}</div>`;
      } else if (month) {
        const tabs = [['each', '각'], ['nth', '에서'], ['workday', '근무일']]
          .map(([v, n]) => `<button data-mode="${v}" class="${r.monthMode === v ? 'on' : ''}">${n}</button>`).join('');
        let inner;
        if (r.monthMode === 'each') {
          inner = `<div class="r-days">${Array.from({ length: 31 }, (_, i) => i + 1)
            .map(d => `<button data-day="${d}" class="${r.monthDays.includes(d) ? 'on' : ''}">${d}</button>`).join('')}
            <button data-day="L" class="last ${r.monthDays.includes('L') ? 'on' : ''}">마지막 날</button></div>`;
        } else if (r.monthMode === 'nth') {
          inner = `<div class="r-row"><select id="rNthN">${[1, 2, 3, 4, -1].map(n => opt(n, Rule.NTH[n], r.nthN)).join('')}</select>
            <select id="rNthWd">${D.WD.map((w, i) => opt(i, w + '요일', r.nthWd)).join('')}</select></div>`;
        } else {
          inner = `<div class="r-row"><select id="rWorkN">${[1, 2, 3, 4, 5, -1].map(n => opt(n, n === -1 ? '마지막' : n + '번째', r.workN)).join('')}</select><span>근무일</span></div>
            <div class="p-meta">근무일: 토·일·공휴일·직접 넣은 쉬는 날을 뺀 날</div>`;
        }
        body = `<div class="r-tabs">${tabs}</div>${inner}`;
      } else if (due && r.freq === 'year') {
        const s = D.parse(t.start);
        body = `<div class="p-meta">매년 ${s.getMonth() + 1}월 ${s.getDate()}일 (시작 날짜 기준)</div>`;
      }
      const skipDisabled = month && r.monthMode === 'workday';
      box.innerHTML = `
        <h3>사용자 지정 반복</h3>
        <select id="rBasis" class="r-full">${opt('due', '마감일 기준', r.basis)}${opt('done', '완료일 기준', r.basis)}</select>
        <div class="r-row"><span>매</span><input type="number" id="rInt" min="1" max="999" value="${r.interval}">
          <select id="rFreq">${opt('day', '일', r.freq)}${opt('week', '주', r.freq)}${opt('month', '월', r.freq)}${opt('year', '년', r.freq)}</select>
          ${due ? '' : '<span class="p-meta">완료한 날부터 셈</span>'}</div>
        ${body}
        <label class="r-check"><input type="checkbox" id="rSkip" ${r.skipOff && !skipDisabled ? 'checked' : ''} ${skipDisabled ? 'disabled' : ''}> 주말 건너뛰기
          <span class="p-meta">토·일·공휴일이면 앞 평일로 당김</span></label>
        <div class="r-row"><span>끝</span><select id="rEnd">${opt('never', '계속', endMode)}${opt('until', '날짜까지', endMode)}${opt('count', '횟수', endMode)}</select>
          ${endMode === 'until' ? `<input type="date" id="rUntil" value="${until}" min="${t.start}">` : ''}
          ${endMode === 'count' ? `<input type="number" id="rCount" min="1" max="9999" value="${count}"><span>번</span>` : ''}</div>
        <div class="r-sum">${esc(Rule.text(Object.assign({}, r, { count: endMode === 'count' ? count : 0, skipOff: r.skipOff && !skipDisabled })))}</div>
        <div class="m-foot"><button class="btn" id="rCancel">취소</button><button class="btn primary" id="rOk">확인</button></div>`;

      const on = (sel, ev, fn) => { const el = $(sel, box); if (el) el[ev] = fn; };
      on('#rBasis', 'onchange', e => { r.basis = e.target.value; draw(); });
      on('#rInt', 'onchange', e => { r.interval = Math.max(1, Math.min(999, Math.round(+e.target.value) || 1)); draw(); });
      on('#rFreq', 'onchange', e => { r.freq = e.target.value; draw(); });
      on('.r-wds', 'onclick', e => {
        const b = e.target.closest('[data-wd]'); if (!b) return;
        const w = +b.dataset.wd, s = new Set(r.weekdays);
        s.has(w) ? s.delete(w) : s.add(w);
        if (s.size) { r.weekdays = [...s].sort(); draw(); }
      });
      on('.r-tabs', 'onclick', e => { const b = e.target.closest('[data-mode]'); if (b) { r.monthMode = b.dataset.mode; draw(); } });
      on('.r-days', 'onclick', e => {
        const b = e.target.closest('[data-day]'); if (!b) return;
        const v = b.dataset.day === 'L' ? 'L' : +b.dataset.day, s = new Set(r.monthDays);
        s.has(v) ? s.delete(v) : s.add(v);
        if (s.size) { r.monthDays = [...s]; draw(); } // 하나는 남긴다
      });
      on('#rNthN', 'onchange', e => { r.nthN = +e.target.value; draw(); });
      on('#rNthWd', 'onchange', e => { r.nthWd = +e.target.value; draw(); });
      on('#rWorkN', 'onchange', e => { r.workN = +e.target.value; draw(); });
      on('#rSkip', 'onchange', e => { r.skipOff = e.target.checked; draw(); });
      on('#rEnd', 'onchange', e => { endMode = e.target.value; draw(); });
      on('#rUntil', 'onchange', e => { if (e.target.value) until = e.target.value; draw(); });
      on('#rCount', 'onchange', e => { count = Math.max(1, Math.min(9999, Math.round(+e.target.value) || 1)); draw(); });
      on('#rCancel', 'onclick', close);
      on('#rOk', 'onclick', () => {
        const rule = Rule.clean(Object.assign({}, r, {
          count: endMode === 'count' ? count : 0,
          skipOff: r.skipOff && !skipDisabled,
        }), t.start);
        Store.updateTask(t.id, { repeat: 'custom', rule, until: endMode === 'until' ? until : '', doneDates: [], done: false });
        close();
      });
    };
    draw();
    box.classList.add('wide');
    $('#modal').hidden = false;
    $('#modal').onclick = e => { if (e.target.id === 'modal') close(); };
  }

  function deleteWithUndo(id) {
    if (panelTask === id) closePanel();
    const removed = Store.deleteTask(id);
    if (removed) toast(`'${removed.title || '제목 없음'}'을 지웠습니다`, '되돌리기', () => Store.restoreTask(removed));
  }

  /* ================= 오른쪽 클릭 메뉴 ================= */
  const ctxMenu = document.createElement('div');
  ctxMenu.className = 'ctx';
  ctxMenu.hidden = true;
  document.body.appendChild(ctxMenu);
  function closeCtx() { ctxMenu.hidden = true; }
  function openCtx(id, x, y) {
    const t = Store.task(id); if (!t) return;
    const rep = t.repeat && t.repeat !== 'none';
    ctxMenu.innerHTML = `<button class="danger-item">${rep ? '반복 일정 전체 지우기' : '지우기'}</button>`;
    ctxMenu.firstChild.onclick = () => { closeCtx(); closePops(); deleteWithUndo(id); };
    ctxMenu.hidden = false;
    ctxMenu.style.left = Math.min(x, innerWidth - ctxMenu.offsetWidth - 4) + 'px';
    ctxMenu.style.top = Math.min(y, innerHeight - ctxMenu.offsetHeight - 4) + 'px';
  }
  document.addEventListener('pointerdown', e => { if (!ctxMenu.hidden && !ctxMenu.contains(e.target)) closeCtx(); });
  window.addEventListener('resize', closeCtx);
  window.addEventListener('blur', closeCtx);

  /* ================= 토스트(아래 알림) ================= */
  let toastTimer;
  function toast(msg, actionLabel, action) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(msg)}</span>${actionLabel ? `<button>${esc(actionLabel)}</button>` : ''}`;
    el.hidden = false;
    if (actionLabel) el.querySelector('button').onclick = () => { action(); el.hidden = true; };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }

  /* ================= 달력 누르기·끌기 ================= */
  function dateAt(x, y) {
    const rows = weeksEl.children;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect();
      if (y >= r.top && y < r.bottom) {
        const col = Math.max(0, Math.min(6, Math.floor((x - r.left) / (r.width / 7))));
        return D.addDays(grid.start, i * 7 + col);
      }
    }
    return null;
  }

  weeksEl.addEventListener('click', e => {
    if (suppressClick) return;
    const ev = e.target.closest('.ev');
    if (ev) {
      const o = occMap.get(ev.dataset.key); if (!o) return;
      if (o.holiday) { if (o.custom) openHolidayManager(o.date); return; }
      if (e.target.closest('.ck')) Store.toggleDone(o.task.id, o.date);
      else openPanel(o.task.id, o.date);
      return;
    }
    const more = e.target.closest('.more');
    if (more) { openDay(more.dataset.date, more); return; }
    const cell = e.target.closest('.cell');
    if (cell) openQuick(cell.dataset.date, cell);
  });

  let drag = null, swipe = null;
  weeksEl.addEventListener('pointerdown', e => {
    if (slide || !e.isPrimary) { swipe = null; endSlide(true); return; } // 두 손가락은 쓸기로 치지 않는다
    swipe = { x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse' };
    const ev = e.target.closest('.ev');
    if (!ev || e.target.closest('.ck') || e.button > 0) return;
    const o = occMap.get(ev.dataset.key); if (!o || o.holiday) return;
    drag = { ev, o, grab: dateAt(e.clientX, e.clientY), x: e.clientX, y: e.clientY, active: false, touch: e.pointerType !== 'mouse', timer: null, target: null };
    if (drag.touch) drag.timer = setTimeout(() => startDrag(drag.x, drag.y), 300);
  });

  function startDrag(x, y) {
    if (!drag) return;
    const dt = drag.o.task;
    if (dt.repeat === 'custom' && dt.rule && dt.rule.basis === 'due') {
      toast('사용자 지정 반복은 상세 창의 반복 "바꾸기"에서 날짜를 정해 주세요');
      clearTimeout(drag.timer); drag = null;
      suppressClick = true; setTimeout(() => { suppressClick = false; }, 300);
      return;
    }
    drag.active = true;
    swipe = null;
    closePops();
    const r = drag.ev.getBoundingClientRect();
    const g = drag.ev.cloneNode(true);
    g.classList.add('ghost');
    g.style.width = Math.min(r.width, weeksEl.clientWidth / 7) + 'px';
    g.style.height = r.height + 'px';
    document.body.appendChild(g);
    drag.ghost = g;
    drag.ev.classList.add('dragging');
    if (navigator.vibrate) navigator.vibrate(10);
    moveDrag(x, y);
  }

  function moveDrag(x, y) {
    drag.ghost.style.left = (x - 12) + 'px';
    drag.ghost.style.top = (y - 10) + 'px';
    const target = dateAt(x, y);
    if (target === drag.target) return;
    drag.target = target;
    weeksEl.querySelectorAll('.cell.drop').forEach(c => c.classList.remove('drop'));
    if (!target || !drag.grab) return;
    const delta = D.diff(drag.grab, target);
    const s = D.addDays(drag.o.date, delta), en = D.addDays(drag.o.end, delta);
    weeksEl.querySelectorAll('.cell').forEach(c => { if (c.dataset.date >= s && c.dataset.date <= en) c.classList.add('drop'); });
  }

  window.addEventListener('pointermove', e => {
    if (!drag) return;
    const dist = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
    if (!drag.active) {
      if (drag.touch) { if (dist > 8) { clearTimeout(drag.timer); drag = null; } return; }
      if (dist > 5) startDrag(e.clientX, e.clientY); else return;
      if (!drag) return;
    }
    e.preventDefault();
    moveDrag(e.clientX, e.clientY);
  }, { passive: false });

  /* ---------- 손가락으로 위아래로 밀기: 달력이 손가락을 따라오고, 떼면 가까운 주에 맞춘다 ---------- */
  window.addEventListener('pointermove', e => {
    if (!swipe || !swipe.touch || drag || !e.isPrimary) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (!swipe.axis) {
      if (Math.hypot(dx, dy) < 10) return;
      swipe.axis = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x'; // 처음 움직인 방향으로 정한다
      if (swipe.axis === 'y') startSlide();
    }
    if (slide && !slide.settling) moveSlide(dy);
  });
  function startSlide() {
    closePops();
    const n = grid.weeks;
    slide = { n, rowH: weeksEl.clientHeight / n, dy: 0, k: 0, settling: false, timer: null };
    // 위아래로 한 화면씩 더 붙인다. 누르고 있는 줄을 지우면 아이폰에서 손가락 신호가 끊길 수 있어 있던 줄은 그대로 둔다.
    weeksEl.insertAdjacentHTML('afterbegin', rowsHTML(D.addDays(grid.start, -n * 7), n).html);
    weeksEl.insertAdjacentHTML('beforeend', rowsHTML(D.addDays(grid.start, n * 7), n).html);
    weeksEl.style.setProperty('--rowh', slide.rowH + 'px');
    weeksEl.classList.add('sliding');
  }
  function moveSlide(dy) {
    const max = slide.n * slide.rowH;
    slide.dy = Math.max(-max, Math.min(max, dy));
    weeksEl.style.setProperty('--y', (slide.dy - max) + 'px');
    slideTo(-Math.round(slide.dy / slide.rowH));
  }
  // k 주 옮긴 화면에 맞게 제목과 흐린 날짜를 바꾼다
  function slideTo(k) {
    if (k === slide.k) return;
    slide.k = k;
    monthFrom(D.addDays(grid.start, k * 7), slide.n);
    showTitle();
    weeksEl.querySelectorAll('.cell').forEach(c => c.classList.toggle('other', +c.dataset.date.slice(5, 7) !== view.m + 1));
  }
  function endSlide(cancelled) {
    if (!slide || slide.settling) return;
    if (cancelled) slideTo(0);
    else if (!slide.k && Math.abs(slide.dy) > 40) slideTo(slide.dy < 0 ? 1 : -1); // 짧게 튕겨도 한 주는 넘긴다
    const { k, n, rowH } = slide;
    weeksEl.classList.add('settle');
    weeksEl.style.setProperty('--y', (-(n + k) * rowH) + 'px');
    if (k) {
      view.start = D.addDays(grid.start, k * 7); view.weeks = n;
      grid = { start: view.start, weeks: n };
    }
    slide.settling = true;
    slide.timer = setTimeout(render, 130);
  }

  function endPointer(e, cancelled) {
    if (drag) {
      clearTimeout(drag.timer);
      if (drag.active) {
        const target = cancelled ? null : dateAt(e.clientX, e.clientY);
        drag.ghost.remove();
        drag.ev.classList.remove('dragging');
        weeksEl.querySelectorAll('.cell.drop').forEach(c => c.classList.remove('drop'));
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 50);
        if (target && drag.grab) {
          const delta = D.diff(drag.grab, target);
          if (delta) {
            const t = drag.o.task;
            Store.updateTask(t.id, {
              start: D.addDays(t.start, delta),
              end: D.addDays(t.end, delta),
              doneDates: t.doneDates.map(d => D.addDays(d, delta)),
            });
          }
        }
      }
      drag = null;
      return;
    }
    if (slide) {
      endSlide(cancelled);
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 50);
    } else if (swipe && swipe.touch && !cancelled) {
      const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) {
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 50);
        go(dx < 0 ? 1 : -1);
      }
    }
    swipe = null;
  }
  window.addEventListener('pointerup', e => endPointer(e, false));
  window.addEventListener('pointercancel', e => endPointer(e, true));
  weeksEl.addEventListener('contextmenu', e => {
    const ev = e.target.closest('.ev'); if (!ev) return;
    e.preventDefault();
    if (drag && drag.active) return;
    const o = occMap.get(ev.dataset.key);
    if (o && !o.holiday) openCtx(o.task.id, e.clientX, e.clientY);
  });
  $('#dayPop').addEventListener('contextmenu', e => {
    const it = e.target.closest('.day-item'); if (!it || !it.dataset.key) return;
    e.preventDefault();
    openCtx(it.dataset.key.split('|')[0], e.clientX, e.clientY);
  });

  /* ================= 이동·단축키 ================= */
  function go(n) {
    const d = new Date(view.y, view.m + n, 1);
    view.y = d.getFullYear(); view.m = d.getMonth(); view.start = null;
    closePops();
    render();
  }
  function goWeek(n) {
    view.start = D.addDays(grid.start, n * 7);
    view.weeks = grid.weeks;
    closePops();
    render();
  }
  // 마우스 휠: 아래로 굴리면 다음 주, 위로 굴리면 이전 주.
  // 트랙패드·매직마우스는 손을 떼도 신호가 이어지므로, 0.15초 쉴 때까지는 한 번 굴린 것으로 보고 한 주만 넘긴다.
  let wheelAt = 0, wheelSum = 0, wheelDone = false;
  weeksEl.addEventListener('wheel', e => {
    if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // 확대·가로 굴리기는 뺀다
    if (e.timeStamp - wheelAt > 150) { wheelSum = 0; wheelDone = false; }
    wheelAt = e.timeStamp;
    // 창이 열려 있거나 일정을 끄는 중이면 넘기지 않는다(쓰던 글이 사라지지 않게).
    if (drag || !quick.hidden || !$('#dayPop').hidden || !ctxMenu.hidden || panel.classList.contains('open')) wheelDone = true;
    wheelSum += e.deltaY;
    if (wheelDone || Math.abs(wheelSum) < 4) return;
    wheelDone = true;
    goWeek(wheelSum > 0 ? 1 : -1);
  }, { passive: true });
  $('#reloadBtn').onclick = () => location.reload(); // sw.js 가 늘 인터넷의 새 파일을 먼저 받는다
  $('#prevBtn').onclick = () => go(-1);
  $('#nextBtn').onclick = () => go(1);
  $('#todayBtn').onclick = () => { const d = D.parse(D.today()); view.y = d.getFullYear(); view.m = d.getMonth(); view.start = null; render(); };
  $('#addBtn').onclick = e => {
    const first = D.key(new Date(view.y, view.m, 1));
    const inView = today.slice(0, 7) === first.slice(0, 7);
    openQuick(inView ? today : first, null);
  };

  document.addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (e.key === 'Escape') {
      if (!ctxMenu.hidden) closeCtx();
      else if (!$('#modal').hidden) {
        $('#modal').hidden = true;
        if ($('#modalBox').classList.contains('wide')) { $('#modalBox').classList.remove('wide'); if (panelTask) renderPanel(); }
      }
      else if (!quick.hidden || !$('#dayPop').hidden) closePops();
      else if (panelTask) closePanel();
      return;
    }
    if (typing || !$('#modal').hidden) return;
    if (e.key === 'ArrowLeft') go(-1);
    else if (e.key === 'ArrowRight') go(1);
    else if (e.key === 't' || e.key === 'T') $('#todayBtn').click();
  });

  // 새 일정 창·하루 목록·상세 창이 열려 있을 때 바깥을 누르면 창만 닫는다.
  // 그 한 번의 누름은 다른 동작(새 창 열기·끌기 등)으로 이어지지 않게 막는다.
  let swallowClick = false, swallowTimer = null;
  document.addEventListener('pointerdown', e => {
    swallowClick = false;
    const t = e.target;
    if (t.closest('#modal, #toast') || ctxMenu.contains(t)) return;
    const pops = [quick, $('#dayPop')].filter(p => !p.hidden);
    const panelOpen = panel.classList.contains('open');
    const inside = pops.some(p => p.contains(t)) || (panelOpen && panel.contains(t));
    if (inside || (!pops.length && !panelOpen)) return;
    closePops();
    if (panelOpen && !panel.contains(t)) closePanel();
    e.stopPropagation();
    swallowClick = true;
    clearTimeout(swallowTimer);
    swallowTimer = setTimeout(() => { swallowClick = false; }, 600);
  }, true);
  document.addEventListener('click', e => {
    if (!swallowClick) return;
    swallowClick = false;
    e.stopPropagation(); e.preventDefault();
  }, true);

  /* ================= 동기화(로그인) ================= */
  const SYNC_MSG = {
    'auth/invalid-credential': '이메일이나 비밀번호가 틀렸습니다.',
    'auth/invalid-email': '이메일 모양이 맞지 않습니다.',
    'auth/user-not-found': '이메일이나 비밀번호가 틀렸습니다.',
    'auth/wrong-password': '이메일이나 비밀번호가 틀렸습니다.',
    'auth/email-already-in-use': '이미 만든 계정입니다. 로그인을 눌러 주세요.',
    'auth/weak-password': '비밀번호는 6자 이상이어야 합니다.',
    'auth/network-request-failed': '인터넷 연결을 확인해 주세요.',
    'auth/too-many-requests': '너무 여러 번 시도했습니다. 잠시 뒤에 다시 해 주세요.',
    'auth/operation-not-allowed': 'Firebase에서 이메일 로그인이 아직 켜져 있지 않습니다.',
    'auth/admin-restricted-operation': '새 계정 만들기가 막혀 있습니다(Firebase 설정).',
  };

  function renderSync() {
    const box = $('#syncBox'); if (!box) return;
    const s = window.SyncState || {};
    let html;
    if (location.protocol === 'file:') {
      html = '<span class="dot"></span>파일로 열어서 이 기기에만 저장됩니다';
    } else if (!s.state) {
      html = '<span class="dot"></span>동기화 준비 중…';
    } else if (s.state === 'nocfg') {
      html = '<span class="dot"></span>동기화 설정 전 · 이 기기에만 저장';
    } else if (!s.signedIn) {
      html = '<span class="dot"></span>로그인하면 다른 기기와 맞춰집니다<br><button class="btn" id="syncLogin">로그인</button>';
    } else {
      const map = {
        synced: ['ok', '동기화됨'], saving: ['busy', '저장 중…'], merging: ['busy', '처음 맞추는 중…'],
        offline: ['busy', '인터넷 없음 · 연결되면 맞춰집니다'], error: ['bad', '동기화 오류'],
      };
      const [cls, txt] = map[s.state] || ['busy', '연결 중…'];
      html = `<span class="dot ${cls}"></span>${txt}${s.state === 'error' && s.message ? `<br><span class="p-meta">${esc(s.message)}</span>` : ''}
        <br><span class="em">${esc(s.email)}</span><br><button class="link" id="syncLogout">로그아웃</button>`;
    }
    box.innerHTML = html;
    if ($('#syncLogin')) $('#syncLogin').onclick = openLogin;
    if ($('#syncLogout')) $('#syncLogout').onclick = () => {
      window.Sync.logout();
      toast('로그아웃했습니다. 이 기기의 일정은 그대로 남습니다.');
    };
  }
  window.addEventListener('sync-status', renderSync);

  function openLogin() {
    if (!window.Sync) return;
    const box = $('#modalBox');
    box.innerHTML = `
      <h3>로그인</h3>
      <div class="p-meta" style="margin-bottom:10px">같은 계정으로 로그인한 아이폰·맥·윈도우가 같은 일정을 봅니다.</div>
      <input class="q-input" id="lgEmail" type="email" placeholder="이메일" autocomplete="username">
      <input class="q-input" id="lgPw" type="password" placeholder="비밀번호 (6자 이상)" autocomplete="current-password" style="margin-top:8px">
      <div class="m-err" id="lgErr"></div>
      <button class="link" id="lgReset">비밀번호를 잊었어요</button>
      <div class="m-foot">
        <button class="btn" id="lgSignup">처음이면 계정 만들기</button>
        <button class="btn primary" id="lgLogin">로그인</button>
      </div>`;
    const err = m => { $('#lgErr').textContent = m; };
    const run = async (fn, okMsg) => {
      const e = $('#lgEmail').value.trim(), p = $('#lgPw').value;
      if (!e || (fn !== 'reset' && !p)) { err('이메일과 비밀번호를 넣어 주세요.'); return; }
      err('');
      box.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        await (fn === 'reset' ? window.Sync.reset(e) : window.Sync[fn](e, p));
        if (fn === 'reset') err('비밀번호 바꾸는 메일을 보냈습니다.');
        else { $('#modal').hidden = true; toast(okMsg); }
      } catch (x) {
        err(SYNC_MSG[x.code] || ('문제가 생겼습니다: ' + (x.code || x.message)));
      }
      box.querySelectorAll('button').forEach(b => { b.disabled = false; });
    };
    $('#lgLogin').onclick = () => run('login', '로그인했습니다. 일정을 맞추는 중입니다.');
    $('#lgSignup').onclick = () => run('signup', '계정을 만들었습니다. 이 기기의 일정을 올리는 중입니다.');
    $('#lgReset').onclick = () => run('reset');
    $('#lgPw').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) run('login', '로그인했습니다. 일정을 맞추는 중입니다.'); };
    $('#modal').hidden = false;
    $('#modal').onclick = e => { if (e.target.id === 'modal') $('#modal').hidden = true; };
    setTimeout(() => $('#lgEmail').focus(), 0);
  }

  /* ================= 화면 색(기기마다 따로) ================= */
  const THEME_KEY = 'monthly-planner.theme';
  function markTheme() {
    const t = localStorage.getItem(THEME_KEY) || '';
    $('#theme').querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', b.dataset.t === t);
      b.setAttribute('aria-pressed', b.dataset.t === t);
    });
  }
  $('#theme').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.t) localStorage.setItem(THEME_KEY, b.dataset.t); else localStorage.removeItem(THEME_KEY);
    applyTheme(); markTheme(); // applyTheme 은 index.html 에 있다
  };
  markTheme();

  /* ================= 백업 ================= */
  $('#exportBtn').onclick = () => {
    const blob = new Blob([Store.exportJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `monthly-planner-backup-${D.today().replace(/-/g, '')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('#importFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const old = Store.importJSON(await f.text());
      toast('백업을 불러왔습니다', '되돌리기', () => Store.replaceRaw(old));
    } catch (err) {
      toast('불러오지 못했습니다: ' + err.message);
    }
    e.target.value = '';
  };

  /* ================= 시작 ================= */
  Store.onChange(() => { render(); renderSide(); if (panelTask && panel.classList.contains('open')) refreshPanel(); });

  // 상세 창은 글자를 치는 중이면 다시 그리지 않는다(커서가 튀지 않게).
  function refreshPanel() {
    const a = document.activeElement;
    if (a && panel.contains(a) && (a.id === 'pTitle' || a.id === 'pNote')) return;
    renderPanel();
  }

  let rz;
  window.addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(render); });
  loadPublicHolidays();
  renderSide();
  render();

  // 켜 둔 채 날짜가 바뀌면 오늘 표시를 옮긴다. 페이지를 새로 열지 않으므로 쓰던 글은 그대로 남는다.
  // 12시에 한 번만 예약하면 컴퓨터가 잠들었을 때 놓칠 수 있어, 30초마다 그리고 화면으로 돌아올 때 확인한다.
  function checkToday() {
    const now = D.today();
    if (now === today || drag) return; // 일정을 끄는 중이면 다음 확인 때 바꾼다
    const old = D.parse(today), d = D.parse(now);
    today = now;
    // 이번 달을 보고 있었으면 새 달로 따라가고, 다른 달을 보고 있었으면 그대로 둔다.
    if (view.y === old.getFullYear() && view.m === old.getMonth()) { view.y = d.getFullYear(); view.m = d.getMonth(); }
    render();
  }
  setInterval(checkToday, 30000);
  document.addEventListener('visibilitychange', checkToday);
  window.addEventListener('focus', checkToday);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
