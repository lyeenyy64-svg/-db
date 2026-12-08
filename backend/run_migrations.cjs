// update_server.bat 이 서버 재시작 전에 실행하는 1회성 데이터 작업 모음.
// 각 작업은 id 로 한 번만 실행되고(kv_store 'migrations_applied'에 기록), 실패해도 서버 재시작은 막지 않는다.
// 새 작업은 MIGRATIONS 끝에 추가한다. 이미 실행된 id 는 다시 돌지 않으므로 id 를 바꾸지 말 것.

const path = require("path");
const fs = require("fs");
const Database = require("better-sqlite3");

const DB_PATH = process.env.DEBTFLOW_DB_PATH || path.join(__dirname, "..", "db", "debtflow.db");
const KEY = "migrations_applied";

const loadOrders = (db) => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "collectionData.js"), "utf8")
    .replace(/export const COLLECTION_ORDERS =/, "module.exports =");
  const m = { exports: [] };
  new Function("module", src)(m);
  const kv = (key, fallback) => {
    const row = db.prepare("SELECT value FROM kv_store WHERE key = ?").get(key);
    if (!row) return fallback;
    try { return JSON.parse(row.value) ?? fallback; } catch { return fallback; }
  };
  const ed = kv("collection_edits", {});
  const manual = kv("collection_manual", []);
  const deleted = kv("collection_deleted_ids", []);
  const orders = [...m.exports, ...manual].filter(o => !deleted.includes(o.id)).map(o => ({ ...o, ...(ed[o.id] || {}) }));
  return { orders, ed };
};

const putKv = (db, key, value) => db.prepare(
  "INSERT INTO kv_store (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')"
).run(key, JSON.stringify(value));

const crypto = require("crypto");
const BRAND_RAW = { B: "바로고", D: "딜버", M: "바다코리아", G: "그라이더", E: "에이퍼스", A2: "A2" };

const kvGet = (db, key, fb) => { try { return JSON.parse(db.prepare("SELECT value FROM kv_store WHERE key = ?").get(key)?.value) ?? fb; } catch { return fb; } };
const DEBTOR_SEL = "SELECT id, name, brand_code AS brand, principal_balance AS bal, (principal_balance + adjustment - collected_amount) AS legal FROM debtors WHERE ";
const claimOf = (d) => d.bal || d.legal || 0;   // 원채무액이 0이면 법무기준잔액을 채권액으로 본다

// 이름으로 채무자 1명 특정. 정확히 1명이 아니면 예외 (→ 다음 배포 때 다시 시도).
const findOne = (db, name) => {
  let cands = db.prepare(DEBTOR_SEL + "name = ?").all(name);
  if (!cands.length) cands = db.prepare(DEBTOR_SEL + "name LIKE ?").all(name + "(%");   // '이름(보증인)' 형태 표기
  if (cands.length === 1) return cands[0];
  const list = db.prepare(DEBTOR_SEL + "REPLACE(name, ' ', '') LIKE ?").all(`%${name}%`)
    .map(c => `${c.id}:${c.name}/${c.brand}/${c.bal}`).join(", ");
  throw new Error(`${name}: 정확히 일치하는 채무자 ${cands.length}명 — 1명이어야 합니다. 이름 포함 후보: ${list || "없음"}`);
};

// 추심의뢰 목록에 수동 추가한다. main 이 있으면 그 사람의 연대보증인으로 추가(채무자 DB에 없어도 됨, 브랜드·채권액은 주채무자를 따름).
const addOrderFor = (db, name, agencyName, requestDate, main) => {
  const own = main ? db.prepare(DEBTOR_SEL + "name = ?").all(name) : [findOne(db, name)];
  if (own.length > 1) throw new Error(`${name}: 채무자 ${own.length}명 — 모호해서 건너뜀`);
  const d = own[0] || findOne(db, main);
  const manual = kvGet(db, "collection_manual", []);
  if (manual.some(o => o.debtorName === name && o.agencyName === agencyName)) return `${name}: 이미 ${agencyName} 의뢰가 있어 건너뜀`;
  const order = {
    id: "CO_M_" + crypto.randomBytes(4).toString("hex"),
    agencyName, brandRaw: BRAND_RAW[d.brand] || d.brand, brand: d.brand,
    debtorName: own[0] ? own[0].name : name, debtorRole: main ? "연대보증인" : "주채무자", mainDebtorName: main || "",
    requestAmount: claimOf(d), amountDetail: "", requestDate,
    condition: "", agencyPerson: "", agencyPhone: "", cost: "", activities: "", monthlyUpdates: [], recoveredAmount: 0,
    debtorId: own[0] ? own[0].id : null, createdAt: new Date().toISOString().slice(0, 10),
  };
  putKv(db, "collection_manual", [...manual, order]);
  if (order.debtorId) putKv(db, "collection_manual_overrides", { ...kvGet(db, "collection_manual_overrides", {}), [order.id]: order.debtorId });
  return `${order.debtorName}${main ? `(${main}의 연대보증인)` : ""} (${d.id}, 브랜드 ${d.brand}, 채권액 ${order.requestAmount}) → ${agencyName}, 요청일 ${requestDate}`;
};

