// 업무 길라잡이 2027 규칙 계산(순수 함수) — 근무일/연차·출장 제외/월 환산 점수/상벌/돌발 미션 날짜.
// 규칙 값은 src/guide_rules.json 한 곳에서만 가져온다 (프론트와 공유, 2027년 내 변경 금지).
const path = require("path");
const rules = require(path.join(__dirname, "..", "src", "guide_rules.json"));

const p2 = n => String(n).padStart(2, "0");
const fmt = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const parse = s => new Date(`${s}T00:00:00`);
let HOL = new Set(rules.holidays); // 월간 주요일정의 '공휴일' 일정이 있으면 그것이 기준 (refreshHolidays), 없으면 guide_rules.json 목록
const todayStr = () => fmt(new Date());
const isWorkday = s => { const d = parse(s).getDay(); return d !== 0 && d !== 6 && !HOL.has(s); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return fmt(d); };
const daysOfMonth = ym => { const [y, m] = ym.split("-").map(Number); return Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => `${ym}-${p2(i + 1)}`); };
const workdaysOfMonth = ym => daysOfMonth(ym).filter(isWorkday);
const prevMonth = ym => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 2, 1); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}`; };

// 월간 주요일정(kv manual_monthly_schedule) 읽기
function loadSchedule(db) {
  try {
    const r = db.prepare("SELECT value FROM kv_store WHERE key='manual_monthly_schedule'").get();
    if (!r) return [];
    let v = JSON.parse(r.value);
    if (typeof v === "string") v = JSON.parse(v);
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

// 이름/이름 뒷 두 글자(예: 배현진/현진)가 문장에 들어 있으면 그 사람 것으로 본다 (프론트 mentionsUser와 같은 규칙)
const mentions = (name, ...texts) => {
  const n = String(name || "").trim(); if (n.length < 2) return false;
  const keys = [n, n.length >= 3 ? n.slice(-2) : null].filter(Boolean);
  const t = texts.map(x => String(x || "")).join(" ");
  return keys.some(k => t.includes(k));
};

// 그 사람의 연차·출장일 (월간 일정 탭). 연차=구성원 이름 칸, 출장=내용에 이름이 있어야 본인 것으로 인정
function offDaySet(user, sched) {
  const set = new Set();
  for (const s of sched) {
    if (!s || !s.date) continue;
    const mine = s.type === "leave" ? mentions(user, s.text) : s.type === "trip" ? mentions(user, s.text, s.detail) : false;
    if (!mine) continue;
    const end = s.endDate && s.endDate >= s.date ? s.endDate : s.date;
    let d = s.date, guard = 0;
    while (d <= end && guard++ < 370) { set.add(d); d = addDays(d, 1); }
  }
  return set;
}

// 월간 주요일정(type=holiday)에서 공휴일 날짜 집합 — 일정이 하나라도 있으면 그것만 기준으로 삼는다 (임시공휴일 추가·삭제를 달력에서 바로 반영)
function holidaysFromSchedule(sched) {
  const set = new Set();
  for (const s of sched) {
    if (!s || s.type !== "holiday" || !s.date) continue;
    const end = s.endDate && s.endDate >= s.date ? s.endDate : s.date;
    let d = s.date, guard = 0;
    while (d <= end && guard++ < 40) { set.add(d); d = addDays(d, 1); }
  }
  return set;
}
let holAt = 0;
function refreshHolidays(db, force) {
  if (!force && Date.now() - holAt < 30000) return;
  holAt = Date.now();
  try { const set = holidaysFromSchedule(loadSchedule(db)); HOL = set.size ? set : new Set(rules.holidays); } catch { /* 기존 값 유지 */ }
}
// 최초 1회: 2027 법정 공휴일을 월간 주요일정에 '공휴일'로 등록해 둔다 (이후엔 달력에서 추가·수정·삭제)
function seedHolidays(db) {
  try {
    if (db.prepare("SELECT 1 FROM kv_store WHERE key='guide_holidays_seed_v1'").get()) return;
    const cur = loadSchedule(db);
    if (!cur.some(s => s && s.type === "holiday")) {
      const add = Object.entries(rules.holidayNames || {}).map(([date, name]) => ({ id: "MSC-HOL-" + date, date, endDate: date, type: "holiday", text: name, detail: "", createdAt: new Date().toISOString() }));
      db.prepare("INSERT INTO kv_store (key, value, updated_at) VALUES ('manual_monthly_schedule', ?, datetime('now','localtime')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").run(JSON.stringify([...cur, ...add]));
    }
    db.prepare("INSERT OR REPLACE INTO kv_store (key, value) VALUES ('guide_holidays_seed_v1', '1')").run();
  } catch (e) { console.error("[guide-holiday-seed]", e.message); }
}

const isPlanUser = user => !!rules.plans[user];

// 직전 근무일 2일(연차·출장 제외) 연속 70점 미만이면 true — 처음 쓰는 사람에게는 화내지 않는다
function lowStreak(db, user, today, sched) {
  if (!isPlanUser(user)) return false;
  const off = offDaySet(user, sched);
  const days = [];
  let d = today, guard = 0;
  while (days.length < 2 && guard++ < 30) {
    d = addDays(d, -1);
    if (isWorkday(d) && !off.has(d)) days.push(d);
  }
  if (days.length < 2) return false;
  const q = db.prepare("SELECT COALESCE(SUM(points),0) AS s FROM guide_scores WHERE user_name=? AND date=?");
  if (!days.every(x => q.get(user, x).s < rules.lowScore)) return false;
  return !!db.prepare("SELECT 1 FROM guide_scores WHERE user_name=? AND date<? LIMIT 1").get(user, days[days.length - 1]);
}

// 월 결산: 본인 근무일(평일 − 공휴일 − 연차·출장) 기준으로 환산해 구간을 정한다.
//   환산점수 = 월 획득점수 ÷ (본인 근무일 × 100) × (기준일수 21 × 100)
// 그 달 MVP 단계(가장 길게 연속으로 해낸 단계)와 가장 많이 놓친 단계 — 연차·출장·공휴일은 건너뛰고 연속으로 센다
function stepHighlights(db, user, ym, sched) {
  const plan = rules.plans[user]; if (!plan) return null;
  const off = offDaySet(user, sched), eligible = workdaysOfMonth(ym).filter(x => !off.has(x));
  const rows = db.prepare("SELECT date, mission, SUM(points) AS s FROM guide_scores WHERE user_name=? AND substr(date,1,7)=? AND mission!='surprise' GROUP BY date, mission").all(user, ym);
  const days = {};
  for (const r of rows) if (r.s > 0) (days[r.mission] = days[r.mission] || new Set()).add(r.date);
  let mvp = null, weak = null;
  for (const [key] of plan) {
    const set = days[key] || new Set();
    let run = 0, best = 0;
    for (const d of eligible) { if (set.has(d)) { run++; if (run > best) best = run; } else run = 0; }
    const cnt = eligible.filter(d => set.has(d)).length;
    if (best > 0 && (!mvp || best > mvp.run || (best === mvp.run && cnt > mvp.days))) mvp = { key, run: best, days: cnt };
    const missed = eligible.length - cnt;
    if (!weak || missed > weak.missed) weak = { key, missed };
  }
  return { mvp, weak };
}

function monthlyResults(db, ym, sched) {
  const wd = workdaysOfMonth(ym);
  return Object.keys(rules.plans).map(user => {
    const score = db.prepare("SELECT COALESCE(SUM(points),0) AS s FROM guide_scores WHERE user_name=? AND substr(date,1,7)=?").get(user, ym).s;
    const off = offDaySet(user, sched);
    const eff = wd.filter(x => !off.has(x)).length;
    const norm = eff > 0 ? Math.round(score / (eff * rules.dayMax) * rules.refDays * rules.dayMax) : null;
    const band = norm == null ? null : rules.monthlyBands.find(b => norm >= b.min) || null;
    return { user, score, workdays: wd.length, effDays: eff, offDays: wd.length - eff, norm, band, hl: stepHighlights(db, user, ym, sched) };
  });
}

function monthlyText(ym, results) {
  const [y, m] = ym.split("-");
  const lines = [`📊 *${y}년 ${Number(m)}월 업무길라잡이 결산*`, ""];
  for (const r of results) {
    const adj = r.offDays > 0 ? ` (연차·출장·공휴일 반영, 근무 ${r.effDays}일 기준)` : "";
    if (r.norm == null) { lines.push(`• ${r.user} — 해당 월 근무일 없음`); continue; }
    const b = r.band;
    const tail = b ? `${b.emoji} *${b.label}*${b.note ? ` — ${b.note}` : ""}` : "";
    lines.push(`• ${r.user} — ${r.score.toLocaleString()}점 → 환산 ${r.norm.toLocaleString()}점${adj} ${tail}`.trimEnd());
    const lab = k => rules.stepLabels[k] || k;
    if (r.hl && r.hl.mvp) lines.push(`    ⭐ 이번 달 MVP 단계: ${lab(r.hl.mvp.key)} (최장 연속 ${r.hl.mvp.run}일)`);
    const bands = rules.monthlyBands; // 큰 구간부터 정렬돼 있음 — 맨 아래가 경고장
    if ((!b || b.min === bands[bands.length - 1].min) && bands.length > 1 && r.hl && r.hl.weak) { // 경고장 구간(또는 그 아래)
      const up = b ? bands[bands.length - 2] : bands[bands.length - 1];
      lines.push(`    💡 다음 달 회복 가이드: '${lab(r.hl.weak.key)}' 단계를 ${r.hl.weak.missed}일 놓쳤어요. 이 단계부터 챙기고, 근무일 평균 하루 ${Math.ceil(up.min / rules.refDays)}점이면 ${b ? `${up.label} 구간으로 올라가요` : "월 상벌 구간에 들어가요"}.`);
    }
  }
  lines.push("", "_환산점수 = 월 획득점수 ÷ (근무일 × 100) × 2,100_");
  return lines.join("\n");
}

// 주 1회 돌발 미션: 그 주(월~금) 근무일 중 하루를 주(월요일 날짜)로 고정해 정한다 (새로고침해도 안 바뀜)
const weekKey = s => { const d = parse(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return fmt(d); }; // 그 주 월요일
function surpriseDay(wk) {
  const wd = [0, 1, 2, 3, 4].map(i => addDays(wk, i)).filter(isWorkday);
  if (wd.length === 0) return null;
  let h = 7;
  for (const c of wk) h = (h * 31 + c.charCodeAt(0)) % 100003;
  return wd[h % wd.length];
}
const surpriseQuestion = wk => {
  const n = Math.floor((parse(wk) - parse("2027-01-04")) / (7 * 86400000));
  const L = rules.surpriseQuestions.length;
  return rules.surpriseQuestions[((n % L) + L) % L];
};

// 연속 달성: 직전 근무일부터 거꾸로 100점을 채운 날 수 (연차·출장·공휴일·주말은 끊지 않고 건너뜀). 오늘은 화면에서 더한다. 돌발 미션 보너스는 제외.
function planDayMap(db, user, from, to) {
  const m = new Map();
  for (const r of db.prepare("SELECT date, SUM(points) AS s FROM guide_scores WHERE user_name=? AND date>=? AND date<? AND mission!='surprise' GROUP BY date").all(user, from, to)) m.set(r.date, r.s);
  return m;
}
function streakInfo(db, user, today, sched) {
  if (!isPlanUser(user)) return 0;
  const off = offDaySet(user, sched), m = planDayMap(db, user, addDays(today, -200), today);
  let n = 0, d = today;
  for (let g = 0; g < 200; g++) {
    d = addDays(d, -1);
    if (!isWorkday(d) || off.has(d)) continue;
    if ((m.get(d) || 0) >= rules.dayMax) n++; else break;
  }
  return n;
}

// 다음 신분까지 예상일: 최근 근무 20일 평균 점수로 남은 점수를 채우는 날 (연차·출장·공휴일 건너뜀). 기록이 3일 미만이면 날짜 없음.
function paceInfo(db, user, today, before, sched) {
  if (!isPlanUser(user)) return null;
  const next = rules.tiers.find(t => t.min > before);
  if (!next) return null;
  const remain = next.min - before;
  const off = offDaySet(user, sched), m = planDayMap(db, user, addDays(today, -90), today);
  const vals = [];
  let d = today;
  for (let g = 0; g < 90 && vals.length < 20; g++) {
    d = addDays(d, -1);
    if (d < today.slice(0, 4) + "-01-01") break;
    if (!isWorkday(d) || off.has(d)) continue;
    vals.push(m.get(d) || 0);
  }
  if (vals.length < 3) return { name: next.name, remain, date: null };
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  if (avg <= 0) return { name: next.name, remain, date: null };
  const need = Math.ceil(remain / avg);
  let n = 0; d = today;
  for (let g = 0; g < 1500 && n < need; g++) { d = addDays(d, 1); if (isWorkday(d) && !off.has(d)) n++; }
  return { name: next.name, remain, date: n >= need ? d : null, avg: Math.round(avg) };
}

// 주간 한 줄 회고 (그 주의 마지막 근무일에 보여준다): 100점 채운 날 수, 가장 꾸준히 해낸 단계
function weekReview(db, user, today, sched) {
  if (!isPlanUser(user)) return null;
  const wk = weekKey(today), days = [0, 1, 2, 3, 4].map(i => addDays(wk, i)).filter(isWorkday);
  const show = days.length > 0 && days[days.length - 1] === today || process.env.GUIDE_REVIEW_ALWAYS === "1"; // 테스트: .env에 GUIDE_REVIEW_ALWAYS=1
  const off = offDaySet(user, sched);
  const upto = addDays(today, 1);
  const worked = days.filter(x => x <= today && !off.has(x));
  const rows = db.prepare("SELECT date, mission, SUM(points) AS s FROM guide_scores WHERE user_name=? AND date>=? AND date<? AND mission!='surprise' GROUP BY date, mission").all(user, wk, upto);
  const perDay = new Map(), perMission = new Map();
  for (const r of rows) {
    perDay.set(r.date, (perDay.get(r.date) || 0) + r.s);
    if (r.s > 0) { const o = perMission.get(r.mission) || { days: 0, pts: 0 }; o.days++; o.pts += r.s; perMission.set(r.mission, o); }
  }
  const days100 = worked.filter(x => (perDay.get(x) || 0) >= rules.dayMax).length;
  let best = null;
  for (const [k, o] of perMission) if (!best || o.days > best.days || (o.days === best.days && o.pts > best.pts)) best = { key: k, ...o };
  return { show, days100, worked: worked.length, best: best ? best.key : null, bestDays: best ? best.days : 0 };
}

module.exports = { rules, fmt, todayStr, isWorkday, addDays, workdaysOfMonth, prevMonth, loadSchedule, offDaySet, mentions, isPlanUser, lowStreak, monthlyResults, monthlyText, refreshHolidays, seedHolidays, weekKey, streakInfo, paceInfo, weekReview, surpriseDay, surpriseQuestion };
