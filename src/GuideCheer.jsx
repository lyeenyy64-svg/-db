// 업무길라잡이 — 동료 응원 스티커 (점수 없음). 오늘 100점을 채운 동료에게 👏를 보내고, 받은 응원은 본인에게만 보인다.
import { useEffect, useState, useCallback } from "react";

export default function GuideCheer() {
  const [st, setSt] = useState(null);
  const load = useCallback(() => {
    fetch("/api/guide/cheer").then(r => r.ok ? r.json() : null).then(j => { if (j) setSt(j); }).catch(() => {});
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  if (!st || (st.candidates.length === 0 && st.received.length === 0)) return null;
  const send = async (to) => {
    try { await fetch("/api/guide/cheer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to }) }); } catch { /* 무시 */ }
    load();
  };
  const box = { padding: "8px 10px", marginBottom: 10, borderRadius: 10, background: "rgba(236,72,153,.08)", fontSize: 12, color: "var(--tp)", lineHeight: 1.6 };
  return (
    <div style={box}>
      {st.received.length > 0 && <div style={{ fontWeight: 800 }}>👏 오늘 받은 응원 {st.received.length}개 <span style={{ fontWeight: 500, color: "var(--tm)" }}>· {st.received.join(", ")} (나에게만 보여요)</span></div>}
      {st.candidates.map(c => (
        <div key={c.name} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <span><b>{c.name}</b>님이 오늘 100점을 채웠어요 🎉</span>
          {c.sent ? <span style={{ fontSize: 11, color: "var(--tm)" }}>응원 보냄 ✓</span>
            : <button onClick={() => send(c.name)} style={{ padding: "3px 10px", borderRadius: 8, border: "1px solid var(--brd)", background: "var(--card)", cursor: "pointer", fontSize: 12 }}>👏 보내기</button>}
        </div>
      ))}
    </div>
  );
}
