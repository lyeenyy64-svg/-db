import { useEffect, useMemo, useState } from "react";
import { GUIDE_RULES } from "./guideRules2027.js";

// ─── 업무 길라잡이 미니미 ───────────────────────────────────────────────────────
// 올해(1/1~12/31) 누적 점수로 신분이 오르고, 신분에 맞는 그림이 길라잡이 위에 그려진다.
// 표정(mood)은 오늘/어제 진행 상황에 따라 바뀐다. 매년 1월 1일에 누적 점수가 0점으로 초기화된다.

// 신분 8단계 — 경계 점수는 guide_rules.json (2027 규칙)
export const TIERS = GUIDE_RULES.tiers.map((t, i, arr) => ({ name: t.name, min: t.min, max: arr[i + 1] ? arr[i + 1].min - 1 : Infinity }));

export const tierIndexOf = (score) => {
  const s = Math.max(0, Math.floor(Number(score) || 0));
  for (let i = TIERS.length - 1; i >= 0; i--) if (s >= TIERS[i].min) return i;
  return 0;
};

// 다음 신분까지 남은 점수와 진행률(0~1). 마지막(신)이면 null
export const nextTierInfo = (score) => {
  const i = tierIndexOf(score);
  if (i >= TIERS.length - 1) return null;
  const s = Math.max(0, Math.floor(Number(score) || 0));
  const next = TIERS[i + 1];
  return { name: next.name, remain: next.min - s, ratio: Math.min(1, (s - TIERS[i].min) / (next.min - TIERS[i].min)) };
};

const SKIN = "#ffe0bd", INK = "#3b2a20";

// 표정 — angry(어제 안 함) / normal / happy(진행 중) / cheer(오늘 미션 끝)
function Face({ mood }) {
  const eyes = {
    angry: <><circle cx="40" cy="54" r="2.6" fill={INK} /><circle cx="60" cy="54" r="2.6" fill={INK} /><path d="M32 45 L46 50 M68 45 L54 50" stroke={INK} strokeWidth="2.6" strokeLinecap="round" /></>,
    normal: <><circle cx="40" cy="53" r="2.8" fill={INK} /><circle cx="60" cy="53" r="2.8" fill={INK} /></>,
    happy: <path d="M35 55 Q40 48 45 55 M55 55 Q60 48 65 55" stroke={INK} strokeWidth="2.6" fill="none" strokeLinecap="round" />,
    cheer: <path d="M35 55 Q40 47 45 55 M55 55 Q60 47 65 55" stroke={INK} strokeWidth="2.8" fill="none" strokeLinecap="round" />,
  }[mood] || null;
  const mouth = {
    angry: <path d="M42 70 Q50 63 58 70" stroke={INK} strokeWidth="2.6" fill="none" strokeLinecap="round" />,
    normal: <path d="M44 66 L56 66" stroke={INK} strokeWidth="2.6" strokeLinecap="round" />,
    happy: <path d="M42 63 Q50 72 58 63" stroke={INK} strokeWidth="2.6" fill="none" strokeLinecap="round" />,
    cheer: <path d="M40 62 Q50 77 60 62 Z" fill="#c2185b" stroke={INK} strokeWidth="2" strokeLinejoin="round" />,
  }[mood] || null;
  return (
    <g>
      {mood === "angry" && <><ellipse cx="33" cy="62" rx="5" ry="3" fill="#ff7043" opacity=".45" /><ellipse cx="67" cy="62" rx="5" ry="3" fill="#ff7043" opacity=".45" /></>}
      {(mood === "happy" || mood === "cheer") && <><ellipse cx="32" cy="62" rx="5" ry="3" fill="#ff8a80" opacity=".5" /><ellipse cx="68" cy="62" rx="5" ry="3" fill="#ff8a80" opacity=".5" /></>}
      {eyes}{mouth}
      {mood === "angry" && <path d="M72 30 l4 -4 m-4 0 l4 4 M70 24 l0 -5 M78 28 l5 0" stroke="#e53935" strokeWidth="2.4" strokeLinecap="round" />}
      {mood === "cheer" && <path d="M78 24 l0 8 M74 28 l8 0 M20 30 l0 6 M17 33 l6 0" stroke="#f59e0b" strokeWidth="2.4" strokeLinecap="round" />}
    </g>
  );
}

