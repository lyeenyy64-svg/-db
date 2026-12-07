// 채권추심 활동일지 PDF(스캔/벡터 도형 PDF)의 "추심 활동 내역" 표를 OCR 단어 좌표로 복원한다.
// Windows OCR의 text는 표 열 단위로 뒤섞여 나오므로(날짜만 쭉, 구분만 쭉...) 좌표로 행/열을 다시 맞춘다.
// 입력: [{ width, height, words: [{ t, x, y, w, h }] }]  (페이지별, 이미지 픽셀 기준)
// 출력: "2026-11-13 추심상담(휴대폰) 2억 + 국세 2억/ 총 4억" 형태의 줄 문자열(행당 1줄). 표를 못 찾으면 "".

const DATE_RE = /^\d{4}[-./]\d{2}[-./]\d{2}$/;

// 표 열 경계(페이지 폭 대비 비율) — 활동일자 | 활동 구분 | 활동 내용 | 회수금액.
// 양식이 고정이라 비율로 고정한다.
const DEFAULT_COLS = [0.166, 0.313, 0.821];

function joinWords(ws) {
  // y 중심이 비슷한 단어끼리 한 줄로 묶고(위→아래), 줄 안에서는 x 순으로 이어붙인다.
  const sorted = [...ws].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
  const lines = [];
  for (const w of sorted) {
    const cy = w.y + w.h / 2;
    const last = lines[lines.length - 1];
    if (last && Math.abs(cy - last.cy) <= Math.max(w.h, last.h) * 0.6) {
      last.items.push(w);
      last.cy = (last.cy * (last.items.length - 1) + cy) / last.items.length;
    } else {
      lines.push({ cy, h: w.h, items: [w] });
    }
  }
  return lines
    .map(l => l.items.sort((a, b) => a.x - b.x).map(w => w.t).join(" "))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseActivityLogLayout(layout) {
  const out = [];
  for (const pg of Array.isArray(layout) ? layout : []) {
    const words = (pg.words || []).filter(w => w && w.t);
    if (!words.length || !pg.width) continue;

    const cols = DEFAULT_COLS.map(r => r * pg.width);

    // 날짜 열(맨 왼쪽)에 있는 날짜 단어 = 각 행의 기준점
    const dateWords = words
      .filter(w => DATE_RE.test(w.t) && w.x + w.w / 2 < cols[0])
      .sort((a, b) => a.y - b.y);
    if (!dateWords.length) continue;
    const centers = dateWords.map(w => w.y + w.h / 2);
    const gaps = centers.slice(1).map((c, i) => c - centers[i]);
    const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : dateWords[0].h * 3;
    const top0 = centers[0] - avgGap / 2;

    const rows = dateWords.map((dw, i) => ({
      date: dw.t.replace(/[./]/g, "-"),
      top: i === 0 ? top0 : (centers[i - 1] + centers[i]) / 2,
      bottom: i === centers.length - 1 ? centers[i] + avgGap / 2 : (centers[i] + centers[i + 1]) / 2,
      kind: [], body: [], amt: [],
    }));
    for (const w of words) {
      if (DATE_RE.test(w.t) && w.x + w.w / 2 < cols[0]) continue;
      const cy = w.y + w.h / 2, cx = w.x + w.w / 2;
      const r = rows.find(r => cy >= r.top && cy < r.bottom);
      if (!r) continue;
      if (cx < cols[0]) continue;
      if (cx < cols[1]) r.kind.push(w);
      else if (cx < cols[2]) r.body.push(w);
      else r.amt.push(w);
    }
    for (const r of rows) {
      const kind = joinWords(r.kind), body = joinWords(r.body), amt = joinWords(r.amt);
      const line = [r.date, kind, body].filter(Boolean).join(" ") + (amt ? ` (회수금액 ${amt})` : "");
      out.push(line);
    }
  }
  return out.join("\n");
}

module.exports = { parseActivityLogLayout };
