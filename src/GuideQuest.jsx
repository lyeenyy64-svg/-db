import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import GuideBreak from "./GuideBreak.jsx";
import GuideLegalTip from "./GuideLegalTip.jsx";
import { GuideMinimi, GuideFireworks, TIERS, tierIndexOf, nextTierInfo } from "./GuideMinimi.jsx";
import { GUIDE_PLANS, GUIDE_RULES, prevWorkday, nextWorkday, applyScheduleHolidays } from "./guideRules2027.js";
import GuideSurprise from "./GuideSurprise.jsx";
import GuideFortune from "./GuideFortune.jsx";
import GuideProgress from "./GuideProgress.jsx";
import GuideCheer from "./GuideCheer.jsx";

// ─── 업무 길라잡이 (데일리 미션) ───────────────────────────────────────────────
// 담당자가 출근해서 뭘 할지 모를 때, 오늘 해야 할 일을 단계(미션)별로 순서대로 보여준다.
// 완료 판정: 서버의 접속기록(오늘 내가 입력한 데이터)을 보고 자동으로 체크 → 점수 지급 → 다음 단계.
// 점수는 서버(guide_scores)에 (사용자·날짜·미션·항목) 단위로 한 번만 쌓이고, 어드민 통계에서 일/월/연 합계를 본다.

const pad2 = n => String(n).padStart(2, "0");
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };

// 기본 미션 순서. 사람마다 다르게 하려면 USER_ORDER에 이름으로 추가한다.
const DEFAULT_ORDER = ["installment", "civil", "schedule", "forced", "credit", "todo"];
const USER_ORDER = {
  // 배현진: 채권추심보다 일반 법무 담당 — To Do 정리 → 계약서 검토 메일 → 신용분석 → 슬랙 요청 → 월간일정 → (휴식) → 전자소송 사건 현황
  "배현진": ["todoEdit", "emailReview", "credit", "slackReq", "schedule", "eLitigation"],
  "김준원": ["installment", "credit", "forced", "todo", "schedule", "contact"],
  // 실제 사용 내역(최근 60일 입력 건수) 기준: 사건 메모/기일·법적절차 수정 > 입금 처리 > 신용분석 > To Do > 회생/파산 > 강제집행
  "조혜원": ["civil", "pending", "credit", "todo", "rehab", "forced"],
  "김덕진": ["installment", "credit", "forced", "todo", "schedule", "contact"],
};

// 단계 사이사이에 끼워 넣는 카드. 키 = "끝낸 단계 수", 값 = "break"(쉬는 시간) | "tip"(법률상식)
// 지정하지 않은 사람은 첫 단계 후 휴식만 나온다.
const DEFAULT_INTERLUDES = { 1: "break" };
const USER_INTERLUDES = {
  "김덕진": { 1: "break", 3: "tip", 5: "break" },
  "김준원": { 1: "break", 3: "tip", 5: "break" },
  "조혜원": { 1: "break", 3: "tip", 5: "break" },
  "배현진": { 1: "break", 3: "tip", 5: "break" },
};

// 모든 미션을 끝낸 뒤 하단에 띄우는 사람별 안내 (배현진은 이메일 확인이 정식 단계로 들어가 불필요)
const USER_FINALE_NOTE = {};

const ITEM_POINTS = 10;   // 항목(채무자/사건) 하나를 처리할 때
const STEP_POINTS = 20;   // 한 단계(미션) 전체를 끝낼 때
const WIP_POINTS = 5;     // 진행 중으로 표시하고 넘어갈 때
const NONE_POINTS = 5;    // 대상자가 없음을 확인했을 때
const CHECK_POINTS = 5;   // 확인만 하는 항목(주요일정)

// 담당자 표기가 "준원"/"김준원"처럼 다를 수 있어 포함 관계로 비교한다 (2글자 이상일 때만)
const makeIsMine = (name) => (assignee) => {
  const a = String(assignee || "").trim(), n = String(name || "").trim();
  if (!a || !n) return false;
  return a === n || (a.length >= 2 && n.includes(a)) || (n.length >= 2 && a.includes(n));
};

// 이름/이름 뒷 두 글자(예: 배현진/현진)가 문장에 들어 있으면 그 사람과 관련된 일정으로 본다
const mentionsUser = (name, ...texts) => {
  const n = String(name || "").trim(); if (n.length < 2) return false;
  const keys = [n, n.length >= 3 ? n.slice(-2) : null].filter(Boolean);
  const t = texts.map(x => String(x || "")).join(" ");
  return keys.some(k => t.includes(k));
};

const hitPath = (rows, pred) => rows.some(r => pred(String(r.path || ""), r));

// 그 채무자에 대해 오늘 히스토리 작성/수정/변경(또는 채무자 정보 수정)이 있었는지
const debtorTouched = (it, rows) => it.debtorId != null && rows.some(r => {
  if (r.refDebtorId != null && String(r.refDebtorId) === String(it.debtorId)) return true;
  const m = String(r.path || "").match(/^\/api\/kv\/hist_m_(.+)$/) || String(r.path || "").match(/^\/api\/debtors\/([^/]+)/);
  return !!m && String(m[1]) === String(it.debtorId);
});

// 에이징 대상 고르기: 아직 안 나온 사람을 오래된 순으로, 다 나왔으면 가장 오래전에 나온 사람부터 (같은 사람이 매일 나오지 않게 순환)
const pickAging = (cands, n, seen, todayIds) => {
  const last = id => (todayIds && todayIds.has(id) ? "9999" : (seen && seen[id]) || "");
  return [...cands].sort((a, b) => { const la = last(String(a.id)), lb = last(String(b.id)); if (la !== lb) return la < lb ? -1 : 1; return (b.agingDays ?? 0) - (a.agingDays ?? 0); }).slice(0, n);
};

// 직전 영업일(주말·공휴일 제외, YYYY-MM-DD) — 공휴일은 guide_rules.json
const prevBizDay = prevWorkday;