const MIGRATIONS = [
  {
    // 나라신용정보 의뢰건 중 요청일이 빈 건만 2026.11.05 로 채운다 (이미 입력된 날짜는 건드리지 않음)
    id: "2026-11-05-nara-request-date",
    run(db) {
      const { orders, ed } = loadOrders(db);
      const targets = orders.filter(o => o.agencyName === "나라신용정보" && !o.requestDate);
      const next = { ...ed };
      targets.forEach(o => { next[o.id] = { ...(next[o.id] || {}), requestDate: "2026.11.05" }; });
      putKv(db, "collection_edits", next);
      return `나라신용정보 ${targets.length}건 요청일 2026.11.05 기록`;
    },
  },
  // 사람별로 따로 두어, 특정이 안 되는 이름은 그 건만 다음 배포 때 다시 시도한다
  ...["김이진", "박선우", "박태경"].map(name => ({
    id: `2026-11-05-nara-add-${name}`,
    run: (db) => addOrderFor(db, name, "나라신용정보", "2025.11.20"),
  })),
  {
    // 박은은 박태경의 연대보증인 (별도 채무자 아님)
    id: "2026-11-05-nara-add-박은",
    run: (db) => addOrderFor(db, "박은", "나라신용정보", "2025.11.20", "박태경"),
  },
  {
    // 앞서 원채무액 0으로 들어간 건의 채권액을 법무기준잔액으로 보정 (0원인 건만)
    id: "2026-11-05-nara-fix-zero-amount",
    run(db) {
      const ed = kvGet(db, "collection_edits", {});
      const fixed = [];
      for (const o of kvGet(db, "collection_manual", [])) {
        if (o.agencyName !== "나라신용정보" || o.requestAmount || ed[o.id]?.requestAmount || !o.debtorId) continue;
        const d = db.prepare(DEBTOR_SEL + "id = ?").get(o.debtorId);
        if (d && claimOf(d)) { ed[o.id] = { ...(ed[o.id] || {}), requestAmount: claimOf(d) }; fixed.push(`${o.debtorName} ${claimOf(d)}`); }
      }
      putKv(db, "collection_edits", ed);
      return fixed.length ? `채권액 보정: ${fixed.join(", ")}` : "보정할 건 없음";
    },
  },
  {
    // 미래신용정보 의뢰건 전체의 추심요청일을 2026.11.09 로 통일 (기존 날짜도 덮어씀)
    id: "2026-11-09-mirae-request-date",
    run(db) {
      const { orders, ed } = loadOrders(db);
      const targets = orders.filter(o => o.agencyName === "미래신용정보");
      const next = { ...ed };
      targets.forEach(o => { next[o.id] = { ...(next[o.id] || {}), requestDate: "2026.11.09" }; });
      putKv(db, "collection_edits", next);
      return `미래신용정보 ${targets.length}건 요청일 2026.11.09 기록`;
    },
  },
  {
    // 새한신용정보 의뢰건 전체의 추심요청일을 2026.11.09 로 통일 (기존 날짜도 덮어씀)
    id: "2026-11-09-saehan-request-date",
    run(db) {
      const { orders, ed } = loadOrders(db);
      const targets = orders.filter(o => o.agencyName === "새한신용정보");
      const next = { ...ed };
      targets.forEach(o => { next[o.id] = { ...(next[o.id] || {}), requestDate: "2026.11.09" }; });
      putKv(db, "collection_edits", next);
      return `새한신용정보 ${targets.length}건 요청일 2026.11.09 기록`;
    },
  },
  {
    // 새한신용정보 의뢰건 전체의 수수료를 25%로 변경 (조건 문구가 '추심금액의 N%' 형태면 함께 맞춤)
    id: "2026-11-09-saehan-fee-25",
    run(db) {
      const { orders, ed } = loadOrders(db);
      const targets = orders.filter(o => o.agencyName === "새한신용정보");
      const next = { ...ed };
      targets.forEach(o => {
        const patch = { feeRate: "25%" };
        if (/^추심금액의\s*\d+(\.\d+)?%$/.test((o.condition || "").trim())) patch.condition = "추심금액의 25%";
        next[o.id] = { ...(next[o.id] || {}), ...patch };
      });
      putKv(db, "collection_edits", next);
      return `새한신용정보 ${targets.length}건 수수료 25% 기록`;
    },
  },
  {
    // (대체됨) 심훈 1건만 바꾸던 작업 — 아래 "2026-12-04-duckjin-to-hyunjin-all" 가 대신 처리한다.
    id: "2026-12-04-simhun-assignee-to-hyunjin",
    run() { return "대체됨(전체 이관 작업에서 처리)"; },
  },
  {
    // 덕진 담당 채무자 전부를 현진(배현진)으로 이관. 오늘부터 현진으로 귀속되고, 과거 입금 실적은 덕진 몫으로 그대로 남는다.
    // 상세 화면에는 prev_assignee 로 "덕진 → 현진 변경"이 표시된다. 담당자 목록(app_config)에도 현진을 추가한다(미배정 방지).
    // 앞서 심훈 1건이 이력 없이(현진 단독 이력) 넘어간 경우도 과거 이력을 덕진으로 복원한다.
    id: "2026-12-04-duckjin-to-hyunjin-all",
    run(db) {
      const FROM = "덕진", TO = "현진";
      if (!db.prepare("PRAGMA table_info(debtors)").all().some(c => c.name === "prev_assignee")) db.exec("ALTER TABLE debtors ADD COLUMN prev_assignee TEXT");
      const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const rows = db.prepare("SELECT id, name, assignee, prev_assignee, date(created_at) AS cd FROM debtors WHERE assignee = ? OR (assignee = ? AND prev_assignee = ?)").all(FROM, TO, FROM);
      const hist = db.prepare("SELECT effective_date, assignee FROM assignee_history WHERE debtor_id = ? ORDER BY effective_date, id");
      const upsert = db.prepare("INSERT INTO assignee_history (debtor_id, assignee, effective_date) VALUES (?, ?, ?) ON CONFLICT(debtor_id, effective_date) DO UPDATE SET assignee = excluded.assignee");
      const log = db.prepare("INSERT INTO debtor_edit_log (debtor_id, debtor_name, changed_by, field_name, field_label, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?)");
      let moved = 0, restored = 0;
      db.transaction(() => {
        for (const d of rows) {
          const base = d.cd || "2024-01-01";
          if (d.assignee === FROM) {
            if (!hist.all(d.id).length) upsert.run(d.id, FROM, base);
            db.prepare("UPDATE debtors SET prev_assignee = ?, assignee = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(FROM, TO, d.id);
            upsert.run(d.id, TO, today);
            log.run(d.id, d.name, "시스템", "assignee", "담당자", FROM, TO);
            moved++;
          } else {
            const h = hist.all(d.id);
            if (h.length === 1 && h[0].assignee === TO && h[0].effective_date < today) {
              db.prepare("DELETE FROM assignee_history WHERE debtor_id = ?").run(d.id);
              upsert.run(d.id, FROM, base);
              upsert.run(d.id, TO, today);
              restored++;
            }
          }
        }
        const row = db.prepare("SELECT value FROM kv_store WHERE key = 'app_config'").get();
        if (row) {
          const cfg = JSON.parse(row.value);
          if (Array.isArray(cfg.assignees) && !cfg.assignees.includes(TO)) {
            cfg.assignees.push(TO);
            putKv(db, "app_config", cfg);
          }
        }
      })();
      return `덕진 → 현진 이관 ${moved}건, 과거 이력 복원 ${restored}건 (담당자 목록에 현진 확인)`;
    },
  },
  {
    // 전체 이관(2026-12-04-duckjin-to-hyunjin-all)이 과했던 것을 바로잡는다: 지정한 8명만 덕진 → 현진(배현진)으로 두고,
    // 나머지는 덕진으로 되돌린다(과거 이력·실적 유지). 대상은 개인정보를 코드에 남기지 않으려고 이름|브랜드|분류의 해시로 식별한다.
    id: "2026-12-04-duckjin-to-hyunjin-only-8",
    run(db) {
      const FROM = "덕진", TO = "현진";
      const KEEP = new Set(["5407be786f7fd550","aee69504968fad39","7959f8d01f43ee0b","d29441cfef00d980","e4d77578fc2f741a","ab3b831f08a4043a","f9da65fa4ee34e1d","cb1d3a0394b3956d"]);
      const hashOf = (d) => crypto.createHash("sha256").update([d.name, d.brand, d.category].join("|")).digest("hex").slice(0, 16);
      if (!db.prepare("PRAGMA table_info(debtors)").all().some(c => c.name === "prev_assignee")) db.exec("ALTER TABLE debtors ADD COLUMN prev_assignee TEXT");
      const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const rows = db.prepare("SELECT id, name, brand_code AS brand, category, assignee, prev_assignee, date(created_at) AS cd FROM debtors WHERE assignee IN (?, ?)").all(FROM, TO);
      const upsert = db.prepare("INSERT INTO assignee_history (debtor_id, assignee, effective_date) VALUES (?, ?, ?) ON CONFLICT(debtor_id, effective_date) DO UPDATE SET assignee = excluded.assignee");
      const log = db.prepare("INSERT INTO debtor_edit_log (debtor_id, debtor_name, changed_by, field_name, field_label, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?)");
      let moved = 0, reverted = 0, already = 0; const seen = new Set();
      db.transaction(() => {
        for (const d of rows) {
          const h = hashOf(d);
          if (KEEP.has(h) && d.assignee === FROM) {
            if (!db.prepare("SELECT 1 FROM assignee_history WHERE debtor_id = ?").get(d.id)) upsert.run(d.id, FROM, d.cd && d.cd < today ? d.cd : "2024-01-01");
            db.prepare("UPDATE debtors SET prev_assignee = ?, assignee = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(FROM, TO, d.id);
            upsert.run(d.id, TO, today);
            log.run(d.id, d.name, "시스템", "assignee", "담당자", FROM, TO);
            seen.add(h); moved++;
          } else if (KEEP.has(h)) {
            seen.add(h); already++;   // 이미 현진
            // 이전 작업이 이력을 현진 단독으로 만들어 둔 경우, 과거를 덕진으로 복원
            const hs = db.prepare("SELECT assignee, effective_date FROM assignee_history WHERE debtor_id = ?").all(d.id);
            if (hs.length === 1 && hs[0].assignee === TO && d.cd && d.cd < hs[0].effective_date) upsert.run(d.id, FROM, d.cd);
          } else if (d.assignee === TO && d.prev_assignee === FROM) {
            // 지정 8명이 아닌데 전체 이관 때 현진으로 넘어간 건 → 덕진으로 원복
            db.prepare("UPDATE debtors SET assignee = ?, prev_assignee = NULL, updated_at = datetime('now','localtime') WHERE id = ?").run(FROM, d.id);
            db.prepare("DELETE FROM assignee_history WHERE debtor_id = ? AND assignee = ? AND effective_date >= ?").run(d.id, TO, today);
            db.prepare("DELETE FROM debtor_edit_log WHERE debtor_id = ? AND changed_by = '시스템' AND field_name = 'assignee' AND old_value = ? AND new_value = ?").run(d.id, FROM, TO);
            if (!db.prepare("SELECT 1 FROM assignee_history WHERE debtor_id = ?").get(d.id)) upsert.run(d.id, FROM, d.cd && d.cd < today ? d.cd : "2024-01-01");
            reverted++;
          }
        }
        const row = db.prepare("SELECT value FROM kv_store WHERE key = 'app_config'").get();
        if (row) {
          const cfg = JSON.parse(row.value);
          if (Array.isArray(cfg.assignees) && !cfg.assignees.includes(TO)) { cfg.assignees.push(TO); putKv(db, "app_config", cfg); }
        }
      })();
      return `지정 대상 ${seen.size}/${KEEP.size}명 확인 (신규 이관 ${moved}, 이미 현진 ${already}), 덕진으로 원복 ${reverted}건`;
    },
  },
  {
    // 지정한 11명만 덕진 → 혜원(조혜원)으로 이관. 오늘부터 혜원 몫, 과거 입금 실적은 덕진 유지, 상세 화면에 "덕진 → 혜원 변경 · 날짜" 표시.
    // 대상은 개인정보를 코드에 남기지 않으려고 이름|브랜드|분류의 해시로 식별한다("김재원 A"는 공백 유무 두 표기 모두 허용).
    id: "2026-12-04-duckjin-to-hyewon-11",
    run(db) {
      const FROM = "덕진", TO = "혜원";
      const KEEP = new Set(["a487571d06e11858","b494a86ade0ccfa5","a3265d595fe3d0ca","9c660c97afec63f2","3cc5ff28f7b5d3c2","89289ebe07910786","7cd709c4b36f51e9","99c7153eea3a0c80","43fac4beb11ceafe","f77f1807b18a9c90","f87ec1817c25466c","9ce93fcc44300bcd"]);
      const hashOf = (d) => crypto.createHash("sha256").update([d.name, d.brand, d.category].join("|")).digest("hex").slice(0, 16);
      if (!db.prepare("PRAGMA table_info(debtors)").all().some(c => c.name === "prev_assignee")) db.exec("ALTER TABLE debtors ADD COLUMN prev_assignee TEXT");
      const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const rows = db.prepare("SELECT id, name, brand_code AS brand, category, assignee, date(created_at) AS cd FROM debtors WHERE assignee = ?").all(FROM);
      const upsert = db.prepare("INSERT INTO assignee_history (debtor_id, assignee, effective_date) VALUES (?, ?, ?) ON CONFLICT(debtor_id, effective_date) DO UPDATE SET assignee = excluded.assignee");
      const log = db.prepare("INSERT INTO debtor_edit_log (debtor_id, debtor_name, changed_by, field_name, field_label, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?)");
      let moved = 0;
      db.transaction(() => {
        for (const d of rows) {
          if (!KEEP.has(hashOf(d))) continue;
          if (!db.prepare("SELECT 1 FROM assignee_history WHERE debtor_id = ?").get(d.id)) upsert.run(d.id, FROM, d.cd && d.cd < today ? d.cd : "2024-01-01");
          db.prepare("UPDATE debtors SET prev_assignee = ?, assignee = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(FROM, TO, d.id);
          upsert.run(d.id, TO, today);
          log.run(d.id, d.name, "시스템", "assignee", "담당자", FROM, TO);
          moved++;
        }
        const row = db.prepare("SELECT value FROM kv_store WHERE key = 'app_config'").get();
        if (row) {
          const cfg = JSON.parse(row.value);
          if (Array.isArray(cfg.assignees) && !cfg.assignees.includes(TO)) { cfg.assignees.push(TO); putKv(db, "app_config", cfg); }
        }
      })();
      return `덕진 → 혜원 이관 ${moved}건 (지정 11명 기준, 공백 표기 변형 포함 최대 12개 해시)`;
    },
  },
  {
    // 변경일(effective_date)이 입금일보다 늦어서 과거 입금이 현재 담당자(현진/혜원)로 잡히던 문제 보정:
    // 직전 담당자(prev_assignee)의 이력이 가장 처음이 아니면, 아주 이른 날짜로 직전 담당자 이력을 깔아 둔다.
    id: "2026-12-04-assignee-history-baseline",
    run(db) {
      const rows = db.prepare("SELECT id, prev_assignee FROM debtors WHERE prev_assignee IS NOT NULL AND prev_assignee != ''").all();
      const first = db.prepare("SELECT assignee FROM assignee_history WHERE debtor_id = ? ORDER BY effective_date ASC, id ASC LIMIT 1");
      const ins = db.prepare("INSERT OR IGNORE INTO assignee_history (debtor_id, assignee, effective_date) VALUES (?, ?, '2000-01-01')");
      let fixed = 0;
      db.transaction(() => {
        for (const d of rows) {
          const f = first.get(d.id);
          if (!f || f.assignee !== d.prev_assignee) { ins.run(d.id, d.prev_assignee); fixed++; }
        }
      })();
      return `기준 이력 보정 ${fixed}건 (전체 ${rows.length}건 검사)`;
    },
  },
  {
    // 배포 시점에 덕진 담당으로 남아 있는 채무자 전부를 현진(배현진)·혜원(조혜원)에게 무작위로 균등 배분한다.
    // 같은 사람(이름+브랜드)의 여러 채무 항목은 한 담당자에게 같이 가도록 묶어서 나누고, 인원이 적은 쪽에 먼저 채워 건수를 맞춘다.
    // 오늘부터 새 담당자 몫이고 과거 입금 실적은 덕진 유지, 상세 화면에 "덕진 → 현진/혜원 변경 · 날짜" 표시. 이름 등 개인정보는 로그에 남기지 않는다.
    id: "2026-12-08-duckjin-random-split-hyunjin-hyewon",
    run(db) {
      const FROM = "덕진", TARGETS = ["현진", "혜원"];
      if (!db.prepare("PRAGMA table_info(debtors)").all().some(c => c.name === "prev_assignee")) db.exec("ALTER TABLE debtors ADD COLUMN prev_assignee TEXT");
      const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const rows = db.prepare("SELECT id, name, brand_code AS brand, assignee, date(created_at) AS cd FROM debtors WHERE assignee = ?").all(FROM);
      const upsert = db.prepare("INSERT INTO assignee_history (debtor_id, assignee, effective_date) VALUES (?, ?, ?) ON CONFLICT(debtor_id, effective_date) DO UPDATE SET assignee = excluded.assignee");
      const log = db.prepare("INSERT INTO debtor_edit_log (debtor_id, debtor_name, changed_by, field_name, field_label, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?)");
      const groups = new Map();
      for (const d of rows) {
        const k = String(d.name || "").replace(/(.*?)/g, "").replace(/s+/g, "") + "|" + d.brand;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(d);
      }
      const list = [...groups.values()];
      for (let i = list.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [list[i], list[j]] = [list[j], list[i]]; }
      const count = { 현진: 0, 혜원: 0 };
      db.transaction(() => {
        for (const g of list) {
          const to = count[TARGETS[0]] < count[TARGETS[1]] ? TARGETS[0] : count[TARGETS[0]] > count[TARGETS[1]] ? TARGETS[1] : TARGETS[crypto.randomInt(2)];
          for (const d of g) {
            if (!db.prepare("SELECT 1 FROM assignee_history WHERE debtor_id = ?").get(d.id)) upsert.run(d.id, FROM, d.cd && d.cd < today ? d.cd : "2024-01-01");
            db.prepare("UPDATE debtors SET prev_assignee = ?, assignee = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(FROM, to, d.id);
            upsert.run(d.id, to, today);
            log.run(d.id, d.name, "시스템", "assignee", "담당자", FROM, to);
            count[to]++;
          }
        }
        const row = db.prepare("SELECT value FROM kv_store WHERE key = 'app_config'").get();
        if (row) {
          const cfg = JSON.parse(row.value);
          if (Array.isArray(cfg.assignees)) {
            let ch = false;
            for (const t of TARGETS) if (!cfg.assignees.includes(t)) { cfg.assignees.push(t); ch = true; }
            if (ch) putKv(db, "app_config", cfg);
          }
        }
      })();
      return `덕진 ${rows.length}건(${list.length}명 묶음) → 현진 ${count.현진}건 / 혜원 ${count.혜원}건 무작위 배분`;
    },
  },
];

(async () => {
  const db = new Database(DB_PATH);
  let applied = [];
  try { applied = JSON.parse(db.prepare("SELECT value FROM kv_store WHERE key = ?").get(KEY)?.value || "[]"); } catch {}
  const pending = MIGRATIONS.filter(m => !applied.includes(m.id));
  if (!pending.length) { console.log("[MIGRATE] 실행할 작업 없음"); return; }

  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const bak = `${DB_PATH}.bak-migrate-${stamp}`;
  await db.backup(bak);
  console.log(`[MIGRATE] DB 백업: ${bak}`);
  for (const m of pending) {
    try {
      console.log(`[MIGRATE] ${m.id}: ${m.run(db)}`);
      applied.push(m.id);
      putKv(db, KEY, applied);
    } catch (e) {
      console.log(`[MIGRATE] ${m.id} 실패(다음 실행 때 다시 시도): ${e.message}`);
    }
  }
})().catch(e => console.log("[MIGRATE] 오류:", e.message));
