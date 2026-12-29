// 업무길라잡이 — 연속 달성 불꽃 + 주간 한 줄 회고 카드 (점수와 무관한 표시·칭호만)
import { GUIDE_RULES } from "./guideRules2027.js";

const box = { padding: "8px 10px", marginBottom: 10, borderRadius: 10, fontSize: 12, lineHeight: 1.5 };

export default function GuideProgress({ summary, planToday }) {
  if (!summary || !summary.week) return null; // 2027 플랜 대상자에게만
  const streak = (summary.streak || 0) + (planToday >= GUIDE_RULES.dayMax ? 1 : 0);
  const titles = GUIDE_RULES.streakTitles || [];
  const cur = [...titles].reverse().find(t => streak >= t[0]);
  const next = titles.find(t => streak < t[0]);
  const w = summary.week;
  const label = w.best ? (GUIDE_RULES.stepLabels?.[w.best] || w.best) : null;
  return (
    <>
      <div style={{ ...box, background: streak > 0 ? "rgba(245,158,11,.12)" : "var(--hover)", color: "var(--tp)", fontWeight: 700 }}>
        {streak > 0
          ? <>🔥 <b>{streak}일 연속</b> 100점{cur ? <> · <span style={{ color: "#d97706" }}>{cur[1]}</span></> : null}{next ? <span style={{ fontWeight: 500, color: "var(--tm)" }}> · {next[1]}까지 {next[0] - streak}일</span> : null}</>
          : <>🔥 오늘 100점을 채우면 연속 달성이 시작돼요</>}
      </div>
      {w.show && (
        <div style={{ ...box, background: "rgba(59,130,246,.08)", color: "var(--tp)" }}>
          <div style={{ fontWeight: 800 }}>📅 이번 주 회고</div>
          <div>100점 달성 <b>{w.days100}</b>/{w.worked}일{label ? <> · 가장 꾸준한 단계 <b>{label}</b>({w.bestDays}일)</> : null}</div>
          <div style={{ fontSize: 11, color: "var(--tm)" }}>
            {w.worked > 0 && w.days100 === w.worked ? "만점 주간! 이번 주는 완벽했어요 🎉" : w.days100 >= 3 ? "좋은 한 주였어요. 다음 주도 이 흐름으로!" : "다음 주엔 하루만 더 100점을 노려봐요."}
          </div>
        </div>
      )}
    </>
  );
}