// 미션 정의 ────────────────────────────────────────────────────────────────
// mode "item": 항목마다 완료 판정(detect) / mode "step": 해당 저장 경로에 오늘 입력이 있으면 단계 전체 완료
// mode "check": 항목을 눈으로 확인하고 [확인] 버튼으로 완료
function buildMissions(ctx) {
  const { data, today, isMine, getCaseEventDate, nav, awarded, userName } = ctx; // ctx.contactRows/contactTable: 내 담당 CONTACT 현황
  const debtors = data.debtors || [];
  const byStrId = new Map(debtors.map(d => [String(d.id), d]));
  const debtorById = { get: id => (id == null ? undefined : byStrId.get(String(id))) }; // id가 숫자/문자로 달라도 찾는다
  const dayDiff = ev => Math.round((new Date(ev) - new Date(today)) / 86400000);

  // CONTACT 현황: 내 담당 중 컨택한 지 가장 오래된 채무자 10명
  // 패널을 연 시점의 목록을 고정(snapshot)한다 — 히스토리를 쓰면 그 채무자는 "최근 컨택"이 돼 목록에서 빠지므로, 고정하지 않으면 완료 판정이 사라진다.
  const contactItems = () => {
    if (ctx.contactSnapRef?.current) return ctx.contactSnapRef.current;
    const list = (ctx.contactRows || [])
      .flatMap(a => Object.values(ctx.contactTable?.[a] || {}).flatMap(c => c.items || []))
      .sort((x, y) => (y.contactDays ?? Infinity) - (x.contactDays ?? Infinity))
      .slice(0, 10)
      .map(d => ({
        id: String(d.id), debtorId: d.id, title: d.name || "-",
        sub: `${d.category || ""} · ${d.contactDays != null ? `마지막 컨택 ${d.contactDays}일 전` : "히스토리 기록 없음"}`,
        go: () => nav.debtor(d),
      }));
    if (list.length && ctx.contactSnapRef) ctx.contactSnapRef.current = list;
    return list;
  };

  // 연체 에이징: 최근 입금(없으면 대여)일로부터 가장 오래 지난 내 담당 n명 (연 시점에 고정)
  const agingMission = (n) => ({
    label: `연체 에이징 분석 (오래된 ${n}명)`, mode: "item",
    hint: `연체가 가장 오래된 채무자 ${n}명을 정밀 파악하고 조치·목표를 히스토리에 기록하세요`,
    items: () => {
      if (ctx.agingSnapRef?.current) return ctx.agingSnapRef.current;
      if (ctx.agingSeen == null) return []; // 순환 기록을 불러오기 전에는 목록을 고정하지 않는다
      const list = pickAging((ctx.agingBuckets || []).flatMap(b => b.items).filter(d => isMine(d.assignee)), n, ctx.agingSeen)
        .map(d => ({ id: String(d.id), debtorId: d.id, title: d.name || "-", sub: `${d.category || ""} · 최근 입금/대여 후 ${d.agingDays}일 경과`, go: () => nav.debtor(d) }));
      if (list.length && ctx.agingSnapRef) ctx.agingSnapRef.current = list;
      return list;
    },
    detect: (it, rows) => debtorTouched(it, rows),
  });

  // 분할상환 입금이 이틀 이상 밀린 내 담당 건 (최근 30일 내 예정분, 완납·이월 제외) — 확인을 돕는 표시일 뿐 점수와 무관
  const lateDays = s => Math.round((new Date(today) - new Date(s.dueDate)) / 86400000);
  const lateInst = () => (data.installmentSchedules || []).filter(s => s.dueDate && isMine(s.assignee) && !["완납", "이월"].includes(s.status) && lateDays(s) >= 2 && lateDays(s) <= 30)
    .sort((a, b) => lateDays(b) - lateDays(a));

  const M = {
    installment: {
      label: "오늘 분할상환 대상자", mode: "item", points: ITEM_POINTS, confirmEmpty: true,
      hint: "연락 후 채무자 히스토리에 글을 남기세요 (대상자 모두)",
      items: () => (data.installmentSchedules || [])
        .filter(s => s.dueDate === today && isMine(s.assignee) && (s.status !== "이월" || awarded.has(`installment|${s.id}`)))
        .map(s => ({
          id: String(s.id), title: s.debtorName || "-", sub: `${s.brand || ""} · 예정 ${Number(s.scheduledAmount || 0).toLocaleString()}원 · ${s.status || "미납"}`,
          debtorId: s.debtorId,
          go: () => {
            // id로 못 찾으면 이름+브랜드로 한 번 더 찾고, 그래도 없으면 조용히 넘어가지 말고 알린다
            const d = debtorById.get(s.debtorId) || debtors.find(x => x.name === s.debtorName && x.brand === s.brand);
            if (d) nav.debtor(d); else alert(`'${s.debtorName || "-"}' 채무자 정보를 찾을 수 없습니다. 데이터 새로고침 후 다시 시도해 주세요.`);
          },
        })),
      detect: (it, rows) => it.debtorId != null && hitPath(rows, p => p === `/api/kv/hist_m_${it.debtorId}`),
    },
    civil: {
      label: "민/형사 이벤트 확인", mode: "item", points: ITEM_POINTS,
      hint: "7일 이내 기일이 있는 사건의 진행내용을 입력하세요",
      items: () => {
        const groups = [
          { tab: "minsa", list: data.minsaCases, kind: "민사소송" },
          { tab: "legal", list: [...(data.legalCases || []), ...(data.assetDisclosures || [])], kind: "법적절차" },
          { tab: "rehabBankruptcy", list: data.rehabilitations, kind: "회생/파산" },
        ];
        return groups.flatMap(g => (g.list || []).map(c => ({ c, g }))).filter(({ c }) => {
          const ev = getCaseEventDate(c.id);
          if (!ev) return false;
          const diff = dayDiff(ev);
          return diff >= 0 && diff <= 7 && isMine(debtorById.get(c.debtorId)?.assignee);
        }).map(({ c, g }) => ({
          id: String(c.id), title: c.defendant || c.debtorName || "-",
          sub: `${g.kind} · 기일 ${getCaseEventDate(c.id)} · ${c.court || "-"} ${c.caseNumber || ""}`,
          go: () => nav.caseOf(g.tab, c.id),
        })).sort((a, b) => a.sub.localeCompare(b.sub));
      },
      detect: (it, rows) => hitPath(rows, p => p.includes(`case_notes_${it.id}`) || p.includes(`case_event_${it.id}`)),
    },
    schedule: {
      label: "월간 주요일정 확인", mode: "check", points: CHECK_POINTS, confirmEmpty: true,
      hint: "오늘 나와 관련된 일정을 확인하고 [확인]을 누르세요",
      items: () => {
        const out = [];
        for (const s of (data.monthlySchedule || [])) {
          if (today >= s.date && today <= (s.endDate || s.date) && mentionsUser(userName, s.text, s.detail)) {
            out.push({ id: `S${s.id}`, title: s.text || "-", sub: `월간 주요일정${s.detail ? " · " + s.detail : ""}`, go: () => nav.schedule() });
          }
        }
        for (const [kind, list] of [["민사소송", data.minsaCases], ["법적절차", data.legalCases], ["재산명시", data.assetDisclosures], ["회생/파산", data.rehabilitations]]) {
          for (const c of (list || [])) {
            if (getCaseEventDate(c.id) === today && isMine(debtorById.get(c.debtorId)?.assignee)) out.push({ id: `C${c.id}`, title: c.defendant || c.debtorName || "-", sub: `${kind} 기일 오늘`, go: () => nav.schedule() });
          }
        }
        return out;
      },
    },
    // ─ 일반 법무 담당(배현진)용 단계 ─
    // 주요현안 To Do List 등록/수정/삭제 중 하나라도 하면 완료 (모두 manual_todo_list 저장으로 기록됨)
    todoEdit: {
      label: "주요현안 · To Do List 등록/수정/삭제", mode: "step", points: STEP_POINTS,
      hint: "To Do List를 등록·수정·삭제하면 다음 단계로 넘어갑니다",
      items: () => [{ id: "todoEdit", title: "To Do List 정리하기", sub: "등록 · 수정 · 삭제 중 하나라도 하면 완료", go: () => nav.tab("issues") }],
      stepDetect: rows => hitPath(rows, p => p.startsWith("/api/kv/manual_todo_list")),
    },
    emailReview: {
      label: "이메일 확인 · 계약서 검토요청 처리", mode: "check", points: CHECK_POINTS,
      hint: "이메일을 확인해 계약서 검토요청 사항을 처리한 뒤 [확인]을 누르세요",
      items: () => [{ id: "emailReview", title: "이메일 확인 · 계약서 검토요청 처리", sub: "검토할 계약서가 없으면 바로 [확인]" }],
    },
    slackReq: {
      label: "슬랙 요청사항 처리", mode: "check", points: CHECK_POINTS,
      hint: "슬랙으로 들어온 요청사항을 처리한 뒤 [확인]을 누르세요",
      items: () => [{ id: "slackReq", title: "슬랙 요청사항 처리", sub: "처리할 요청이 없으면 바로 [확인]" }],
    },
    eLitigation: {
      label: "전자소송 사건 진행현황 파악", mode: "check", points: CHECK_POINTS,
      hint: "바로고 / 모아라인 / 딜버 전자소송 사이트에서 사건 진행현황을 확인한 뒤 [확인]을 누르세요",
      items: () => [{ id: "eLitigation", title: "전자소송 사건 진행현황 파악", sub: "바로고 · 모아라인 · 딜버", go: () => window.open("https://ecfs.scourt.go.kr", "_blank", "noopener") }],
    },
    credit: {
      label: "신용분석 대상자", mode: "item", points: ITEM_POINTS, confirmEmpty: true,
      emptyLabel: userName === "배현진" ? "확인" : undefined, // 대상자가 없을 때 누르는 버튼 이름
      hint: "담당 대상자의 신용조회 결과를 입력하세요",
      items: () => (data.creditAnalyses || [])
        .filter(f => !f.deleted && isMine(f.assignee) && (!f.completed || awarded.has(`credit|${f.id}`)))
        .map(f => ({
          id: String(f.id), title: f.target || "-", badge: f.assignee ? `담당 ${f.assignee}` : "",
          sub: `${f.requestDate ? "요청 " + f.requestDate : ""}${f.checkResult ? " · 결과 " + f.checkResult + "점" : " · 결과 미입력"}`,
          hasValue: String(f.checkResult || "").trim() !== "",
          go: () => nav.tab("issues"),
        })),
      detect: (it, rows) => it.hasValue && hitPath(rows, p => p.startsWith("/api/kv/manual_credit_analyses")),
    },
    forced: {
      label: "주요현안 · 강제집행 대상자", mode: "item", points: ITEM_POINTS, confirmEmpty: true, allowHold: true,
      hint: "처리일을 입력하면 완료, 사정이 있으면 [보류] (보류는 점수 없음)",
      items: () => (data.forcedExecutions || [])
        .filter(f => !f.deleted && isMine(f.assignee) && (!f.completed || awarded.has(`forced|${f.id}`)))
        .map(f => ({
          id: String(f.id), title: f.debtorName || "-", badge: f.assignee ? `담당 ${f.assignee}` : "",
          sub: `${f.executionContent || ""}${f.resolvedDate ? " · 처리일 " + f.resolvedDate : " · 처리일 미입력"}`,
          hasValue: String(f.resolvedDate || "").trim() !== "",
          go: () => nav.tab("issues"),
        })),
      detect: (it, rows) => it.hasValue && hitPath(rows, p => p.startsWith("/api/kv/manual_forced_executions")),
    },
    todo: {
      label: "주요현안 · To Do List", mode: "item", points: ITEM_POINTS, confirmEmpty: true, allowProgress: true,
      hint: "항목별로 결과를 수정하거나, 아직 진행 중이면 [진행중]을 누르세요",
      items: () => (data.todoList || [])
        .filter(t => !t.deleted && isMine(t.assignee) && (t.status !== "완료" || awarded.has(`todo|${t.id}`) || awarded.has(`todo|${t.id}~wip`)))
        .map(t => ({
          id: String(t.id), title: t.task || "-", badge: t.assignee ? `담당 ${t.assignee}` : "",
          sub: `${t.priority || ""} · ${t.status || "진행중"}${t.result ? " · 결과 입력됨" : " · 결과 미입력"}`,
          hasValue: String(t.result || "").trim() !== "",
          go: () => nav.tab("issues"),
        })),
      detect: (it, rows) => it.hasValue && hitPath(rows, p => p.startsWith("/api/kv/manual_todo_list")),
    },
    contact: {
      label: "채무자 CONTACT 현황", mode: "step", points: STEP_POINTS,
      hint: "컨택한 지 오래된 채무자 중 한 명이라도 히스토리 작성·수정·변경하세요",
      items: () => contactItems(),
      // 목록에 뜬 채무자 중 누구든 오늘 히스토리 작성/수정/변경이 있으면 완료 (앞 단계에서 쓴 분할상환 대상자 기록으로 저절로 완료되지 않게 목록 속 채무자만 본다)
      stepDetect: rows => {
        const ids = new Set(contactItems().map(i => String(i.debtorId)));
        return hitPath(rows, (p, r) => {
          if (r.refDebtorId != null && ids.has(String(r.refDebtorId))) return true;
          const m = p.match(/^\/api\/kv\/hist_m_(.+)$/) || p.match(/^\/api\/debtors\/([^/]+)/);
          return !!m && ids.has(String(m[1]));
        });
      },
    },
    // ─ 2027 규칙 단계 (guideRules2027.js의 GUIDE_PLANS에서 점수를 정하고 fixed로 동작) ─
    slackMail: {
      label: "슬랙 · 이메일 업무처리", mode: "check",
      hint: "슬랙·이메일로 들어온 업무를 처리한 뒤 [확인]을 누르세요",
      items: () => [{ id: "slackMail", title: "슬랙 · 이메일 업무처리", sub: "미처리 업무를 처리 완료했으면 [확인]" }],
    },
    keyIssues: {
      label: "주요현안 체크 (신용분석 · 강제집행)", mode: "step", confirmEmpty: true,
      hint: "신용분석·강제집행 대상자 등 해당 페이지에서 어떤 조치든 하면 완료",
      items: () => [
        ...(data.creditAnalyses || []).filter(f => !f.deleted && !f.completed && isMine(f.assignee))
          .map(f => ({ id: `C${f.id}`, title: f.target || "-", badge: "신용분석", sub: f.checkResult ? `결과 ${f.checkResult}점` : "결과 미입력", go: () => nav.tab("issues") })),
        ...(data.forcedExecutions || []).filter(f => !f.deleted && !f.completed && isMine(f.assignee))
          .map(f => ({ id: `F${f.id}`, title: f.debtorName || "-", badge: "강제집행", sub: f.executionContent || "", go: () => nav.tab("issues") })),
      ],
      stepDetect: rows => hitPath(rows, p => p.startsWith("/api/kv/manual_credit_analyses") || p.startsWith("/api/kv/manual_forced_executions")),
    },
    todoCheck: {
      label: "To Do List 체크", mode: "step",
      hint: "To Do List를 등록·완료 처리·결과 수정하면 완료",
      items: () => [{ id: "todoCheck", title: "To Do List 확인하기", sub: "등록 · 완료 · 결과 변경 중 하나라도 하면 완료", go: () => nav.tab("issues") }],
      stepDetect: rows => hitPath(rows, p => p.startsWith("/api/kv/manual_todo_list")),
    },
    notion: {
      label: "노션 주요업무 처리", mode: "check",
      hint: "당일 노션 주요업무를 수정·변경한 뒤 [확인]을 누르세요",
      items: () => [{ id: "notion", title: "노션 주요업무 처리", sub: "수정·변경할 업무가 없으면 바로 [확인]" }],
    },
    aging: agingMission(3),
    aging1: agingMission(1),
    todoAdd: {
      label: "To Do List 등록", mode: "step",
      hint: "오늘 처리할 업무를 To Do List에 1개 이상 등록하세요",
      items: () => [{ id: "todoAdd", title: "To Do List 등록하기", sub: "업무 내용을 적어 1개 이상 등록하면 완료", go: () => nav.tab("issues") }],
      stepDetect: () => (data.todoList || []).some(t => !t.deleted && t.source !== "guide-extra" && t.createdAt === today && String(t.task || "").trim() && (isMine(t.createdBy) || isMine(t.assignee))),
    },
    legalTodo: {
      label: "일반 법무 검토 · 자문 대응", mode: "step",
      hint: "검토·자문 등 법무 업무를 1건 이상 수행하고 To Do List의 결과 내용을 입력·변경하세요",
      items: () => [{ id: "legalTodo", title: "법무 검토/자문 결과를 To Do List에 반영", sub: "오늘 결과 내용을 입력·변경한 항목이 1건 이상이면 완료", go: () => nav.tab("issues") }],
      stepDetect: () => (data.todoList || []).some(t => !t.deleted && t.source !== "guide-extra" && t.resultUpdatedAt === today && String(t.result || "").trim() && (isMine(t.resultUpdatedBy) || isMine(t.assignee))),
    },
    extraWork: {
      label: "기타 추가 잡업무 (선택)", mode: "check", extra: true,
      hint: "행정·품의 등 잡업무를 했다면 등록하세요. 하지 않았다면 [확인](점수 획득) 또는 [패스](점수 없음)",
      items: () => [{ id: "extraWork", title: "추가 잡업무 등록", sub: "등록하면 To Do 완료 칸에 자동 기재됩니다" }],
    },
    installment2: {
      label: "분할상환 대상자 (어제 · 오늘)", mode: "item", confirmEmpty: true,
      hint: "어제(직전 영업일)·오늘 분할 대상자에게 연락하고 채무자 히스토리에 기록하세요",
      notice: () => {
        const late = lateInst();
        if (!late.length) return "";
        return `⚠️ 이틀 이상 밀린 분할 ${late.length}건: ` + late.slice(0, 5).map(s => `${s.debtorName || "-"}(${lateDays(s)}일)`).join(", ") + (late.length > 5 ? ` 외 ${late.length - 5}건` : "");
      },
      items: () => {
        const prev = prevBizDay(today);
        const lateBy = new Map();
        for (const s of lateInst()) lateBy.set(String(s.debtorId), Math.max(lateBy.get(String(s.debtorId)) || 0, lateDays(s)));
        return (data.installmentSchedules || [])
          .filter(s => (s.dueDate === today || s.dueDate === prev) && isMine(s.assignee) && (s.status !== "이월" || awarded.has(`installment2|${s.id}`)))
          .map(s => ({
            id: String(s.id), title: s.debtorName || "-", debtorId: s.debtorId,
            badge: lateBy.has(String(s.debtorId)) ? `⚠ ${lateBy.get(String(s.debtorId))}일 밀림` : "",
            sub: `${s.dueDate === today ? "오늘" : "어제"} · ${s.brand || ""} · 예정 ${Number(s.scheduledAmount || 0).toLocaleString()}원 · ${s.status || "미납"}`,
            go: () => {
              const d = debtorById.get(s.debtorId) || debtors.find(x => x.name === s.debtorName && x.brand === s.brand);
              if (d) nav.debtor(d); else alert(`'${s.debtorName || "-"}' 채무자 정보를 찾을 수 없습니다. 데이터 새로고침 후 다시 시도해 주세요.`);
            },
          }));
      },
      detect: (it, rows) => it.debtorId != null && hitPath(rows, p => p === `/api/kv/hist_m_${it.debtorId}`),
    },
    contact2: {
      label: "채무자 CONTACT 현황 (오래된 2명)", mode: "item",
      hint: "컨택한 지 가장 오래된 2명에 대해 히스토리를 작성·수정하세요",
      items: () => contactItems().slice(0, 2),
      detect: (it, rows) => debtorTouched(it, rows),
    },
    pending: {
      label: "입금 미매칭 처리", mode: "step", points: STEP_POINTS, confirmEmpty: true,
      hint: "미매칭 관리의 입금 대기건을 채무자에 연결하거나 정리하세요 (한 건이라도 처리하면 완료)",
      items: () => (ctx.pendingItems || []).map(r => ({
        id: String(r.id), title: r.excel_debtor_name || r.payer_name || "-",
        sub: `${r.payment_date || ""} · ${Number(r.total_amount || 0).toLocaleString()}원`,
        go: () => nav.pending(),
      })),
      stepDetect: rows => hitPath(rows, p => p.startsWith("/api/pending-payments/")),
    },
    rehab: {
      label: "회생/파산 현황", mode: "step", points: STEP_POINTS,
      hint: "담당 회생/파산 건의 진행내용을 입력하세요",
      items: () => (data.rehabilitations || []).filter(c => !c.dismissed && isMine(debtorById.get(c.debtorId)?.assignee)).slice(0, 15)
        .map(c => ({ id: String(c.id), title: c.debtorName || "-", sub: `${c.type || ""} ${c.court || ""} ${c.caseNumber || ""}`, go: () => nav.caseOf("rehabBankruptcy", c.id) })),
      stepDetect: rows => hitPath(rows, p => p.startsWith("/api/kv/manual_rehabilitations") || p.startsWith("/api/kv/rehab") || /case_notes_/.test(p)),
    },
  };
  // 조혜원 2027 플랜: 오전/오후 입금내역 확인 · 미매칭처리 (없으면 [없음]으로 완료), 민·형사 이벤트 확인 (이벤트 없으면 [없음])
  M.pendingAm = { ...M.pending, label: "오전 입금내역 확인 · 미매칭처리", hint: "오전 입금내역을 확인해 미매칭건을 처리하세요 (미매칭이 없으면 [없음])" };
  M.pendingPm = { ...M.pending, label: "오후 입금내역 확인 · 미매칭처리", hint: "오후 입금내역을 확인해 미매칭건을 처리하세요 (미매칭이 없으면 [없음])" };
  M.civilEvent = { ...M.civil, confirmEmpty: true, label: "민·형사 이벤트 확인", hint: "이벤트(7일 이내 기일)가 있으면 사건 진행내용을 히스토리에 추가하세요 (없으면 [없음])" };
  return M;
}

