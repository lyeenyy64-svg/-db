// 업무 길라잡이(데일리 미션) — 점수 저장/조회 API.
// 완료 판정에 쓰는 "오늘 내가 입력한 기록"은 user_activity_log(data_input)에서 읽고,
// 점수는 guide_scores에 (사용자·날짜·미션·항목) 단위로 한 번만 쌓는다(중복 지급 방지).
// 이 라우트들은 server.cjs의 접속기록 미들웨어보다 먼저 등록되므로 활동로그/입력량 통계에 섞이지 않는다.
const L = require("./guide_lib.cjs");

module.exports = function setupGuide(app, db, extractUserName, deps = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS guide_scores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_name TEXT NOT NULL,
      date TEXT NOT NULL,
      mission TEXT NOT NULL,
      item_id TEXT NOT NULL,
      points INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      UNIQUE(user_name, date, mission, item_id)
    );
    CREATE INDEX IF NOT EXISTS idx_guide_scores_date ON guide_scores(date);
  `);

  L.seedHolidays(db);
  L.refreshHolidays(db, true);
  app.use("/api/guide", (req, res, next) => { L.refreshHolidays(db); next(); }); // 공휴일은 월간 주요일정 기준 — 달력에서 바꾸면 바로 반영

  const todayStr = () => {
    const d = new Date();
    const p = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  const myName = req => {
    const n = extractUserName(req);
    return n && n !== "알수없음" ? n : null;
  };

  // 오늘 내가 입력한 데이터 기록(경로·대상 채무자) — 클라이언트가 미션 항목별 완료를 판정하는 근거
  app.get("/api/guide/activity", (req, res) => {
    const user = myName(req);
    if (!user) return res.status(401).json({ error: "login required" });
    const date = todayStr();
    const rows = db.prepare(
      `SELECT path, ref_debtor_id AS refDebtorId, ts FROM user_activity_log
       WHERE type='data_input' AND user_name=? AND substr(ts,1,10)=? AND bytes > 0
       ORDER BY ts DESC LIMIT 2000`
    ).all(user, date);
    // 히스토리 삭제(활동로그에 안 남음)와 채무자 정보 수정(경로에 id가 없음)도 "그 채무자를 처리함"으로 인정
    try {
      for (const t of db.prepare("SELECT DISTINCT debtor_id AS id FROM guide_touch WHERE user_name=? AND date=?").all(user, date))
        rows.push({ path: "/api/kv/hist_m_" + t.id, refDebtorId: t.id, ts: date });
      for (const t of db.prepare("SELECT DISTINCT debtor_id AS id FROM debtor_edit_log WHERE changed_by=? AND substr(changed_at,1,10)=?").all(user, date))
        rows.push({ path: "/api/debtors/" + t.id, refDebtorId: t.id, ts: date });
    } catch {}
    res.json({ date, rows });
  });

  app.get("/api/guide/awards", (req, res) => {
    const user = myName(req);
    if (!user) return res.status(401).json({ error: "login required" });
    const date = todayStr();
    const rows = db.prepare("SELECT mission, item_id AS itemId, points FROM guide_scores WHERE user_name=? AND date=?").all(user, date);
    res.json({ date, rows, total: rows.reduce((s, r) => s + r.points, 0) });
  });

  // 점수 지급 — 오늘 날짜만, 같은 항목은 한 번만(INSERT OR IGNORE)
  app.post("/api/guide/award", (req, res) => {
    const user = myName(req);
    if (!user) return res.status(401).json({ error: "login required" });
    const b = req.body || {};
    const mission = String(b.mission || "").slice(0, 40);
    const itemId = String(b.itemId || "").slice(0, 120);
    const points = Math.max(0, Math.min(100, parseInt(b.points, 10) || 0));
    if (!mission || !itemId) return res.status(400).json({ error: "mission/itemId required" });
    const r = db.prepare("INSERT OR IGNORE INTO guide_scores (user_name, date, mission, item_id, points) VALUES (?,?,?,?,?)")
      .run(user, todayStr(), mission, itemId, points);
    res.json({ ok: true, added: r.changes > 0 });
  });

  // 올해(1/1~12/31) 누적 점수 + 전 영업일 진행 여부 — 신분(미니미) 등급과 표정에 쓴다.
  //  - before: 오늘을 뺀 올해 누적 (클라이언트가 오늘 점수를 더해 실시간으로 보여준다)
  //  - missedPrev: 직전 평일에 길라잡이 기록이 없고, 그 전에 한 번이라도 써 본 사람이면 true (처음 쓰는 사람에게 화내지 않게)
  app.get("/api/guide/summary", (req, res) => {
    const user = myName(req);
    if (!user) return res.status(401).json({ error: "login required" });
    const today = todayStr();
    const year = today.slice(0, 4);
    const before = db.prepare("SELECT COALESCE(SUM(points),0) AS s FROM guide_scores WHERE user_name=? AND substr(date,1,4)=? AND date<?")
      .get(user, year, today).s;
    const prev = new Date();
    do { prev.setDate(prev.getDate() - 1); } while (prev.getDay() === 0 || prev.getDay() === 6);
    const p = n => String(n).padStart(2, "0");
    const prevDate = `${prev.getFullYear()}-${p(prev.getMonth() + 1)}-${p(prev.getDate())}`;
    const prevHas = db.prepare("SELECT 1 FROM guide_scores WHERE user_name=? AND date=? AND points>0 LIMIT 1").get(user, prevDate);
    const usedBefore = db.prepare("SELECT 1 FROM guide_scores WHERE user_name=? AND date<? LIMIT 1").get(user, prevDate);
    // 직전 근무일 2일(연차·출장 제외) 연속 70점 미만이면 캐릭터가 잔소리한다 (2027 규칙 대상자만)
    let lowStreak = false;
    try { lowStreak = L.lowStreak(db, user, today, L.loadSchedule(db)); } catch { /* 일정을 못 읽으면 잔소리 생략 */ }
    let streak = 0, pace = null, week = null;
    try { const sched = L.loadSchedule(db); streak = L.streakInfo(db, user, today, sched); pace = L.paceInfo(db, user, today, before, sched); week = L.weekReview(db, user, today, sched); } catch (e) { console.error("[guide-summary]", e.message); }
    res.json({ year, before, prevDate, missedPrev: !prevHas && !!usedBefore, lowStreak, streak, pace, week });
  });

  // ── 주 1회 돌발 미션: 매주 정해진 하루에만 열린다 (날짜는 주 단위로 고정). 답을 내면 보너스 점수.
  db.exec(`CREATE TABLE IF NOT EXISTS guide_touch (user_name TEXT NOT NULL, date TEXT NOT NULL, debtor_id TEXT NOT NULL); CREATE INDEX IF NOT EXISTS idx_guide_touch ON guide_touch(user_name, date);`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS guide_surprise (
      user_name TEXT NOT NULL, ym TEXT NOT NULL, date TEXT NOT NULL, question TEXT, answer TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime')), PRIMARY KEY(user_name, ym)
    );
  `);
  const surpriseState = (user) => {
    const today = todayStr(), ym = L.weekKey(today); // ym 칸에는 그 주 월요일 날짜를 저장
    const active = L.surpriseDay(ym) === today || process.env.GUIDE_SURPRISE_TEST_DATE === today; // 테스트용: 서버 .env에 오늘 날짜를 넣으면 그날 열림
    const done = !!db.prepare("SELECT 1 FROM guide_surprise WHERE user_name=? AND ym=?").get(user, ym);
    return { active, done, ym, today, question: L.surpriseQuestion(ym), bonus: L.rules.surpriseBonus };
  };
  app.get("/api/guide/surprise", (req, res) => {
    const user = myName(req);
    if (!user) return res.status(401).json({ error: "login required" });
    const st = surpriseState(user);
    res.json({ active: st.active && !st.done, question: st.question, bonus: st.bonus, ym: st.ym });
  });
  app.post("/api/guide/surprise", (req, res) => {
    const user = myName(req);
    if (!user) return res.status(401).json({ error: "login required" });
    const st = surpriseState(user);
    if (!st.active || st.done) return res.status(409).json({ error: "not available" });
    const answer = String((req.body || {}).answer || "").trim().slice(0, 500);
    if (!answer) return res.status(400).json({ error: "answer required" });
    db.transaction(() => {
      db.prepare("INSERT OR IGNORE INTO guide_surprise (user_name, ym, date, question, answer) VALUES (?,?,?,?,?)").run(user, st.ym, st.today, st.question, answer);
      db.prepare("INSERT OR IGNORE INTO guide_scores (user_name, date, mission, item_id, points) VALUES (?,?,?,?,?)").run(user, st.today, "surprise", st.ym, st.bonus);
    })();
    res.json({ ok: true, bonus: st.bonus });
  });

  // ── 연체 에이징 순환: 한 번 나온 채무자는 다른 대상자를 한 바퀴 돈 뒤에야 다시 나온다 (올해 기록만 본다)
  db.exec("CREATE TABLE IF NOT EXISTS guide_aging_seen (user_name TEXT NOT NULL, date TEXT NOT NULL, debtor_id TEXT NOT NULL, PRIMARY KEY(user_name, date, debtor_id))");
  app.get("/api/guide/aging-seen", (req, res) => {
    const me = myName(req);
    if (!me) return res.status(401).json({ error: "login required" });
    const today = todayStr();
    const seen = {};
    for (const r of db.prepare("SELECT debtor_id AS id, MAX(date) AS d FROM guide_aging_seen WHERE user_name=? AND date<? AND substr(date,1,4)=? GROUP BY debtor_id").all(me, today, today.slice(0, 4))) seen[r.id] = r.d;
    res.json({ seen });
  });
  app.post("/api/guide/aging-seen", (req, res) => {
    const me = myName(req);
    if (!me) return res.status(401).json({ error: "login required" });
    const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.slice(0, 20).map(x => String(x).slice(0, 60)) : [];
    const ins = db.prepare("INSERT OR IGNORE INTO guide_aging_seen (user_name, date, debtor_id) VALUES (?,?,?)");
    db.transaction(() => { for (const id of ids) ins.run(me, todayStr(), id); })();
    res.json({ ok: true });
  });

  // ── 동료 응원 스티커: 오늘 100점을 채운 동료에게 👏 (점수 없음, 받은 응원은 본인에게만 보인다)
  db.exec("CREATE TABLE IF NOT EXISTS guide_cheer (date TEXT NOT NULL, from_user TEXT NOT NULL, to_user TEXT NOT NULL, PRIMARY KEY(date, from_user, to_user))");
  const planTotal = (u, date) => db.prepare("SELECT COALESCE(SUM(points),0) AS s FROM guide_scores WHERE user_name=? AND date=? AND mission!='surprise'").get(u, date).s;
  app.get("/api/guide/cheer", (req, res) => {
    const me = myName(req);
    if (!me) return res.status(401).json({ error: "login required" });
    const date = todayStr();
    const candidates = Object.keys(L.rules.plans).filter(u => u !== me && planTotal(u, date) >= L.rules.dayMax)
      .map(name => ({ name, sent: !!db.prepare("SELECT 1 FROM guide_cheer WHERE date=? AND from_user=? AND to_user=?").get(date, me, name) }));
    const received = db.prepare("SELECT from_user FROM guide_cheer WHERE date=? AND to_user=? ORDER BY rowid").all(date, me).map(r => r.from_user);
    res.json({ candidates, received });
  });
  app.post("/api/guide/cheer", (req, res) => {
    const me = myName(req);
    if (!me) return res.status(401).json({ error: "login required" });
    const to = String((req.body || {}).to || "");
    const date = todayStr();
    if (!L.rules.plans[to] || to === me || planTotal(to, date) < L.rules.dayMax) return res.status(409).json({ error: "not available" });
    db.prepare("INSERT OR IGNORE INTO guide_cheer (date, from_user, to_user) VALUES (?,?,?)").run(date, me, to);
    res.json({ ok: true });
  });

  // 월 결산 미리보기 (슬랙 발송 전 확인용) — 연차·출장·공휴일 비례 환산 포함
  app.get("/api/guide/monthly-preview", (req, res) => {
    if (!myName(req)) return res.status(401).json({ error: "login required" });
    const ym = /^\d{4}-\d{2}$/.test(String(req.query.ym || "")) ? String(req.query.ym) : L.prevMonth(todayStr().slice(0, 7));
    const results = L.monthlyResults(db, ym, L.loadSchedule(db));
    res.json({ ym, results, text: L.monthlyText(ym, results) });
  });

  // 일별/월별/연간 점수 (통계 화면용)
  app.get("/api/guide/stats", (req, res) => {
    const q = len => db.prepare(
      `SELECT substr(date,1,${len}) AS period, user_name AS user, SUM(points) AS score
       FROM guide_scores WHERE user_name NOT IN ('Claude','관리자')
       GROUP BY period, user ORDER BY period DESC`
    ).all();
    res.json({ daily: q(10), monthly: q(7), yearly: q(4) });
  });

  // 자동 슬랙 발송(오후 3시 알림·월 결산) — 슬랙 봇이 있을 때만
  if (deps.slack) require("./guide_jobs.cjs")(db, deps.slack);
};