// 머리카락 (모자에 가려지는 신분도 같이 그린다)
const Hair = ({ color = "#4e342e" }) => <path d="M25 52 Q23 24 50 24 Q77 24 75 52 Q68 36 50 36 Q32 36 25 52Z" fill={color} />;

// 신분별 몸/장신구. back: 얼굴 뒤, body: 몸통, front: 얼굴 위
const OUTFITS = [
  { // 0 노예 — 누더기 옷, 쇠사슬 목걸이, 땀방울
    back: null,
    body: <><path d="M26 100 Q26 76 50 76 Q74 76 74 100Z" fill="#8d6e63" /><path d="M36 86 l6 4 l-6 4 Z M60 92 l5 -3 l1 7 Z" fill="#6d4c41" /><path d="M30 100 l4 -5 l4 5 l4 -5 l4 5 l4 -5 l4 5 l4 -5 l4 5 l4 -5 l4 5" fill="none" stroke="#5d4037" strokeWidth="1.6" /></>,
    front: <><Hair color="#3e2723" /><path d="M32 76 Q50 88 68 76" fill="none" stroke="#757575" strokeWidth="3.4" strokeDasharray="4 2.2" strokeLinecap="round" /><path d="M78 40 q3 5 0 8 q-3 -3 0 -8Z" fill="#4fc3f7" /></>,
  },
  { // 1 평민 — 베이지 튜닉, 밀짚모자
    back: null,
    body: <><path d="M26 100 Q26 76 50 76 Q74 76 74 100Z" fill="#d7b98a" /><path d="M44 76 L50 86 L56 76" fill="none" stroke="#a1887f" strokeWidth="2" /><path d="M32 94 L68 94" stroke="#a1887f" strokeWidth="2.4" /></>,
    front: <><Hair /><ellipse cx="50" cy="31" rx="33" ry="7" fill="#e6c47a" stroke="#b08d3c" strokeWidth="1.6" /><path d="M34 31 Q34 11 50 11 Q66 11 66 31Z" fill="#f0d68f" stroke="#b08d3c" strokeWidth="1.6" /><path d="M34 27 L66 27" stroke="#c0392b" strokeWidth="3" /></>,
  },
  { // 2 기사 — 철 갑옷, 투구(붉은 깃털), 방패
    back: null,
    body: <><path d="M24 100 Q24 76 50 76 Q76 76 76 100Z" fill="#90a4ae" stroke="#546e7a" strokeWidth="1.8" /><path d="M50 78 L50 100 M34 86 Q50 92 66 86" stroke="#546e7a" strokeWidth="1.8" fill="none" /><circle cx="30" cy="80" r="6" fill="#b0bec5" stroke="#546e7a" strokeWidth="1.6" /><circle cx="70" cy="80" r="6" fill="#b0bec5" stroke="#546e7a" strokeWidth="1.6" /></>,
    front: <><path d="M24 50 Q22 18 50 18 Q78 18 76 50 L76 40 Q50 36 24 40Z" fill="#b0bec5" stroke="#546e7a" strokeWidth="1.8" strokeLinejoin="round" /><path d="M24 40 Q50 34 76 40" fill="none" stroke="#546e7a" strokeWidth="2.2" /><path d="M46 18 Q50 2 62 8 Q56 10 56 18Z" fill="#e53935" stroke="#b71c1c" strokeWidth="1.4" /></>,
  },
  { // 3 귀족 — 보라 코트, 금단추, 흰 스카프, 실크해트, 외알 안경
    back: null,
    body: <><path d="M24 100 Q24 76 50 76 Q76 76 76 100Z" fill="#5e3a8c" /><path d="M42 76 L50 92 L58 76 Z" fill="#fafafa" stroke="#bdbdbd" strokeWidth="1.2" /><circle cx="50" cy="94" r="2" fill="#f5b800" /><circle cx="50" cy="100" r="2" fill="#f5b800" /><path d="M24 100 Q24 90 30 84 M76 100 Q76 90 70 84" fill="none" stroke="#f5b800" strokeWidth="2" /></>,
    front: <><Hair color="#212121" /><ellipse cx="50" cy="29" rx="28" ry="5" fill="#212121" /><rect x="34" y="6" width="32" height="24" rx="3" fill="#2b2b2b" /><rect x="34" y="21" width="32" height="5" fill="#f5b800" /><circle cx="60" cy="53" r="7.5" fill="none" stroke="#f5b800" strokeWidth="1.8" /><path d="M66 58 Q70 70 66 80" fill="none" stroke="#f5b800" strokeWidth="1.2" /></>,
  },
  { // 4 왕 — 붉은 망토(흰 털 칼라), 금관
    back: <path d="M16 100 Q18 70 50 70 Q82 70 84 100Z" fill="#b71c1c" />,
    body: <><path d="M24 100 Q24 76 50 76 Q76 76 76 100Z" fill="#c62828" /><path d="M26 82 Q50 96 74 82 L74 90 Q50 104 26 90Z" fill="#fafafa" /><g fill="#212121"><circle cx="38" cy="90" r="1.3" /><circle cx="50" cy="94" r="1.3" /><circle cx="62" cy="90" r="1.3" /></g></>,
    front: <><Hair color="#6d4c41" /><path d="M30 30 L28 8 L40 20 L50 4 L60 20 L72 8 L70 30Z" fill="#fbc02d" stroke="#b8860b" strokeWidth="1.6" strokeLinejoin="round" /><rect x="30" y="26" width="40" height="6" rx="1.5" fill="#f9a825" stroke="#b8860b" strokeWidth="1.4" /><circle cx="50" cy="29" r="2.4" fill="#e53935" /><circle cx="38" cy="29" r="1.8" fill="#1e88e5" /><circle cx="62" cy="29" r="1.8" fill="#43a047" /></>,
  },
  { // 5 신 — 후광, 날개, 흰 금빛 로브
    back: <><circle cx="50" cy="52" r="48" fill="url(#gmGlow)" /><path d="M26 82 Q-4 58 6 40 Q10 62 30 70Z M74 82 Q104 58 94 40 Q90 62 70 70Z" fill="#fff" stroke="#e0d6a8" strokeWidth="1.4" /></>,
    body: <><path d="M24 100 Q24 76 50 76 Q76 76 76 100Z" fill="#fffdf2" stroke="#e8d48b" strokeWidth="1.6" /><path d="M36 78 Q50 96 64 78 M50 90 L50 100" fill="none" stroke="#e8c04a" strokeWidth="2.2" /></>,
    front: <><Hair color="#8d6e63" /><ellipse cx="50" cy="13" rx="19" ry="5.4" fill="none" stroke="#ffd54f" strokeWidth="3.6" /><path d="M20 22 l2 4 l4 1 l-4 2 l-1 4 l-3 -3 l-4 0 l3 -3Z" fill="#ffd54f" opacity=".85" /></>,
  },
];