// 폭죽: 3곳에서 터지는 점 파티클 (CSS 애니메이션 한 번)
const FW_COLORS = ["#ff5f00", "#f59e0b", "#10b981", "#3b82f6", "#ec4899", "#8b5cf6"];
const FIREWORKS = [[22, 38], [50, 22], [78, 40]].flatMap(([x, y], c) => Array.from({ length: 16 }, (_, k) => {
  const ang = (k / 16) * Math.PI * 2, r = 38 + (k % 3) * 14;
  return { i: c * 16 + k, x, y, dx: Math.round(Math.cos(ang) * r), dy: Math.round(Math.sin(ang) * r), color: FW_COLORS[(k + c) % FW_COLORS.length], delay: c * 0.35 };
}));
const FIREWORK_CSS = `@keyframes gqFw{0%{transform:translate(0,0) scale(1);opacity:1}80%{opacity:1}100%{transform:translate(var(--dx),var(--dy)) scale(.4);opacity:0}}
.gq-fw{position:absolute;width:6px;height:6px;border-radius:50%;pointer-events:none;opacity:0;animation:gqFw 1.2s ease-out both}`;

const btn = { padding: "4px 10px", borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: "pointer", border: "1px solid var(--brd)", background: "var(--card)", color: "var(--ts)" };

