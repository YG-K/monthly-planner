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