// ── 귀족 계급(남작~공작): 같은 몸통에 색·모자·장신구만 바꾼다 ──
const NobleBody = ({ coat, trim, buttons = "#f5b800" }) => <><path d="M24 100 Q24 76 50 76 Q76 76 76 100Z" fill={coat} /><path d="M42 76 L50 92 L58 76 Z" fill="#fafafa" stroke="#bdbdbd" strokeWidth="1.2" /><circle cx="50" cy="94" r="2" fill={buttons} /><circle cx="50" cy="100" r="2" fill={buttons} /><path d="M24 100 Q24 90 30 84 M76 100 Q76 90 70 84" fill="none" stroke={trim} strokeWidth="2" /></>;
const OUTFIT_BARON = { // 남작 — 초록 코트, 은빛 단추 달린 베레모
  back: null,
  body: <NobleBody coat="#2e7d32" trim="#cfd8dc" buttons="#cfd8dc" />,
  front: <><Hair color="#4e342e" /><path d="M26 36 Q50 10 74 36 Q50 28 26 36Z" fill="#33691e" stroke="#1b5e20" strokeWidth="1.6" /><circle cx="50" cy="14" r="2.6" fill="#cfd8dc" /></>,
};
const OUTFIT_VISCOUNT = { // 자작 — 파란 코트, 흰 깃털 모자
  back: null,
  body: <NobleBody coat="#1565c0" trim="#e3f2fd" />,
  front: <><Hair color="#3e2723" /><path d="M20 34 L50 8 L80 34 Q50 27 20 34Z" fill="#0d47a1" stroke="#0a2f6b" strokeWidth="1.6" strokeLinejoin="round" /><path d="M62 16 Q80 2 82 20 Q72 14 64 22Z" fill="#fafafa" stroke="#bdbdbd" strokeWidth="1.2" /></>,
};
const OUTFIT_MARQUIS = { // 후작 — 자주빛 코트, 금띠 모자와 붉은 깃털, 외알 안경
  back: null,
  body: <NobleBody coat="#8e1b3a" trim="#f5b800" />,
  front: <><Hair color="#212121" /><ellipse cx="50" cy="30" rx="31" ry="5.4" fill="#3b0d1a" /><path d="M34 30 Q34 8 50 8 Q66 8 66 30Z" fill="#5a1226" /><rect x="34" y="23" width="32" height="5" fill="#f5b800" /><path d="M58 10 Q72 -2 76 14 Q66 10 62 18Z" fill="#e53935" stroke="#b71c1c" strokeWidth="1.2" /><circle cx="60" cy="53" r="7.5" fill="none" stroke="#f5b800" strokeWidth="1.8" /><path d="M66 58 Q70 70 66 80" fill="none" stroke="#f5b800" strokeWidth="1.2" /></>,
};
const OUTFIT_DUKE = { // 공작 — 남색 망토·코트, 금 어깨띠, 작은 은관(보석)
  back: <path d="M16 100 Q18 70 50 70 Q82 70 84 100Z" fill="#1a237e" />,
  body: <><NobleBody coat="#283593" trim="#f5b800" /><path d="M30 78 L70 98" stroke="#f5b800" strokeWidth="4" strokeLinecap="round" /></>,
  front: <><Hair color="#5d4037" /><path d="M34 28 L32 12 L42 20 L50 8 L58 20 L68 12 L66 28Z" fill="#cfd8dc" stroke="#78909c" strokeWidth="1.6" strokeLinejoin="round" /><rect x="34" y="25" width="32" height="5" rx="1.5" fill="#b0bec5" stroke="#78909c" strokeWidth="1.2" /><circle cx="50" cy="27.5" r="2.2" fill="#e53935" /><circle cx="41" cy="27.5" r="1.6" fill="#1e88e5" /><circle cx="59" cy="27.5" r="1.6" fill="#43a047" /></>,
};
// 노예·평민 / 남작·자작 / 백작(예전 귀족) / 후작·공작 / 왕 — 신분 순서대로 (예전 기사·신 그림은 쓰지 않는다)
const TIER_OUTFITS = [OUTFITS[0], OUTFITS[1], OUTFIT_BARON, OUTFIT_VISCOUNT, OUTFITS[3], OUTFIT_MARQUIS, OUTFIT_DUKE, OUTFITS[4]];