export default function GuideQuest({ data, currentUser, getCaseEventDate, nav, onClose, contactStats, agingStats }) {
  const [rows, setRows] = useState([]);          // 오늘 내가 입력한 기록
  const [awards, setAwards] = useState([]);      // 이미 지급된 점수 [{mission,itemId,points}]
  const [loadedBase, setLoaded] = useState(false);
  const [agingSeen, setAgingSeen] = useState(null); // 이전에 에이징 대상으로 나온 채무자 {id: 마지막 날짜} — 불러오기 전엔 목록을 만들지 않는다
  const loaded = loadedBase && agingSeen !== null;
  const [failed, setFailed] = useState(false);
  const [today] = useState(localToday);
  const posting = useRef(new Set());
  const boxRef = useRef(null);
  const contactSnapRef = useRef(null); // CONTACT 단계 목록 고정용
  const agingSnapRef = useRef(null);   // 연체 에이징 단계 목록 고정용
  const [pendingItems, setPendingItems] = useState(null); // 입금 미매칭 대기건 (null = 아직 못 불러옴), 열 때 한 번만 읽어 고정
  const [summary, setSummary] = useState(null); // {before: 오늘 제외 올해 누적, missedPrev: 전 영업일 미진행}
  const [fire, setFire] = useState(false);       // 오늘 미션을 막 끝냈을 때 전체화면 폭죽
  const wasNotClear = useRef(false);
  const [extraText, setExtraText] = useState("");
  const [pos, setPos] = useState(null); // null이면 기본(우하단), 드래그하면 {x,y}

  const startDrag = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target.closest("button")) return;
    const el = boxRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    const move = (ev) => {
      setPos({ x: ev.clientX - dx, y: ev.clientY - dy });
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    e.preventDefault();
  };

  const isMine = useMemo(() => makeIsMine(currentUser?.name), [currentUser?.name]);
  const plan = GUIDE_PLANS[currentUser?.name]; // 2027 규칙 대상자는 고정 단계·점수
  const order = plan ? plan.map(p => p[0]) : (USER_ORDER[currentUser?.name] || DEFAULT_ORDER);
  const awardedSet = useMemo(() => new Set(awards.map(a => `${a.mission}|${a.itemId}`)), [awards]);
  const pointsOf = useMemo(() => new Map(awards.map(a => [`${a.mission}|${a.itemId}`, a.points || 0])), [awards]);
  useMemo(() => applyScheduleHolidays(data.monthlySchedule), [data.monthlySchedule]); // 공휴일은 월간 주요일정 기준
  const missions = useMemo(
    () => {
      const ms = buildMissions({
        data, today, isMine, getCaseEventDate, nav, awarded: awardedSet, userName: currentUser?.name,
        contactRows: (contactStats?.rows || []).filter(a => a !== "미배정" && isMine(a)), contactTable: contactStats?.table, contactSnapRef,
        agingBuckets: agingStats?.buckets, agingSnapRef, agingSeen,
        pendingItems,
      });
      if (plan) for (const [k, pts] of plan) if (ms[k]) ms[k] = { ...ms[k], points: pts, fixed: true };
      return ms;
    },
    [data, today, isMine, getCaseEventDate, nav, awardedSet, currentUser?.name, contactStats, agingStats, agingSeen, pendingItems, plan]
  );

  // 퇴근 전 "내일 미리보기" — 다음 영업일 분할상환 대상, 에이징 다음 후보(오늘 대상 제외)
  const preview = useMemo(() => {
    if (!plan) return null;
    const date = nextWorkday(today);
    const inst = plan.some(p => p[0] === "installment2")
      ? (data.installmentSchedules || []).filter(s => s.dueDate === date && isMine(s.assignee) && s.status !== "이월").map(s => s.debtorName || "-") : [];
    const agingN = (plan.find(p => p[0] === "aging" || p[0] === "aging1") || [])[0] === "aging" ? 3 : plan.some(p => p[0] === "aging1") ? 1 : 0;
    const todayIds = new Set((agingSnapRef.current || []).map(x => String(x.id)));
    const aging = agingN ? pickAging((agingStats?.buckets || []).flatMap(b => b.items).filter(d => isMine(d.assignee)), agingN, agingSeen, todayIds).map(d => d.name || "-") : [];
    return inst.length || aging.length ? { date, inst, aging } : null;
  }, [plan, today, data, isMine, agingStats, agingSeen, missions]);

  const award = useCallback(async (mission, itemId, points) => {
    const k = `${mission}|${itemId}`;
    if (posting.current.has(k)) return false;
    posting.current.add(k);
    try {
      await fetch("/api/guide/award", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mission, itemId, points }) });
      return true;
    } catch { posting.current.delete(k); return false; }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [a, w] = await Promise.all([
        fetch("/api/guide/activity").then(r => r.ok ? r.json() : Promise.reject()),
        fetch("/api/guide/awards").then(r => r.ok ? r.json() : Promise.reject()),
      ]);
      setRows(a.rows || []); setAwards(w.rows || []); setFailed(false);
    } catch { setFailed(true); }
    setLoaded(true);
  }, []);

  // 입금 미매칭 대기건은 연 시점에 한 번만 읽는다 — 처리하면 목록에서 사라지므로 계속 읽으면 완료 판정이 흔들린다
  useEffect(() => {
    let alive = true;
    fetch("/api/pending-payments").then(r => r.ok ? r.json() : Promise.reject())
      .then(rows => { if (alive) setPendingItems(Array.isArray(rows) ? rows.slice(0, 10) : []); })
      .catch(() => { if (alive) setPendingItems([]); });
    return () => { alive = false; };
  }, []);

  // 에이징 순환 기록 불러오기 (실패하면 빈 기록으로 진행)
  useEffect(() => {
    let alive = true;
    fetch("/api/guide/aging-seen").then(r => r.ok ? r.json() : Promise.reject())
      .then(j => { if (alive) setAgingSeen(j.seen || {}); }).catch(() => { if (alive) setAgingSeen({}); });
    return () => { alive = false; };
  }, []);

  // 올해 누적 점수(오늘 제외)와 전 영업일 진행 여부 — 한 번만 읽고, 오늘 점수는 실시간으로 더한다
  useEffect(() => {
    let alive = true;
    fetch("/api/guide/summary").then(r => r.ok ? r.json() : Promise.reject())
      .then(s => { if (alive) setSummary(s); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // 열려 있는 동안 5초마다 입력 기록을 다시 확인 — 채무자 화면에서 히스토리를 쓰고 오면 자동으로 체크된다
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  const grant = useCallback((mission, itemId, points) => award(mission, itemId, points).then(ok => ok && refresh()), [award, refresh]);

  // 단계별 상태 계산
  //  - 항목마다 done(처리됨) / held(보류: 점수 없이 통과)
  //  - 대상자가 없는 단계는 confirmEmpty면 [없음]을 눌러야 통과, 아니면 자동으로 건너뜀(skip)
  const steps = useMemo(() => order.filter(k => missions[k]).map(key => {
    const m = missions[key];
    const items = m.items();
    let done;
    const stepAwarded = !!m.fixed && (awardedSet.has(`${key}|step`) || awardedSet.has(`${key}|pass`)); // 2027 규칙: 단계 점수를 이미 받았으면 완료
    if (m.mode === "item") {
      items.forEach(it => {
        const k = `${key}|${it.id}`;
        it.held = !!m.allowHold && awardedSet.has(k) && (pointsOf.get(k) || 0) === 0;
        it.wip = !!m.allowProgress && awardedSet.has(`${k}~wip`) && !awardedSet.has(k);
        it.done = stepAwarded || it.held || it.wip || awardedSet.has(k) || !!m.detect(it, rows);
      });
    } else if (m.mode === "check") {
      items.forEach(it => { it.done = stepAwarded || awardedSet.has(`${key}|${it.id}`); });
    } else {
      const hit = awardedSet.has(`${key}|step`) || m.stepDetect(rows);
      items.forEach(it => { it.done = hit; });
    }
    const empty = items.length === 0;
    const noneConfirmed = awardedSet.has(`${key}|none`);
    // 목록이 비었어도 이미 이 단계를 끝냈다면(패널을 다시 열었더니 처리한 건이 사라진 경우) 완료로 본다
    if (empty) done = (!!m.confirmEmpty && noneConfirmed) || ((m.mode === "step" || m.fixed) && awardedSet.has(`${key}|step`));
    else done = items.every(i => i.done);
    return { key, m, items, done, empty, skip: empty && !m.confirmEmpty };
  }), [order, missions, awardedSet, pointsOf, rows]);

  // 새로 감지된 완료를 점수로 지급 (서버가 중복은 막는다)
  useEffect(() => {
    if (!loaded || failed) return;
    for (const s of steps) {
      if (s.m.fixed) { // 2027 규칙: 단계 점수 한 번, 건당 점수·단계 보너스 없음
        if (s.done && !s.empty && !awardedSet.has(`${s.key}|step`) && !awardedSet.has(`${s.key}|pass`)) grant(s.key, "step", s.m.points);
        continue;
      }
      if (s.m.mode === "item") {
        for (const it of s.items) if (it.done && !it.held && !it.wip && !awardedSet.has(`${s.key}|${it.id}`)) grant(s.key, it.id, s.m.points);
      } else if (s.m.mode === "step" && s.done && !awardedSet.has(`${s.key}|step`)) {
        grant(s.key, "step", s.m.points);
      }
      // 단계 보너스는 실제로 처리한 항목이 하나라도 있을 때만 (전부 보류거나 대상자 없음이면 없음)
      if (s.done && !s.empty && s.items.some(i => !i.held) && !awardedSet.has(`${s.key}|__clear__`)) grant(s.key, "__clear__", STEP_POINTS);
    }
  }, [steps, loaded, failed, awardedSet, grant]);

  // 오늘의 에이징 대상이 정해지면 서버에 기록 — 내일부터는 이 사람들 대신 다음 순서가 나온다
  const agingPosted = useRef("");
  useEffect(() => {
    const ids = (agingSnapRef.current || []).map(x => String(x.id));
    const key = ids.join(",");
    if (!ids.length || agingPosted.current === key) return;
    agingPosted.current = key;
    fetch("/api/guide/aging-seen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) }).catch(() => { agingPosted.current = ""; });
  }, [steps]);

  const total = awards.reduce((n, a) => n + (a.points || 0), 0);
  const active = steps.filter(s => !s.skip);
  const doneCount = active.filter(s => s.done).length;
  const current = active.find(s => !s.done);
  const allClear = loaded && active.length > 0 && !current;
  const yearTotal = (summary?.before || 0) + total;
  const planToday = awards.filter(a => a.mission !== "surprise").reduce((n, a) => n + (a.points || 0), 0); // 돌발 미션 보너스는 100점 달성에서 제외
  const tier = tierIndexOf(yearTotal);
  const nextTier = nextTierInfo(yearTotal);
  const etaText = (() => { const p = summary?.pace; if (!p || !nextTier || !p.date) return ""; if (p.date.slice(0, 4) !== today.slice(0, 4)) return " · 올해 안엔 어려워요"; return ` · 지금 속도면 ${Number(p.date.slice(5, 7))}/${Number(p.date.slice(8, 10))}`; })();
  // 직전 근무일 2일 연속 70점 미만이면 신분별 캐릭터가 오늘 70점을 넘길 때까지 잔소리한다
  const scold = !!summary?.lowStreak && total < GUIDE_RULES.lowScore;
  const scoldLine = GUIDE_RULES.scold[tier <= 1 ? "slave" : tier >= TIERS.length - 1 ? "king" : "noble"];
  const mood = allClear ? "cheer" : (scold || (summary?.missedPrev && total === 0)) ? "angry" : doneCount > 0 || total > 0 ? "happy" : "normal";
  const speech = allClear ? "오늘도 수고했어요!"
    : scold ? scoldLine
    : (summary?.missedPrev && total === 0) ? "어제 업무길라잡이를 안 하셨네요! 오늘은 꼭 해주세요"
    : total === 0 ? "업무길라잡이를 진행해 주세요"
    : "좋아요, 계속 진행해 볼까요?";
  // 오늘 미션을 이 화면에서 끝낸 순간에만 폭죽 (이미 끝낸 뒤 다시 열었을 땐 터뜨리지 않는다)
  const fireKey = `gqFireDone_${currentUser?.name || ""}_${today}`;
  useEffect(() => {
    if (!loaded || failed || active.length === 0) return;
    if (!allClear) { wasNotClear.current = true; return; }
    if (!wasNotClear.current) return;
    wasNotClear.current = false;
    try { if (localStorage.getItem(fireKey) === "1") return; localStorage.setItem(fireKey, "1"); } catch { /* 무시 */ }
    setFire(true);
  }, [loaded, failed, allClear, active.length, fireKey]);
  const finaleNote = USER_FINALE_NOTE[currentUser?.name];
  // 첫 단계를 끝낸 순간부터 휴식 카드를 보여준다 — [휴식 끝]을 누르면 오늘은 다시 안 뜬다 (브라우저별 기억)
  // 사람별로 지정한 시점(끝낸 단계 수)에 쉬는 시간/법률상식 카드를 끼워 넣는다 — 한 번 넘기면 오늘은 다시 안 뜬다
  const interludes = USER_INTERLUDES[currentUser?.name] || DEFAULT_INTERLUDES;
  const interludeKey = `gqInterludes_${currentUser?.name || ""}_${today}`;
  const [interludeDone, setInterludeDone] = useState(() => {
    try {
      const a = JSON.parse(localStorage.getItem(interludeKey) || "[]");
      if (localStorage.getItem(`gqBreakDone_${currentUser?.name || ""}_${today}`) === "1" && !a.includes(1)) a.push(1); // 예전 방식으로 이미 넘긴 첫 휴식
      return a;
    } catch { return []; }
  });
  const endInterlude = (n) => { setInterludeDone(prev => { const next = [...prev, n]; try { localStorage.setItem(interludeKey, JSON.stringify(next)); } catch { /* 무시 */ } return next; }); };
  const curIdx = current ? active.indexOf(current) : -1;
  const interludeKind = loaded && !failed && !allClear && curIdx > 0 && !interludeDone.includes(curIdx) ? interludes[curIdx] : null;
  const showBreak = interludeKind === "break";
  const showMidTip = interludeKind === "tip";
  // 열자마자 오늘의 법률상식을 먼저 보여준다 — [확인]을 누르면 오늘은 다시 안 뜬다 (브라우저별 기억)
  const tipKey = `gqTipDone_${currentUser?.name || ""}_${today}`;
  const [tipDone, setTipDone] = useState(() => { try { return localStorage.getItem(tipKey) === "1"; } catch { return false; } });
  const endTip = () => { setTipDone(true); try { localStorage.setItem(tipKey, "1"); } catch { /* 무시 */ } };
  const dataReady = (data.debtors || []).length > 0 && pendingItems !== null; // 데이터 로딩 전에 [없음]을 눌러 잘못 통과하는 것을 막는다
  // 오늘의 법률상식을 확인하기 전에는 화면 전체를 막고(다른 화면 이동·닫기 불가) 카드만 가운데에 띄운다
  const locked = !tipDone;

  return (
    <>
    {fire && <GuideFireworks onEnd={() => setFire(false)} />}
    {locked && <div style={{ position: "fixed", inset: 0, zIndex: 1199, background: "rgba(0,0,0,.55)" }} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} />}
    <div ref={boxRef} style={{ position: "fixed", ...(locked ? { left: "50%", top: "50%", transform: "translate(-50%, -50%)" } : pos ? { left: pos.x, top: pos.y } : { right: 20, bottom: 20 }), width: 360, maxHeight: "78vh", zIndex: 1200, background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 14, boxShadow: "0 12px 40px rgba(0,0,0,.22)", display: "flex", flexDirection: "column", overflow: "hidden", textAlign: "left" }}>
      <div onPointerDown={locked ? undefined : startDrag} title={locked ? undefined : "드래그해서 이동"} style={{ padding: "12px 14px", background: "var(--acc)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "space-between", cursor: locked ? "default" : "move", userSelect: "none", touchAction: "none" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <div style={{ width: 54, height: 54, borderRadius: 27, background: "rgba(255,255,255,.92)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <GuideMinimi tier={tier} mood={mood} size={50} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 800 }}>업무 길라잡이 · {TIERS[tier].name}</div>
            <div style={{ fontSize: 11, opacity: 0.95 }}>오늘 <b>{total.toLocaleString()}</b>점 · {summary?.year || today.slice(0, 4)}년 누적 <b>{yearTotal.toLocaleString()}</b>점</div>
            <div style={{ fontSize: 10, opacity: 0.85 }}>미션 {doneCount}/{active.length}{nextTier ? ` · ${nextTier.name}까지 ${nextTier.remain.toLocaleString()}점${etaText}` : " · 최고 신분!"}</div>
          </div>
        </div>
        {!locked && <button onClick={onClose} aria-label="닫기" style={{ background: "none", color: "#fff", fontSize: 18, lineHeight: 1, cursor: "pointer", border: "none" }}>×</button>}
      </div>
      <div style={{ height: 5, background: "var(--bg)" }}>
        <div style={{ height: "100%", width: `${active.length ? (doneCount / active.length) * 100 : 0}%`, background: "var(--ok)", transition: "width .4s" }} />
      </div>

      <div style={{ padding: 14, overflow: "auto", flex: 1 }}>
        {!locked && loaded && !failed && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", marginBottom: 10, borderRadius: 10, background: mood === "angry" ? "rgba(239,68,68,.1)" : "var(--hover)", fontSize: 12, fontWeight: 700, color: mood === "angry" ? "var(--err)" : "var(--tp)" }}>
            <GuideMinimi tier={tier} mood={mood} size={34} /><span>{speech}</span>
          </div>
        )}
        {!locked && loaded && !failed && <GuideProgress summary={summary} planToday={planToday} />}
        {!locked && loaded && !failed && plan && <GuideCheer />}
        {!locked && loaded && !failed && plan && preview && (allClear || new Date().getHours() >= 16) && (
          <div style={{ padding: "8px 10px", marginBottom: 10, borderRadius: 10, background: "rgba(99,102,241,.08)", fontSize: 12, lineHeight: 1.6, color: "var(--tp)" }}>
            <div style={{ fontWeight: 800 }}>🌙 내일 미리보기 ({preview.date.slice(5).replace("-", "/")})</div>
            {preview.inst.length > 0 && <div>분할상환 대상 {preview.inst.length}건: {preview.inst.slice(0, 4).join(", ")}{preview.inst.length > 4 ? ` 외 ${preview.inst.length - 4}건` : ""}</div>}
            {preview.aging.length > 0 && <div>에이징 다음 후보: {preview.aging.join(", ")}</div>}
          </div>
        )}
        {!locked && loaded && !failed && <GuideFortune userName={currentUser?.name} today={today} />}
        {!locked && loaded && !failed && <GuideSurprise onDone={refresh} />}
        {locked && <GuideLegalTip today={today} onDone={endTip} />}
        {locked && <div style={{ fontSize: 11, color: "var(--tm)", textAlign: "center" }}>법률상식을 확인해야 다른 화면으로 이동할 수 있습니다.</div>}
        {!locked && !loaded && <div style={{ fontSize: 12, color: "var(--tm)" }}>오늘 할 일을 불러오는 중…</div>}
        {loaded && failed && <div style={{ fontSize: 12, color: "var(--err)" }}>서버와 연결하지 못했습니다. 잠시 후 다시 시도합니다.</div>}
        {loaded && !failed && active.length === 0 && (
          <div style={{ fontSize: 13, color: "var(--ts)", lineHeight: 1.6 }}>오늘 배정된 미션이 없습니다.<br />담당자 이름과 채무자 담당자 표기가 같은지 확인해 주세요.</div>
        )}
        {allClear && (
          <div style={{ position: "relative", textAlign: "center", padding: "18px 0 14px", overflow: "hidden" }}>
            <style>{FIREWORK_CSS}</style>
            {FIREWORKS.map(p => <span key={p.i} className="gq-fw" style={{ left: p.x + "%", top: p.y + "%", background: p.color, "--dx": p.dx + "px", "--dy": p.dy + "px", animationDelay: p.delay + "s" }} />)}
            <div style={{ fontSize: 34 }}>🎆🎉🎆</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: "var(--tp)", marginTop: 6 }}>오늘 주요업무를 끝냈습니다!</div>
            <div style={{ fontSize: 12, color: "var(--ts)", marginTop: 4 }}>오늘 획득 점수 {total}점</div>
          </div>
        )}
        {showBreak && <GuideBreak onSkip={() => endInterlude(curIdx)} title={curIdx === 1 ? "첫 단계 완료! 잠깐 쉬어가세요" : `${curIdx}단계 완료! 잠깐 쉬어가세요`} />}
        {showMidTip && <GuideLegalTip today={today} offset={curIdx} title="잠깐, 법률상식 한 가지" doneLabel="확인 · 다음 단계로" onDone={() => endInterlude(curIdx)} />}
        {current && !showBreak && !showMidTip && (
          <div style={{ border: "2px solid var(--acc)", borderRadius: 12, padding: 12, marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--acc)" }}>STEP {active.indexOf(current) + 1} / {active.length}</div>
            <div style={{ fontSize: 15, fontWeight: 800, color: "var(--tp)", margin: "2px 0" }}>{current.m.label}</div>
            <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 8 }}>{current.m.hint} · {current.m.fixed ? `완료 시 ${current.m.points}점` : <>{current.m.mode === "step" ? `완료 시 ${current.m.points}점` : `건당 ${current.m.points}점`} + 단계 보너스 {STEP_POINTS}점</>}</div>
            {current.m.notice && current.m.notice() && <div style={{ fontSize: 11, fontWeight: 700, color: "#b45309", background: "rgba(245,158,11,.12)", borderRadius: 8, padding: "5px 8px", marginBottom: 8 }}>{current.m.notice()}</div>}
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {current.items.map(it => (
                <div key={it.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", borderRadius: 8, background: (it.held || it.wip) ? "rgba(148,163,184,.18)" : it.done ? "rgba(16,185,129,.1)" : "var(--bg2)" }}>
                  <div style={{ width: 18, height: 18, borderRadius: 9, flexShrink: 0, border: it.done ? "none" : "2px solid var(--brd)", background: it.held ? "var(--tm)" : it.done ? "var(--ok)" : "transparent", color: "#fff", fontSize: 11, display: "flex", alignItems: "center", justifyContent: "center" }}>{it.held ? "–" : it.done ? "✓" : ""}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: "var(--tp)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: it.done ? "line-through" : "none" }}>{it.title}{it.badge && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: "var(--acc)", background: "var(--hover)", borderRadius: 4, padding: "1px 5px", textDecoration: "none", display: "inline-block" }}>{it.badge}</span>}{it.held && <span style={{ marginLeft: 6, fontSize: 10, color: "var(--tm)" }}>보류</span>}{it.wip && <span style={{ marginLeft: 6, fontSize: 10, color: "var(--tm)" }}>진행중</span>}</div>
                    {it.sub && <div style={{ fontSize: 10, color: "var(--tm)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.sub}</div>}
                  </div>
                  {!it.done && current.m.mode === "check" && !current.m.extra && <button style={{ ...btn, background: "var(--acc)", color: "#fff", border: "none" }} onClick={() => grant(current.key, current.m.fixed ? "step" : it.id, current.m.points)}>확인</button>}
                  {!it.done && current.m.allowProgress && <button style={btn} onClick={() => grant(current.key, `${it.id}~wip`, WIP_POINTS)}>진행중</button>}
                  {!it.done && current.m.allowHold && <button style={btn} onClick={() => grant(current.key, it.id, 0)}>보류</button>}
                  {!it.done && it.go && <button style={btn} onClick={it.go}>이동</button>}
                </div>
              ))}
            </div>
            {current.empty && (
              <div style={{ textAlign: "center", padding: "10px 0 4px" }}>
                <div style={{ fontSize: 13, color: "var(--ts)", marginBottom: 10 }}>오늘 해당 대상자가 없습니다.</div>
                <button disabled={!dataReady} onClick={() => grant(current.key, "none", current.m.fixed ? current.m.points : NONE_POINTS)} style={{ ...btn, padding: "8px 28px", fontSize: 13, background: "var(--acc)", color: "#fff", border: "none", opacity: dataReady ? 1 : 0.5 }}>{current.m.emptyLabel || "없음"}</button>
                <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 6 }}>확인 후 [{current.m.emptyLabel || "없음"}]을 누르면 다음 단계로 넘어갑니다 (+{current.m.fixed ? current.m.points : NONE_POINTS}점)</div>
              </div>
            )}
            {current.m.extra && (
              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                <input value={extraText} onChange={e => setExtraText(e.target.value)} placeholder="+ 한 잡업무 내용 (예: 품의서 작성)" maxLength={200}
                  style={{ flex: 1, minWidth: 0, padding: "6px 8px", borderRadius: 6, border: "1px solid var(--brd)", background: "var(--bg2)", color: "var(--tp)", fontSize: 12 }} />
                <button disabled={!extraText.trim()} style={{ ...btn, background: "var(--acc)", color: "#fff", border: "none", opacity: extraText.trim() ? 1 : 0.5 }}
                  onClick={() => { nav.addDoneTodo(extraText.trim()); setExtraText(""); grant(current.key, "step", current.m.points); }}>등록</button>
                <button style={{ ...btn, background: "var(--acc)", color: "#fff", border: "none" }} onClick={() => grant(current.key, "step", current.m.points)}>확인</button>
                <button style={btn} onClick={() => grant(current.key, "pass", 0)}>패스</button>
              </div>
            )}
            {current.m.mode === "step" && <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 8 }}>이 단계는 해당 화면에서 데이터를 한 번 입력/수정하면 완료됩니다.</div>}
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {steps.map((s, i) => (
            <div key={s.key} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: s.skip ? "var(--tm)" : s.done ? "var(--ok)" : "var(--ts)", opacity: s.skip ? 0.6 : 1 }}>
              <span style={{ width: 16, textAlign: "center", fontWeight: 700 }}>{s.skip ? "–" : s.done ? "✓" : current === s ? "▶" : i + 1}</span>
              <span style={{ flex: 1, fontWeight: current === s ? 700 : 500 }}>{s.m.label}</span>
              <span style={{ fontSize: 10, color: "var(--tm)" }}>{s.empty ? (s.done ? "없음 확인" : "해당 없음") : `${s.items.filter(x => x.done).length}/${s.items.length}`}</span>
            </div>
          ))}
        </div>
      </div>
      {allClear && finaleNote && (
        <div style={{ padding: "10px 14px", borderTop: "1px solid var(--brd)", background: "var(--hover)", fontSize: 12, fontWeight: 700, color: "var(--tp)" }}>📧 {finaleNote}</div>
      )}
    </div>
    </>
  );
}
