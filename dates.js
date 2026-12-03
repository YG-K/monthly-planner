// 날짜 도우미: 날짜는 모두 'YYYY-MM-DD' 글자로 다룬다(시간대 문제를 피하려고).
const D = (() => {
  const pad = n => String(n).padStart(2, '0');
  const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return key(d); };
  const diff = (a, b) => Math.round((parse(b) - parse(a)) / 86400000); // b - a (일)
  const today = () => key(new Date());
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const label = s => { const d = parse(s); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})`; };
  const max = (a, b) => (a > b ? a : b);
  const min = (a, b) => (a < b ? a : b);
  return { pad, key, parse, addDays, diff, today, label, max, min, WD };
})();

// 반복 일정을 [from, to] 범위 안의 회차로 펼친다.
function expandTask(task, from, to) {
  const len = Math.max(0, D.diff(task.start, task.end || task.start));
  const out = [];
  const push = start => {
    const end = D.addDays(start, len);
    if (start <= to && end >= from) {
      const done = task.repeat && task.repeat !== 'none'
        ? (task.doneDates || []).includes(start)
        : !!task.done;
      out.push({ task, date: start, end, done, key: task.id + '|' + start });
    }
  };
  const rep = task.repeat || 'none';
  if (rep === 'none') { push(task.start); return out; }

  if (rep === 'custom' && task.rule) {
    if (task.rule.basis === 'done') {
      // 완료일 기준: 끝낸 회차들 + 지금 할 회차 하나
      (task.doneDates || []).forEach(d => push(d));
      const finished = task.rule.count && (task.doneDates || []).length >= task.rule.count;
      if (!finished && !(task.until && task.start > task.until)) push(task.start);
      return out;
    }
    Rule.each(task, d => { if (D.addDays(d, len) >= from) push(d); return d <= to; }, to);
    return out;
  }

  const s = D.parse(task.start);
  const until = task.until || '9999-12-31';
  if (rep === 'daily' || rep === 'weekly') {
    const step = rep === 'daily' ? 1 : 7;
    let i = Math.max(0, Math.floor((D.diff(task.start, from) - len) / step));
    for (let n = 0; n < 500; n++, i++) {
      const k = D.addDays(task.start, i * step);
      if (k > to || k > until) break;
      push(k);
    }
  } else {
    for (let i = 0; i < 3000; i++) {
      const d = rep === 'monthly'
        ? new Date(s.getFullYear(), s.getMonth() + i, s.getDate())
        : new Date(s.getFullYear() + i, s.getMonth(), s.getDate());
      if (d.getDate() !== s.getDate()) continue; // 31일·2월 29일 없는 달은 건너뜀
      const k = D.key(d);
      if (k > to || k > until) break;
      push(k);
    }
  }
  return out;
}

/* ================= 사용자 지정 반복 ================= */
// 쉬는 날 판단: 토·일 + (앱이 넣어 주는) 공휴일·직접 넣은 쉬는 날
const OffDays = {
  extra: null, // app.js 가 date => boolean 을 넣는다
  is(date) {
    const w = D.parse(date).getDay();
    return w === 0 || w === 6 || !!(OffDays.extra && OffDays.extra(date));
  },
  nextWork(date) { // 쉬는 날이면 다음 평일로
    let d = date;
    for (let i = 0; i < 30 && OffDays.is(d); i++) d = D.addDays(d, 1);
    return d;
  },
  prevWork(date) { // 쉬는 날이면 앞 평일로
    let d = date;
    for (let i = 0; i < 30 && OffDays.is(d); i++) d = D.addDays(d, -1);
    return d;
  },
};

// 규칙 모양
//   basis: 'due'(마감일 기준) | 'done'(완료일 기준)
//   freq: 'day' | 'week' | 'month' | 'year', interval: N
//   weekdays: [0~6]                         (주)
//   monthMode: 'each' | 'nth' | 'workday'   (월)
//   monthDays: [1~31, 'L'(마지막 날)]         (월·각)
//   nthN: 1~4 | -1(마지막), nthWd: 0~6       (월·에서)
//   workN: 1~5 | -1(마지막)                  (월·근무일)
//   skipOff: 토·일·공휴일이면 앞 평일로 당김
//   count: N번 하고 끝(0이면 계속)
const Rule = (() => {
  const UNIT = { day: '일', week: '주', month: '개월', year: '년' };
  const NTH = { 1: '첫째', 2: '둘째', 3: '셋째', 4: '넷째', '-1': '마지막' };
  const dim = (y, m) => new Date(y, m + 1, 0).getDate();
  const k3 = (y, m, d) => D.key(new Date(y, m, d));

  function defaults(start) {
    const s = D.parse(start);
    return {
      basis: 'due', freq: 'month', interval: 1, weekdays: [s.getDay()],
      monthMode: 'each', monthDays: [s.getDate()], nthN: Math.min(4, Math.ceil(s.getDate() / 7)), nthWd: s.getDay(),
      workN: 1, skipOff: false, count: 0,
    };
  }

  function clean(r, start) {
    const d = defaults(start || D.today());
    r = Object.assign({}, d, r || {});
    const int = (v, lo, hi, def) => { v = Math.round(+v); return v >= lo && v <= hi ? v : def; };
    return {
      basis: r.basis === 'done' ? 'done' : 'due',
      freq: ['day', 'week', 'month', 'year'].includes(r.freq) ? r.freq : 'month',
      interval: int(r.interval, 1, 999, 1),
      weekdays: [...new Set((Array.isArray(r.weekdays) ? r.weekdays : []).map(Number).filter(w => w >= 0 && w <= 6))].sort(),
      monthMode: ['each', 'nth', 'workday'].includes(r.monthMode) ? r.monthMode : 'each',
      monthDays: [...new Set((Array.isArray(r.monthDays) ? r.monthDays : []).filter(v => v === 'L' || (+v >= 1 && +v <= 31)).map(v => (v === 'L' ? 'L' : +v)))],
      nthN: [1, 2, 3, 4, -1].includes(+r.nthN) ? +r.nthN : 1,
      nthWd: int(r.nthWd, 0, 6, 0),
      workN: [1, 2, 3, 4, 5, -1].includes(+r.workN) ? +r.workN : 1,
      skipOff: !!r.skipOff,
      count: int(r.count, 0, 9999, 0),
    };
  }

  // 한 달 안에서 규칙에 맞는 날짜들(건너뛰기 전)
  function monthDates(r, y, m) {
    const n = dim(y, m);
    if (r.monthMode === 'nth') {
      if (r.nthN === -1) {
        let d = n; while (new Date(y, m, d).getDay() !== r.nthWd) d--;
        return [k3(y, m, d)];
      }
      let d = 1; while (new Date(y, m, d).getDay() !== r.nthWd) d++;
      d += (r.nthN - 1) * 7;
      return d <= n ? [k3(y, m, d)] : [];
    }
    if (r.monthMode === 'workday') {
      const work = [];
      for (let d = 1; d <= n; d++) { const k = k3(y, m, d); if (!OffDays.is(k)) work.push(k); }
      const k = r.workN === -1 ? work[work.length - 1] : work[r.workN - 1];
      return k ? [k] : [];
    }
    const days = new Set();
    (r.monthDays.length ? r.monthDays : [1]).forEach(v => {
      if (v === 'L') days.add(n); else if (v <= n) days.add(v); // 31일이 없는 달은 건너뜀
    });
    return [...days].sort((a, b) => a - b).map(d => k3(y, m, d));
  }

  // 마감일 기준: start 부터 차례로 회차 날짜를 낸다(건너뛰기·횟수·끝 날 적용). fn(date) 가 false 면 멈춤.
  function each(task, fn, stopAfter) {
    const r = task.rule, start = task.start;
    const until = task.until || '9999-12-31';
    const s = D.parse(start);
    let n = 0, last = '', guard = 0;
    const emit = base => {
      if (base < start) return true;
      const d = r.skipOff && r.monthMode !== 'workday' ? OffDays.prevWork(base) : base;
      if (d <= last) return true; // 당겨서 겹치면 하나로
      if (d > until) return false;
      if (r.count && n >= r.count) return false;
      last = d; n++;
      return fn(d) !== false;
    };
    // 날짜가 많이 지난 일·주 반복은 앞부분을 건너뛴다(횟수 제한이 없을 때만)
    let i0 = 0;
    if (!r.count && stopAfter && (r.freq === 'day' || r.freq === 'week')) {
      const step = (r.freq === 'day' ? 1 : 7) * r.interval;
      i0 = Math.max(0, Math.floor((D.diff(start, stopAfter) - 400) / step));
    }
    for (let i = i0; guard < 20000; i++, guard++) {
      let dates;
      if (r.freq === 'day') dates = [D.addDays(start, i * r.interval)];
      else if (r.freq === 'week') {
        const ws = D.addDays(start, -s.getDay() + i * 7 * r.interval);
        dates = (r.weekdays.length ? r.weekdays : [s.getDay()]).map(w => D.addDays(ws, w));
      } else if (r.freq === 'month') {
        const mm = new Date(s.getFullYear(), s.getMonth() + i * r.interval, 1);
        dates = monthDates(r, mm.getFullYear(), mm.getMonth());
      } else {
        const y = s.getFullYear() + i * r.interval;
        dates = s.getDate() <= dim(y, s.getMonth()) ? [k3(y, s.getMonth(), s.getDate())] : [];
      }
      for (const b of dates) if (!emit(b)) return;
      const lastBase = dates.length ? dates[dates.length - 1] : null;
      if (stopAfter && lastBase && lastBase > stopAfter) return;
      if (i > 5000) return;
    }
  }

  // 완료일 기준: 끝낸 날부터 N(일·주·개월·년) 뒤
  function nextFromDone(task, doneDate) {
    const r = task.rule, d = D.parse(doneDate);
    let k;
    if (r.freq === 'day') k = D.addDays(doneDate, r.interval);
    else if (r.freq === 'week') k = D.addDays(doneDate, 7 * r.interval);
    else if (r.freq === 'month') {
      const y = d.getFullYear(), m = d.getMonth() + r.interval;
      k = D.key(new Date(y, m, Math.min(d.getDate(), dim(y, m))));
    } else {
      const y = d.getFullYear() + r.interval;
      k = D.key(new Date(y, d.getMonth(), Math.min(d.getDate(), dim(y, d.getMonth()))));
    }
    if (!r.skipOff) return k;
    const back = OffDays.prevWork(k);
    return back > doneDate ? back : OffDays.nextWork(k); // 당기면 끝낸 날 이전이 되는 경우만 뒤로
  }

  function text(r) {
    if (!r) return '';
    const every = r.interval === 1 ? { day: '매일', week: '매주', month: '매월', year: '매년' }[r.freq] : `${r.interval}${UNIT[r.freq]}마다`;
    let s = every;
    if (r.basis === 'done') s = `완료하고 ${r.interval}${UNIT[r.freq]} 뒤`;
    else if (r.freq === 'week') s += ' ' + (r.weekdays.length ? r.weekdays.map(w => D.WD[w]).join('·') : '') + (r.weekdays.length ? '요일' : '');
    else if (r.freq === 'month') {
      if (r.monthMode === 'nth') s += ` ${NTH[r.nthN]} ${D.WD[r.nthWd]}요일`;
      else if (r.monthMode === 'workday') s += ` ${r.workN === -1 ? '마지막' : r.workN + '번째'} 근무일`;
      else s += ' ' + r.monthDays.slice().sort((a, b) => (a === 'L' ? 99 : a) - (b === 'L' ? 99 : b)).map(v => (v === 'L' ? '마지막 날' : v + '일')).join('·');
    }
    if (r.skipOff) s += ' · 주말·공휴일이면 앞 평일';
    if (r.count) s += ` · ${r.count}번`;
    return s;
  }

  return { defaults, clean, each, nextFromDone, text, monthDates, NTH, UNIT };
})();
