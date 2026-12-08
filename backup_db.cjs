// BAROGO DEBTFLOW — DB 자동 백업
// 실행: node backup_db.cjs
// 매일 1회 실행되도록 서버 PC의 Windows 작업 스케줄러에 등록해서 사용한다.
// 저장 위치는 기본적으로 저장소 바로 바깥(부모 폴더) — 서버 PC에서는 이 저장소 자체가
// OneDrive 동기화 폴더 안에 있으므로 부모 폴더도 자동으로 OneDrive에 백업된다.
// 다른 위치를 쓰고 싶으면 backend/.env에 BACKUP_DIR=경로 를 추가하면 된다.

require("dotenv").config({ path: require("path").join(__dirname, "backend", ".env") });
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

const DB_PATH = path.join(__dirname, "db", "debtflow.db");
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(__dirname, "..", "DebtFlow_backups");
const RETENTION_DAYS = 30;
// 히스토리 첨부 캡처(서버 계정의 ~/.debtflow/hist_images) — 한 번 저장되면 바뀌지 않는 파일이라
// 백업 폴더에 없는 것만 복사한다(증분). 원본에서 지워져도 백업본은 지우지 않는다.
const HIST_IMG_SRC = path.join(require("os").homedir(), ".debtflow", "hist_images");

if (!fs.existsSync(DB_PATH)) { console.error("DB 파일 없음: " + DB_PATH); process.exit(1); }
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

try {
  if (fs.existsSync(HIST_IMG_SRC)) {
    const imgDest = path.join(BACKUP_DIR, "hist_images");
    fs.mkdirSync(imgDest, { recursive: true });
    let copied = 0;
    for (const f of fs.readdirSync(HIST_IMG_SRC)) {
      const to = path.join(imgDest, f);
      if (!fs.existsSync(to)) { fs.copyFileSync(path.join(HIST_IMG_SRC, f), to); copied++; }
    }
    console.log(`첨부 이미지 백업: 신규 ${copied}건 (${imgDest})`);
  }
} catch (e) { console.error("첨부 이미지 백업 실패: " + e.message); } // DB 백업은 계속 진행

const now = new Date();
const stamp = now.getFullYear()
  + String(now.getMonth() + 1).padStart(2, "0")
  + String(now.getDate()).padStart(2, "0") + "_"
  + String(now.getHours()).padStart(2, "0")
  + String(now.getMinutes()).padStart(2, "0")
  + String(now.getSeconds()).padStart(2, "0");
const destPath = path.join(BACKUP_DIR, `debtflow_${stamp}.db`);

// fs.copyFile 대신 sqlite의 온라인 백업 API를 사용 — 서버가 db에 쓰기 중이어도
// 손상 없이 그 시점의 정합성 있는 스냅샷을 만들어낸다.
const db = new Database(DB_PATH, { readonly: true });
db.backup(destPath)
  .then(() => {
    db.close();
    console.log(`백업 완료: ${destPath}`);

    const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const removed = [];
    fs.readdirSync(BACKUP_DIR).forEach(f => {
      if (!/^debtflow_\d{8}_\d{6}\.db$/.test(f)) return;
      const fp = path.join(BACKUP_DIR, f);
      if (fs.statSync(fp).mtimeMs < cutoff) {
        fs.unlinkSync(fp);
        removed.push(f);
      }
    });
    if (removed.length) console.log(`${RETENTION_DAYS}일 초과 백업 ${removed.length}건 삭제: ` + removed.join(", "));
  })
  .catch(err => {
    db.close();
    console.error("백업 실패: " + err.message);
    process.exit(1);
  });
