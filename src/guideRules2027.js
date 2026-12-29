// ─── 업무 길라잡이 2027 규칙 (고정) ─────────────────────────────────────────────
// 실제 값은 guide_rules.json 한 곳에만 둔다 (서버 backend/guide_lib.cjs도 같은 파일을 읽는다).
// 적용: 2027-01-01 ~ 2027-12-31 (그 전은 테스트 기간 — 점수는 연도별로 집계되므로 2026 점수는 2027에 섞이지 않는다)
// 일 최대 100점. 단계마다 점수는 한 번만 지급(건당 점수·단계 보너스 없음). 단계 정의는 GuideQuest.jsx의 buildMissions.
import rules from "./guide_rules.json";

export const GUIDE_RULES = rules;
export const GUIDE_RULES_VERSION = rules.version;
export const GUIDE_DAY_MAX = rules.dayMax;
export const GUIDE_PLANS = rules.plans;
let HOL = new Set(rules.holidays);
// 월간 주요일정의 '공휴일' 일정이 있으면 그것을 기준으로 한다 (없으면 guide_rules.json 목록) — 서버(guide_lib.cjs)와 같은 규칙
export const applyScheduleHolidays = (sched) => {
  const set = new Set();
  for (const s of Array.isArray(sched) ? sched : []) {
    if (!s || s.type !== "holiday" || !s.date) continue;
    const end = s.endDate && s.endDate >= s.date ? s.endDate : s.date;
    const d = new Date(`${s.date}T00:00:00`); let guard = 0;
    while (fmt(d) <= end && guard++ < 40) { set.add(fmt(d)); d.setDate(d.getDate() + 1); }
  }
  HOL = set.size ? set : new Set(rules.holidays);
};

const p2 = n => String(n).padStart(2, "0");
const fmt = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const isWorkday = (ymd) => { const d = new Date(`${ymd}T00:00:00`).getDay(); return d !== 0 && d !== 6 && !HOL.has(ymd); };
export const prevWorkday = (ymd) => { const d = new Date(`${ymd}T00:00:00`); do { d.setDate(d.getDate() - 1); } while (!isWorkday(fmt(d))); return fmt(d); };
export const nextWorkday = (ymd) => { const d = new Date(`${ymd}T00:00:00`); do { d.setDate(d.getDate() + 1); } while (!isWorkday(fmt(d))); return fmt(d); };
