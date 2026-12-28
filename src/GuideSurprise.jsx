import { useEffect, useState } from "react";

// 주 1회 돌발 미션 — 서버가 정한 그날(주 단위로 고정)에만 열리는 가벼운 질문. 답하면 보너스 점수.
export default function GuideSurprise({ onDone }) {
  const [st, setSt] = useState(null);       // {active, question, bonus}
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [thanks, setThanks] = useState(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/guide/surprise").then(r => r.ok ? r.json() : null).then(j => { if (alive && j) setSt(j); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const r = await fetch("/api/guide/surprise", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer: text.trim() }) });
      if (r.ok) { setThanks(st?.bonus || 0); setSt(s => ({ ...s, active: false })); onDone && onDone(); }
    } catch { /* 다시 시도 */ }
    setBusy(false);
  };

  if (thanks != null) return <div style={{ padding: "8px 10px", marginBottom: 10, borderRadius: 10, background: "rgba(16,185,129,.12)", fontSize: 12, fontWeight: 700, color: "var(--ok)" }}>🎁 돌발 미션 완료! 보너스 +{thanks}점</div>;
  if (!st?.active) return null;
  return (
    <div style={{ border: "2px dashed #f59e0b", borderRadius: 12, padding: 12, marginBottom: 12, background: "rgba(245,158,11,.07)" }}>
      <div style={{ fontSize: 11, fontWeight: 800, color: "#d97706" }}>🎲 이번 주 돌발 미션 · 보너스 +{st.bonus}점</div>
      <div style={{ fontSize: 14, fontWeight: 800, color: "var(--tp)", margin: "4px 0 8px" }}>{st.question}</div>
      <textarea value={text} onChange={e => setText(e.target.value)} maxLength={500} rows={2} placeholder="가볍게 한두 줄로 적어 주세요"
        style={{ width: "100%", boxSizing: "border-box", padding: "6px 8px", borderRadius: 6, border: "1px solid var(--brd)", background: "var(--bg2)", color: "var(--tp)", fontSize: 12, resize: "vertical" }} />
      <div style={{ textAlign: "right", marginTop: 6 }}>
        <button disabled={!text.trim() || busy} onClick={submit} style={{ padding: "5px 14px", borderRadius: 6, fontSize: 12, fontWeight: 700, border: "none", background: "var(--acc)", color: "#fff", cursor: "pointer", opacity: text.trim() && !busy ? 1 : 0.5 }}>제출</button>
      </div>
    </div>
  );
}
