import { useState } from "react";

// 오늘의 행운점수 + 포춘쿠키 — 점수와 무관한 순수 재미 요소. 사람·날짜로 고정되어 새로고침해도 같은 결과가 나온다.
const COOKIES = [
  "오늘은 작은 한 걸음이 큰 마무리를 부릅니다.",
  "미뤄둔 전화 한 통이 좋은 소식을 데려옵니다.",
  "오늘 쓴 기록 한 줄이 내일의 나를 구해줍니다.",
  "점심 메뉴 선택이 오늘 운의 8할입니다.",
  "뜻밖의 입금이 문을 두드릴지도 몰라요.",
  "급할수록 한 번 더 확인하면 행운이 따라옵니다.",
  "오늘 만나는 첫 번째 동료에게 먼저 인사하세요.",
  "꾸준함은 가장 느리고 가장 확실한 지름길입니다.",
  "어려운 일은 아침에, 쉬운 일은 오후에. 오늘의 순서입니다.",
  "커피 한 잔의 여유가 한 건의 실수를 막아줍니다.",
  "오늘 해결한 한 건이 이번 달의 흐름을 바꿉니다.",
  "모르는 건 물어보는 사람이 오늘의 승자입니다.",
  "좋은 소식은 오후 세 시 전에 도착합니다.",
  "당신이 미뤄둔 그 일, 생각보다 10분이면 끝납니다.",
  "오늘의 작은 친절이 다음 협상의 열쇠가 됩니다.",
  "책상 위를 정리하면 머릿속도 함께 정리됩니다.",
  "오늘은 스스로를 칭찬해도 좋은 날입니다.",
  "한 번의 확인이 열 번의 수정보다 빠릅니다.",
  "기록은 기억보다 오래 갑니다. 오늘도 남기세요.",
  "예상치 못한 일정 변경이 오히려 행운이 됩니다.",
  "물 한 컵 마시고 시작하면 하루가 부드럽습니다.",
  "오늘 만난 어려움은 내일의 노하우가 됩니다.",
  "마감 한 시간 전의 집중력이 오늘의 보너스입니다.",
  "당신의 꼼꼼함을 알아봐 주는 사람이 가까이 있습니다.",
  "오늘은 평소보다 한 번 더 웃어 보세요. 운이 따라옵니다.",
  "잠깐의 스트레칭이 오후의 집중력을 지켜줍니다.",
  "행운은 준비된 체크리스트를 좋아합니다.",
  "오늘 끝낸 일은 내일의 여유가 됩니다.",
  "좋은 질문 하나가 긴 회의를 줄여줍니다.",
  "퇴근길에 오늘의 성과를 떠올리면 기분 좋은 하루가 됩니다.",
];

const hash = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 1000003; return h; };

export default function GuideFortune({ userName, today }) {
  const seed = hash(`${userName || ""}|${today}`);
  const score = (seed % 100) + 1;
  const cookie = COOKIES[(seed >> 3) % COOKIES.length];
  const key = `gqFortune_${userName || ""}_${today}`;
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(key) === "1"; } catch { return false; } });
  const crack = () => { setOpen(true); try { localStorage.setItem(key, "1"); } catch { /* 무시 */ } };
  const color = score >= 80 ? "#10b981" : score >= 50 ? "#f59e0b" : "var(--ts)";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", marginBottom: 10, borderRadius: 10, background: "var(--bg2)", fontSize: 12 }}>
      <span style={{ fontWeight: 800, color: "var(--tp)", flexShrink: 0 }}>🍀 오늘의 행운 <span style={{ color }}>{score}점</span></span>
      {open
        ? <span style={{ color: "var(--ts)", lineHeight: 1.4 }}>🥠 {cookie}</span>
        : <button onClick={crack} style={{ marginLeft: "auto", padding: "3px 10px", borderRadius: 6, fontSize: 11, fontWeight: 700, border: "1px solid var(--brd)", background: "var(--card)", color: "var(--tp)", cursor: "pointer" }}>🥠 포춘쿠키 열기</button>}
    </div>
  );
}