export function GuideMinimi({ tier = 0, mood = "normal", size = 56 }) {
  const t = Math.max(0, Math.min(TIER_OUTFITS.length - 1, tier));
  const o = TIER_OUTFITS[t];
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={`${TIERS[t].name} 미니미`} style={{ display: "block", flexShrink: 0, overflow: "visible" }}>
      <defs>
        <radialGradient id="gmGlow"><stop offset="0%" stopColor="#fff9c4" stopOpacity=".95" /><stop offset="100%" stopColor="#fff9c4" stopOpacity="0" /></radialGradient>
      </defs>
      {o.back}
      {o.body}
      <circle cx="50" cy="52" r="25" fill={SKIN} stroke={INK} strokeWidth="2.2" />
      <Face mood={mood} />
      {o.front}
    </svg>
  );
}

// ─── 전체화면 폭죽 (오늘 미션을 다 끝낸 순간) ──────────────────────────────────
const FW_COLORS = ["#ff5f00", "#f59e0b", "#10b981", "#3b82f6", "#ec4899", "#8b5cf6", "#ef4444", "#14b8a6"];
const FW_CSS = `@keyframes gmFw{0%{transform:translate(0,0) scale(1);opacity:1}70%{opacity:1}100%{transform:translate(var(--dx),var(--dy)) scale(.3);opacity:0}}
@keyframes gmFwMsg{0%{transform:scale(.6);opacity:0}15%{transform:scale(1.05);opacity:1}85%{opacity:1}100%{transform:scale(1);opacity:0}}
.gm-fw{position:absolute;width:9px;height:9px;border-radius:50%;opacity:0;animation:gmFw 1.7s ease-out both}`;

