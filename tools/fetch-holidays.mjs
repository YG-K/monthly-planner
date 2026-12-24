// 한국 공휴일을 공공데이터포털(한국천문연구원 특일 정보)에서 받아 holidays.js 로 저장한다.
// 사용: HOLIDAY_API_KEY=<일반 인증키(Decoding)> node tools/fetch-holidays.mjs
// 키는 GitHub 비밀 보관함(Secrets)에서만 넣는다. 화면·기록에 찍지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// GitHub에서는 Secrets, 이 PC에서는 tools/.holiday-key 파일(기록에 올리지 않음)에서 키를 읽는다.
let KEY = (process.env.HOLIDAY_API_KEY || '').trim();
if (!KEY) { try { KEY = fs.readFileSync(path.join(HERE, '.holiday-key'), 'utf8').trim(); } catch { /* 없음 */ } }
const BASE = process.env.HOLIDAY_API_BASE
  || 'https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo';
// 파일로 바로 열어도 읽히도록 JSON이 아니라 스크립트(holidays.js)로 저장한다.
const OUT = path.join(HERE, '..', 'holidays.js');
const PREFIX = 'window.PUBLIC_HOLIDAYS = ';

if (!KEY) { console.error('키가 없습니다 (HOLIDAY_API_KEY 또는 tools/.holiday-key).'); process.exit(1); }

const pad = n => String(n).padStart(2, '0');
const thisYear = new Date().getFullYear();
const years = [thisYear - 1, thisYear, thisYear + 1, thisYear + 2];

// 연결이 막히거나 서버가 일시 오류(429·5xx)를 내면 쉬었다가 다시 시도한다. 키 오류 등은 바로 돌려준다.
const WAITS = [5, 15, 30]; // 다시 시도하기 전에 쉬는 시간(초)
async function fetchText(url, label) {
  for (let i = 0; ; i++) {
    let why;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      const text = await res.text();
      if (res.status !== 429 && res.status < 500) return text;
      why = `서버 오류 ${res.status}`;
    } catch (e) { why = e.cause?.code || e.name; }
    if (i >= WAITS.length) throw new Error(`${label}: ${i + 1}번 시도했지만 실패 (${why})`);
    console.warn(`${label}: ${why}, ${WAITS[i]}초 뒤 다시 시도 (${i + 1}/${WAITS.length})`);
    await new Promise(r => setTimeout(r, WAITS[i] * 1000));
  }
}

async function fetchMonth(year, month) {
  const q = new URLSearchParams({ serviceKey: KEY, solYear: String(year), solMonth: pad(month), numOfRows: '50', _type: 'json' });
  const text = await fetchText(`${BASE}?${q}`, `${year}-${pad(month)}`);
  let j;
  try { j = JSON.parse(text); } catch {
    // 키가 틀리면 JSON 대신 XML 오류가 온다.
    const msg = (text.match(/<returnAuthMsg>([^<]*)/) || text.match(/<resultMsg>([^<]*)/) || [])[1] || text.slice(0, 120);
    throw new Error(`${year}-${pad(month)}: ${msg}`);
  }
  const head = j?.response?.header;
  if (head && head.resultCode !== '00') throw new Error(`${year}-${pad(month)}: ${head.resultMsg}`);
  let items = j?.response?.body?.items?.item ?? [];
  if (!Array.isArray(items)) items = [items]; // 1개면 배열이 아니라 하나로 온다
  return items
    .filter(it => it && it.isHoliday === 'Y' && /^\d{8}$/.test(String(it.locdate)))
    .map(it => {
      const s = String(it.locdate);
      return { date: `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`, name: String(it.dateName).trim() };
    });
}

const got = [];
for (const y of years) {
  for (let m = 1; m <= 12; m++) got.push(...await fetchMonth(y, m));
}

// 받은 해는 새것으로 바꾸고, 범위 밖의 옛 해는 그대로 둔다.
let old = { items: [] };
try { old = JSON.parse(fs.readFileSync(OUT, 'utf8').trim().slice(PREFIX.length).replace(/;$/, '')); } catch { /* 처음이면 없음 */ }
const keep = (old.items || []).filter(h => !years.includes(+h.date.slice(0, 4)));
const seen = new Set();
const items = [...keep, ...got]
  .filter(h => { const k = h.date + h.name; if (seen.has(k)) return false; seen.add(k); return true; })
  .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));

if (JSON.stringify(items) === JSON.stringify(old.items || [])) {
  console.log(`바뀐 것 없음 (${items.length}개)`);
} else {
  const out = {
    updatedAt: new Date().toISOString(),
    source: '한국천문연구원 특일 정보 (공공데이터포털)',
    items,
  };
  fs.writeFileSync(OUT, PREFIX + JSON.stringify(out, null, 2) + ';\n');
  console.log(`저장함: ${items.length}개 (${years[0]}~${years.at(-1)}년)`);
}
