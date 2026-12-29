// 업무 길라잡이 자동 슬랙 발송 — ① 오후 3시 진행 알림·퇴근 전 5시 누락 점검(개인 DM) ② 월 결산 상벌(바모딜_npl채권 채널)
// 슬랙 봇 토큰이 없으면 아무것도 보내지 않는다. 채널 ID는 backend/.env의 SLACK_GUIDE_CHANNEL_ID (저장소에 넣지 않는다).
const L = require("./guide_lib.cjs");

module.exports = function startGuideJobs(db, slack) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS guide_alert_log (date TEXT NOT NULL, user_name TEXT NOT NULL, sent_at TEXT DEFAULT (datetime('now','localtime')), PRIMARY KEY(date, user_name));
    CREATE TABLE IF NOT EXISTS guide_evening_log (date TEXT NOT NULL, user_name TEXT NOT NULL, sent_at TEXT DEFAULT (datetime('now','localtime')), PRIMARY KEY(date, user_name));
    CREATE TABLE IF NOT EXISTS guide_monthly_log (ym TEXT PRIMARY KEY, sent_at TEXT DEFAULT (datetime('now','localtime')));
  `);
  const channel = process.env.SLACK_GUIDE_CHANNEL_ID;
  let warnedNoChannel = false;

  async function slackIdOf(user) {
    const acc = db.prepare("SELECT id, email, slack_user_id FROM auth_accounts WHERE name=? AND approved=1 LIMIT 1").get(user);
    if (!acc) return null;
    if (acc.slack_user_id) return acc.slack_user_id;
    if (!acc.email) return null;
    const r = await slack.users.lookupByEmail({ email: acc.email });
    const id = r.user && r.user.id;
    if (id) db.prepare("UPDATE auth_accounts SET slack_user_id=? WHERE id=?").run(id, acc.id);
    return id || null;
  }

  // ① 오후 3시(이후)까지 3단계 미만이면 본인에게 DM — 하루 한 번, 연차·출장·공휴일·주말 제외
  async function afternoonAlert() {
    const now = new Date(), today = L.todayStr();
    if (!L.isWorkday(today) || now.getHours() < L.rules.alertHour || now.getHours() >= 18) return;
    const sched = L.loadSchedule(db);
    for (const user of Object.keys(L.rules.plans)) {
      try {
        if (L.offDaySet(user, sched).has(today)) continue;
        if (db.prepare("SELECT 1 FROM guide_alert_log WHERE date=? AND user_name=?").get(today, user)) continue;
        const done = db.prepare("SELECT COUNT(DISTINCT mission) AS c FROM guide_scores WHERE user_name=? AND date=? AND item_id IN ('step','none','pass')").get(user, today).c;
        if (done >= L.rules.alertMinSteps) continue;
        const id = await slackIdOf(user);
        if (!id) continue;
        const total = L.rules.plans[user].length;
        await slack.chat.postMessage({ channel: id, text: `⏰ [업무길라잡이] ${user}님, 오후 ${L.rules.alertHour}시 현재 ${done}/${total}단계 완료예요. 오늘 100점 만점을 향해 조금만 더 힘내볼까요? (일 ${L.rules.alertMinSteps}단계 미만 알림)` });
        db.prepare("INSERT OR IGNORE INTO guide_alert_log (date, user_name) VALUES (?,?)").run(today, user);
      } catch (e) { console.error("[guide-alert]", user, e.message); }
    }
  }

  // ①-2 퇴근 전(17시 이후) 누락 점검 — 아직 끝내지 못한 단계를 본인에게만 DM. 이미 eveningMinSteps단계 이상 끝냈거나 전부 끝냈으면 보내지 않는다. 하루 한 번.
  async function eveningCheck() {
    const now = new Date(), today = L.todayStr();
    if (!L.isWorkday(today) || now.getHours() < L.rules.eveningHour || now.getHours() >= 19) return;
    const sched = L.loadSchedule(db);
    for (const user of Object.keys(L.rules.plans)) {
      try {
        if (L.offDaySet(user, sched).has(today)) continue;
        if (db.prepare("SELECT 1 FROM guide_evening_log WHERE date=? AND user_name=?").get(today, user)) continue;
        const doneSet = new Set(db.prepare("SELECT DISTINCT mission FROM guide_scores WHERE user_name=? AND date=? AND item_id IN ('step','none','pass')").all(user, today).map(r => r.mission));
        const plan = L.rules.plans[user];
        const left = plan.map(p => p[0]).filter(k => !doneSet.has(k));
        if (left.length === 0 || doneSet.size >= L.rules.eveningMinSteps) continue;
        const id = await slackIdOf(user);
        if (!id) continue;
        const names = left.map(k => L.rules.stepLabels[k] || k).join(", ");
        await slack.chat.postMessage({ channel: id, text: `🌆 [업무길라잡이] ${user}님, 퇴근 전 점검이에요. 오늘 아직 못 끝낸 단계가 ${left.length}개 남았어요: ${names}` });
        db.prepare("INSERT OR IGNORE INTO guide_evening_log (date, user_name) VALUES (?,?)").run(today, user);
      } catch (e) { console.error("[guide-evening]", user, e.message); }
    }
  }

  // ② 매월 첫 근무일 오전 9시 이후, 지난달 결산을 채널에 한 번만 (2027-01 이후 월만 — 테스트 기간 점수는 발송하지 않는다)
  async function monthlyReport() {
    const now = new Date(), today = L.todayStr();
    if (!L.isWorkday(today) || now.getHours() < 9) return;
    const ym = today.slice(0, 7);
    if (L.workdaysOfMonth(ym)[0] !== today) return; // 이번 달 첫 근무일만
    const prev = L.prevMonth(ym);
    if (prev < "2027-01") return;
    if (db.prepare("SELECT 1 FROM guide_monthly_log WHERE ym=?").get(prev)) return;
    if (!channel) { if (!warnedNoChannel) { warnedNoChannel = true; console.warn("[guide-monthly] SLACK_GUIDE_CHANNEL_ID 미설정 — 월 결산을 보내지 못했습니다"); } return; }
    const text = L.monthlyText(prev, L.monthlyResults(db, prev, L.loadSchedule(db)));
    await slack.chat.postMessage({ channel, text });
    db.prepare("INSERT OR IGNORE INTO guide_monthly_log (ym) VALUES (?)").run(prev);
    console.log(`[guide-monthly] ${prev} 월 결산 발송`);
  }

  const tick = () => { L.refreshHolidays(db); afternoonAlert().catch(e => console.error("[guide-alert]", e.message)); eveningCheck().catch(e => console.error("[guide-evening]", e.message)); monthlyReport().catch(e => console.error("[guide-monthly]", e.message)); };
  setTimeout(tick, 30 * 1000).unref();
  setInterval(tick, 5 * 60 * 1000).unref();
};