export function GuideFireworks({ onEnd, message = "오늘 주요업무를 끝냈습니다!" }) {
  const particles = useMemo(() => {
    const bursts = Array.from({ length: 11 }, (_, b) => ({ x: 8 + ((b * 37) % 84), y: 12 + ((b * 53) % 58), delay: b * 0.32 }));
    return bursts.flatMap((bu, b) => Array.from({ length: 30 }, (_, k) => {
      const ang = (k / 30) * Math.PI * 2, r = 110 + (k % 4) * 45;
      return { key: `${b}-${k}`, x: bu.x, y: bu.y, dx: Math.round(Math.cos(ang) * r), dy: Math.round(Math.sin(ang) * r), color: FW_COLORS[(k + b) % FW_COLORS.length], delay: bu.delay };
    }));
  }, []);
  useEffect(() => { const t = setTimeout(() => onEnd && onEnd(), 5200); return () => clearTimeout(t); }, [onEnd]);
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 3000, pointerEvents: "none", overflow: "hidden" }}>
      <style>{FW_CSS}</style>
      {particles.map(p => <span key={p.key} className="gm-fw" style={{ left: p.x + "vw", top: p.y + "vh", background: p.color, "--dx": p.dx + "px", "--dy": p.dy + "px", animationDelay: p.delay + "s" }} />)}
      <div style={{ position: "absolute", left: "50%", top: "42%", transform: "translate(-50%,-50%)", animation: "gmFwMsg 4.6s ease-out both", textAlign: "center", color: "#fff", textShadow: "0 3px 16px rgba(0,0,0,.6)", fontSize: 38, fontWeight: 900, whiteSpace: "nowrap" }}>🎆 {message} 🎆</div>
    </div>
  );
}

// ─── 헤더 말풍선: 오늘 아직 길라잡이를 안 했으면 진행을 권한다 ─────────────────
export function GuideNudge({ refreshKey, compact, onClick }) {
  const [st, setSt] = useState(null); // {today, missedPrev, tier}
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [a, s] = await Promise.all([
          fetch("/api/guide/awards").then(r => r.ok ? r.json() : Promise.reject()),
          fetch("/api/guide/summary").then(r => r.ok ? r.json() : Promise.reject()),
        ]);
        if (alive) setSt({ today: a.total || 0, missedPrev: !!s.missedPrev, tier: tierIndexOf((s.before || 0) + (a.total || 0)) });
      } catch { /* 조용히 무시 */ }
    };
    load();
    const t = setInterval(load, 5 * 60 * 1000);
    return () => { alive = false; clearInterval(t); };
  }, [refreshKey]);
  if (!st || st.today > 0) return null;
  const angry = st.missedPrev;
  return (
    <button onClick={onClick} title="업무 길라잡이 열기" style={{ display: "flex", alignItems: "center", gap: 6, padding: "2px 10px 2px 4px", borderRadius: 18, border: `1px solid ${angry ? "var(--err)" : "var(--acc)"}`, background: "var(--card)", color: angry ? "var(--err)" : "var(--acc)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
      <GuideMinimi tier={st.tier} mood={angry ? "angry" : "normal"} size={28} />
      {!compact && <span>{angry ? "어제 안 하셨어요! 업무길라잡이를 진행해 주세요" : "업무길라잡이를 진행해 주세요"}</span>}
    </button>
  );
}
