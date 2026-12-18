"use client";
import { useEffect, useMemo, useState } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip,
  ResponsiveContainer, ReferenceLine,
} from "recharts";
import { APPROVAL_POLLS, PARTY_POLLS, Org, ApprovalPoll, PartyPoll } from "./pollData";

/* ───────────────────────── 공통 상수 ───────────────────────── */
const T = { surface: "#ffffff", border: "#e2e8f0", text: "#1e293b", muted: "#64748b", accent: "#4f63d2", soft: "#f8fafc" };
const ORG_LABEL: Record<Org, string> = { gl: "한국갤럽", rm: "리얼미터", nbs: "NBS" };
const ORG_COLOR: Record<Org, string> = { gl: "#2563eb", rm: "#f59e0b", nbs: "#10b981" };
const ORGS: Org[] = ["gl", "rm", "nbs"];

type PartyKey = "dp" | "ppp" | "reform" | "cho" | "jinbo" | "basic" | "etc" | "indep";
const PARTIES: { key: PartyKey; label: string; color: string; defaultOn: boolean; dash?: number[] }[] = [
  { key: "dp", label: "더불어민주당", color: "#2b6cb0", defaultOn: true },
  { key: "ppp", label: "국민의힘", color: "#e84a4a", defaultOn: true },
  { key: "cho", label: "조국혁신당", color: "#06b6d4", defaultOn: true },
  { key: "reform", label: "개혁신당", color: "#f97316", defaultOn: true },
  { key: "jinbo", label: "진보당", color: "#be185d", defaultOn: false },
  { key: "basic", label: "기본소득당", color: "#16a34a", defaultOn: false },
  { key: "etc", label: "기타", color: "#94a3b8", defaultOn: false },
  { key: "indep", label: "무당층", color: "#64748b", defaultOn: false, dash: [5, 4] },
];
const FONT = '"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",sans-serif';

/* ───────────────────────── 날짜 유틸 ───────────────────────── */
const ts = (d: string) => new Date(d + "T00:00:00Z").getTime();
const pad = (n: number) => String(n).padStart(2, "0");
const fmtTick = (v: number) => { const x = new Date(v); return String(x.getUTCFullYear()).slice(2) + "." + pad(x.getUTCMonth() + 1); };
const fmtFull = (v: number) => { const x = new Date(v); return x.getUTCFullYear() + "." + pad(x.getUTCMonth() + 1) + "." + pad(x.getUTCDate()); };
const weekKey = (d: string) => { // 월요일 기준 주 키
  const t = new Date(d + "T00:00:00Z"); const dow = (t.getUTCDay() + 6) % 7;
  return new Date(t.getTime() - dow * 86400000).toISOString().slice(0, 10);
};
/** 주차 라벨: 월요일 시작 주, 그 주 목요일이 속한 달 기준 (리얼미터 'N월 N주' 표기와 동일) */
const weekLabel = (mondayT: number) => {
  const th = new Date(mondayT + 3 * 86400000);
  return { y: th.getUTCFullYear(), m: th.getUTCMonth() + 1, w: Math.floor((th.getUTCDate() - 1) / 7) + 1 };
};
const addDays = (d: string, n: number) => new Date(ts(d) + n * 86400000).toISOString().slice(0, 10);
const fmtWeek = (monday: string) => { const L = weekLabel(ts(monday)); return String(L.y).slice(2) + "년 " + L.m + "월 " + L.w + "주"; };
/** 발표 주 기준 날짜: 리얼미터는 목·금 조사 → 다음 주 월요일 발표라 다음 주로 (보고서 'N월 N주' 표기와 동일).
 *  한국갤럽(화~목 조사·금 발표), NBS(월~수 조사·목 발표)는 조사 주 = 발표 주 */
const pubD = (p: { d: string; o: Org }) => (p.o === "rm" ? addDays(weekKey(p.d), 7) : p.d);
/** 임의 추출용 주 단위 기간: 시작·끝 주의 월요일, 끝 주 일요일까지 포함 */
function useWeekRange(dates: string[], weeks = 8) {
  const [xs, setXs] = useState(""); const [xe, setXe] = useState("");
  const lastW = dates.length ? weekKey(dates[dates.length - 1]) : "";
  const xs0 = xs || (lastW ? addDays(lastW, -7 * (weeks - 1)) : ""), xe0 = xe || lastW;
  return { xs0, xe0, xeEnd: xe0 ? addDays(xe0, 6) : "", setXs, setXe, lastW };
}
const fmtVal = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

/* ───────────────────────── 긴급 수치(수동 입력) ───────────────────────── */
type Manual = { id: string; d: string; o: Org; a: number | null; n?: number | null; indep?: number | null; dp: number | null; ppp: number | null; cho: number | null; reform: number | null; jinbo: number | null; basic: number | null };
const LS_KEY = "ashlab_poll_manual_v1";
function loadManual(): Manual[] {
  try { const s = localStorage.getItem(LS_KEY); return s ? JSON.parse(s) : []; } catch { return []; }
}
function saveManual(m: Manual[]) { try { localStorage.setItem(LS_KEY, JSON.stringify(m)); } catch { /* 저장 불가 환경 */ } }

const OFF_A = new Set(APPROVAL_POLLS.map((p) => p.o + weekKey(p.d)));
const OFF_P = new Set(PARTY_POLLS.map((p) => p.o + weekKey(p.d)));
/** 직접 입력값이 전부 공식 데이터에 가려지는지 */
const isOverridden = (m: Manual) => {
  const k = m.o + weekKey(m.d);
  const hasP = [m.dp, m.ppp, m.cho, m.reform, m.jinbo, m.basic].some((v) => v != null);
  return (m.a == null || OFF_A.has(k)) && (!hasP || OFF_P.has(k));
};
/** 정식 데이터에 같은 기관·같은 주가 있으면 정식 우선(수동값 제외) */
function mergeData(manual: Manual[]) {
  const offA = new Set(APPROVAL_POLLS.map((p) => p.o + weekKey(p.d)));
  const offP = new Set(PARTY_POLLS.map((p) => p.o + weekKey(p.d)));
  const approval: (ApprovalPoll & { manual?: boolean })[] = APPROVAL_POLLS.slice();
  const party: (PartyPoll & { manual?: boolean })[] = PARTY_POLLS.slice();
  manual.forEach((m) => {
    const k = m.o + weekKey(m.d);
    if (m.a != null && !offA.has(k)) approval.push({ d: m.d, o: m.o, a: m.a, n: m.n ?? NaN, manual: true });
    const hasParty = [m.dp, m.ppp, m.cho, m.reform, m.jinbo, m.basic].some((v) => v != null);
    if (hasParty && !offP.has(k)) {
      party.push({ d: m.d, o: m.o, dp: m.dp, ppp: m.ppp, cho: m.cho, reform: m.reform, jinbo: m.jinbo, basic: m.basic, etc: null, indep: m.indep ?? null, manual: true });
    }
  });
  approval.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  party.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  return { approval, party };
}

/* ───────────────────────── PNG 렌더러 (캔버스, 2배율) ───────────────────────── */
type Pt = { t: number; v: number };
/** PNG 글자 배율: VS=수치 라벨, TS=제목·축·범례 (renderPng 호출 때 설정) */
let VS = 1, TS = 1;
const fz = (n: number) => Math.round(n * TS * 10) / 10;
type Ser = { name: string; color: string; dash?: number[]; pts: Pt[]; width?: number };
type Rect = { x: number; y: number; w: number; h: number };

function niceRange(lo: number, hi: number) {
  const pad = Math.max(2, (hi - lo) * 0.12);
  let a = Math.floor(lo - pad), b = Math.ceil(hi + pad);
  if (a < 0) a = 0;
  const span = b - a;
  const step = span <= 12 ? 2 : span <= 30 ? 5 : 10;
  a = Math.floor(a / step) * step; b = Math.ceil(b / step) * step;
  return { a, b, step };
}

type Tick = { t: number; label: string; y: number };
function drawPanel(ctx: CanvasRenderingContext2D, box: Rect, title: string, series: Ser[], tmin: number, tmax: number, ticks: Tick[], yearText: string, labelFont = 11, range?: { a: number; b: number; step: number }, lastOnly = false) {
  const L = 14 + 30 * TS, R = 18, Tp = title ? 12 + 18 * TS : 8 + 6 * VS, B = 14 + 22 * TS;
  const px = box.x + L, py = box.y + Tp, pw = box.w - L - R, ph = box.h - Tp - B;
  const vals = series.flatMap((s) => s.pts.map((p) => p.v));
  const { a, b, step } = range || (vals.length ? niceRange(Math.min(...vals), Math.max(...vals)) : { a: 0, b: 100, step: 20 });
  const X = (t: number) => px + (tmax === tmin ? pw / 2 : ((t - tmin) / (tmax - tmin)) * pw);
  const Y = (v: number) => py + ph - ((v - a) / (b - a)) * ph;
  ctx.fillStyle = T.text; ctx.font = "bold " + fz(15) + "px " + FONT; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  if (title) ctx.fillText(title, box.x + L, box.y + 4 + 16 * TS);
  // 격자·Y축
  ctx.lineWidth = 1; ctx.font = fz(11) + "px " + FONT; ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (let v = a; v <= b + 1e-9; v += step) {
    ctx.strokeStyle = "#e5e7eb"; ctx.beginPath(); ctx.moveTo(px, Y(v)); ctx.lineTo(px + pw, Y(v)); ctx.stroke();
    ctx.fillStyle = T.muted; ctx.fillText(v + "%", px - 6, Y(v));
  }
  ctx.strokeStyle = "#94a3b8"; ctx.beginPath(); ctx.moveTo(px, py + ph); ctx.lineTo(px + pw, py + ph); ctx.stroke();
  // X축 눈금(주차) — 같은 주에 나온 조사는 같은 위치
  ctx.textAlign = "center"; ctx.textBaseline = "top"; ctx.fillStyle = T.muted; ctx.font = fz(11) + "px " + FONT;
  const lw = Math.max(...ticks.map((k) => ctx.measureText(k.label).width), 1) + 10;
  const every = Math.max(1, Math.ceil(lw / (pw / Math.max(ticks.length, 1)))); // 칸이 좁으면 건너뛰며 표시
  const multiYear = new Set(ticks.map((k) => k.y)).size > 1;
  let prevY = -1; // 해가 바뀌는 첫 표시 눈금에 연도 붙이기
  const shown = ticks.map((_, i) => (ticks.length - 1 - i) % every === 0);
  ticks.forEach((k, i) => {
    const xx = X(k.t);
    if (shown[i]) { if (multiYear && k.y !== prevY) k = { ...k, label: "'" + String(k.y).slice(2) + " " + k.label }; prevY = k.y; }
    ctx.strokeStyle = "#94a3b8"; ctx.beginPath(); ctx.moveTo(xx, py + ph); ctx.lineTo(xx, py + ph + 4); ctx.stroke();
    if (shown[i]) ctx.fillText(k.label, xx, py + ph + 7);
  });
  ctx.textAlign = "right"; ctx.fillText(yearText, px + pw, py + ph + 7 + 14 * TS);
  // 선
  series.forEach((s) => {
    ctx.strokeStyle = s.color; ctx.lineWidth = s.width || 2.4; ctx.setLineDash(s.dash || []);
    ctx.beginPath(); s.pts.forEach((p, i) => (i ? ctx.lineTo(X(p.t), Y(p.v)) : ctx.moveTo(X(p.t), Y(p.v)))); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = "#fff";
    s.pts.forEach((p) => { ctx.beginPath(); ctx.arc(X(p.t), Y(p.v), lastOnly ? 2 : 3.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
  });
  // 수치 라벨(겹침 회피)
  const placed: Rect[] = [];
  const hit = (r: Rect) => placed.some((q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y);
  labelFont = Math.round(labelFont * VS * 10) / 10;
  ctx.font = "bold " + labelFont + "px " + FONT; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  series.forEach((s) => s.pts.forEach((p, i) => { // 점과 선 위에는 라벨을 두지 않음
    placed.push({ x: X(p.t) - 4, y: Y(p.v) - 4, w: 8, h: 8 });
    const q = s.pts[i + 1]; if (!q) return;
    const n = Math.ceil(Math.hypot(X(q.t) - X(p.t), Y(q.v) - Y(p.v)) / 6);
    for (let k = 1; k < n; k++) { const x = X(p.t) + (X(q.t) - X(p.t)) * k / n, y = Y(p.v) + (Y(q.v) - Y(p.v)) * k / n; placed.push({ x: x - 1.5, y: y - 1.5, w: 3, h: 3 }); }
  }));
  const items = series.flatMap((s, si) => (lastOnly ? s.pts.slice(-1) : s.pts).map((p) => ({ s, si, p })));
  items.sort((u, v) => u.p.t - v.p.t || v.p.v - u.p.v);
  items.forEach(({ s, p }) => {
    const txt = fmtVal(p.v), w = ctx.measureText(txt).width + 4, h = labelFont + 3;
    const cx = X(p.t), cy = Y(p.v);
    const tries = [-1, 1, -2, 2, -3, 3, -4, 4].map((k) => cy + k * (h * 0.95) + (k < 0 ? -2 : 2));
    let pick = tries[0];
    for (const yy of tries) { const r = { x: cx - w / 2, y: yy - h / 2, w, h }; if (!hit(r) && yy - h / 2 > py - 14 && yy + h / 2 < py + ph + 2) { pick = yy; break; } }
    placed.push({ x: cx - w / 2, y: pick - h / 2, w, h });
    ctx.fillStyle = s.color; ctx.fillText(txt, cx, pick);
  });
}

function legendRow(ctx: CanvasRenderingContext2D, x: number, y: number, maxW: number, items: { name: string; color: string; dash?: number[] }[]) {
  ctx.font = fz(12) + "px " + FONT; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  let cx = x, cy = y;
  items.forEach((it) => {
    const w = ctx.measureText(it.name).width + 36;
    if (cx + w > x + maxW) { cx = x; cy += 8 + 12 * TS; }
    ctx.strokeStyle = it.color; ctx.lineWidth = 3; ctx.setLineDash(it.dash || []);
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + 20, cy); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = T.text; ctx.fillText(it.name, cx + 25, cy); cx += w + 6;
  });
  return cy;
}

type PngSpec = { vs?: number; ts?: number; title: string; footnote: string; width: number; height: number; panels: { title: string; series: Ser[] }[]; legend: { name: string; color: string; dash?: number[] }[] };
function renderPng(spec: PngSpec): HTMLCanvasElement | null {
  const SC = 2; VS = spec.vs || 1; TS = spec.ts || 1;
  const c = document.createElement("canvas"); c.width = spec.width * SC; c.height = spec.height * SC;
  const ctx = c.getContext("2d"); if (!ctx) return null;
  ctx.scale(SC, SC); ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, spec.width, spec.height);
  ctx.fillStyle = T.text; ctx.font = "bold " + fz(20) + "px " + FONT; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  ctx.fillText(spec.title, 24, 14 + 20 * TS);
  const legY = 30 + 28 * TS; const lastY = legendRow(ctx, 24, legY, spec.width - 48, spec.legend);
  // 각주: 폭을 넘으면 줄바꿈하고 그만큼 차트 영역을 줄임
  ctx.font = fz(11) + "px " + FONT;
  const fnLines: string[] = []; let cur = "";
  spec.footnote.split(" ").forEach((w) => { const t = cur ? cur + " " + w : w; if (cur && ctx.measureText(t).width > spec.width - 48) { fnLines.push(cur); cur = w; } else cur = t; });
  if (cur) fnLines.push(cur);
  const fnH = 14 * TS;
  const top = lastY + 8 + 8 * TS, bottom = spec.height - 14 - 16 * TS - (fnLines.length - 1) * fnH;
  const n = spec.panels.length, gap = 12;
  const pw = (spec.width - 24 - 12 - gap * (n - 1)) / n;
  // 조사일 → 그 주 월요일. 첫 주~마지막 주를 빈 주까지 포함해 같은 간격으로 배치
  const WK = 7 * 86400000;
  const monday = (t: number) => t - ((new Date(t).getUTCDay() + 6) % 7) * 86400000;
  const allT = spec.panels.flatMap((p) => p.series.flatMap((s) => s.pts.map((q) => monday(q.t))));
  const w0 = Math.min(...allT), nW = Math.round((Math.max(...allT) - w0) / WK) + 1;
  const idx = (t: number) => Math.round((monday(t) - w0) / WK);
  const panels = spec.panels.map((p) => ({ title: p.title, series: p.series.map((s) => {
    const m = new Map<number, number>(); s.pts.forEach((q) => m.set(idx(q.t), q.v)); // 같은 주 중복이면 나중 값
    return { ...s, pts: Array.from(m.entries()).sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v })) };
  }) }));
  const ticks: Tick[] = []; const yrs = new Set<number>();
  for (let i = 0; i < nW; i++) { const L = weekLabel(w0 + i * WK); yrs.add(L.y); ticks.push({ t: i, label: L.m + "월 " + L.w + "주", y: L.y }); }
  const yl = Array.from(yrs).sort();
  const yearText = yl.length > 1 ? yl[0] + "~" + yl[yl.length - 1] : String(yl[0]);
  const allV = panels.flatMap((p) => p.series.flatMap((s) => s.pts.map((q) => q.v)));
  const range = allV.length ? niceRange(Math.min(...allV), Math.max(...allV)) : undefined; // 분할 보기도 같은 Y축
  const sparse = nW / n > 26; // 기간이 길면 수치 라벨은 각 선의 마지막 값만
  panels.forEach((p, i) => drawPanel(ctx, { x: 12 + i * (pw + gap), y: top, w: pw, h: bottom - top }, p.title, p.series, -0.5, nW - 0.5, ticks, yearText, n > 1 ? 10 : 11, range, sparse));
  ctx.fillStyle = T.muted; ctx.font = fz(11) + "px " + FONT; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  fnLines.forEach((l, i) => ctx.fillText(l, 24, spec.height - 10 - (fnLines.length - 1 - i) * fnH));
  return c;
}
function downloadCanvas(c: HTMLCanvasElement, name: string) {
  c.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, "image/png");
}

/* ───────────────────────── 공용 UI ───────────────────────── */
function Chip(props: { on: boolean; color: string; label: string; onClick: () => void }) {
  return (
    <button onClick={props.onClick} style={{
      display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 12px", borderRadius: 16, cursor: "pointer",
      border: "1px solid " + (props.on ? props.color : T.border), background: props.on ? props.color + "18" : "transparent",
      color: props.on ? props.color : T.muted, fontSize: 12, fontWeight: 600,
    }}>
      <span style={{ width: 10, height: 10, borderRadius: 5, background: props.on ? props.color : "#cbd5e1" }} />{props.label}
    </button>
  );
}
const btnS = { padding: "5px 12px", borderRadius: 14, border: "1px solid " + T.border, background: "transparent", color: T.muted, cursor: "pointer", fontSize: 12 } as const;
const selS = { padding: "4px 6px", borderRadius: 6, border: "1px solid " + T.border, fontSize: 12, color: T.text, background: T.surface } as const;
const inpS = { ...selS, width: 74 } as const;

function ChartTooltip(props: any) {
  if (!props.active || !props.payload || !props.payload.length) return null;
  const rows = props.payload.filter((x: any) => x.value != null);
  return (
    <div style={{ background: "#fff", border: "1px solid " + T.border, borderRadius: 8, padding: "8px 12px", fontSize: 12 }}>
      <b>{fmtFull(props.label)}</b>
      {rows.map((x: any, i: number) => <div key={i} style={{ color: x.color }}>{x.name}: <b>{x.value}%</b></div>)}
    </div>
  );
}

function monthTicks(data: { t: number }[]): number[] {
  if (!data.length) return [];
  const lo = new Date(data[0].t), hi = data[data.length - 1].t;
  const out: number[] = []; let y = lo.getUTCFullYear(), m = lo.getUTCMonth() + 1;
  for (;;) { const t = Date.UTC(y, m, 1); if (t > hi) break; out.push(t); m += 1; if (m > 11) { m = 0; y += 1; } }
  const step = out.length > 14 ? Math.ceil(out.length / 14) : 1;
  return out.filter((_, i) => i % step === 0);
}

/** 기간(시작~종료 조사일 드롭다운 + 프리셋) */
function PeriodPicker(props: { dates: string[]; start: string; end: string; setStart: (s: string) => void; setEnd: (s: string) => void; presets: number[] }) {
  const { dates } = props;
  const last = dates[dates.length - 1] || "";
  const preset = (weeks: number | null) => () => {
    if (!dates.length) return;
    if (weeks === null) { props.setStart(dates[0]); props.setEnd(last); return; }
    const cut = new Date(new Date(last + "T00:00:00Z").getTime() - weeks * 7 * 86400000 + 86400000).toISOString().slice(0, 10);
    props.setStart(dates.find((d) => d >= cut) || dates[0]); props.setEnd(last);
  };
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ fontSize: 12, color: T.muted }}>기간</span>
      <select value={props.start} onChange={(e) => props.setStart(e.target.value)} style={selS}>{dates.map((d) => <option key={d} value={d}>{d}</option>)}</select>
      <span style={{ color: T.muted }}>~</span>
      <select value={props.end} onChange={(e) => props.setEnd(e.target.value)} style={selS}>{dates.map((d) => <option key={d} value={d}>{d}</option>)}</select>
      {props.presets.map((w) => <button key={w} style={btnS} onClick={preset(w)}>최근 {w}주</button>)}
      <button style={btnS} onClick={preset(null)}>전체 기간</button>
    </div>
  );
}

/** 임의 추출용 주차 선택기 */
function WeekPicker(props: { dates: string[]; start: string; end: string; setStart: (s: string) => void; setEnd: (s: string) => void }) {
  const weeks = useMemo(() => Array.from(new Set(props.dates.map(weekKey))).sort(), [props.dates]);
  const last = weeks[weeks.length - 1] || "";
  const preset = (n: number | null) => () => { if (!last) return; props.setStart(n === null ? weeks[0] : addDays(last, -7 * (n - 1))); props.setEnd(last); };
  const opts = weeks.map((w) => <option key={w} value={w}>{fmtWeek(w)}</option>);
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ fontSize: 12, color: T.muted }}>기간</span>
      <select value={weeks.includes(props.start) ? props.start : ""} onChange={(e) => props.setStart(e.target.value)} style={selS}>
        {!weeks.includes(props.start) && <option value="">{props.start ? fmtWeek(props.start) : "-"}</option>}{opts}</select>
      <span style={{ color: T.muted }}>~</span>
      <select value={props.end} onChange={(e) => props.setEnd(e.target.value)} style={selS}>{opts}</select>
      {[4, 8, 12].map((n) => <button key={n} style={btnS} onClick={preset(n)}>최근 {n}주</button>)}
      <button style={btnS} onClick={preset(null)}>전체 기간</button>
    </div>
  );
}

/* ───────────────────────── 이재명 국정 지지율 ───────────────────────── */
type View = "analysis" | "export";
type AP = ApprovalPoll & { manual?: boolean };
function ApprovalChart({ approval, view }: { approval: AP[]; view: View }) {
  const dates = useMemo(() => Array.from(new Set(approval.map((p) => p.d))).sort(), [approval]);
  const pdates = useMemo(() => Array.from(new Set(approval.map(pubD))).sort(), [approval]);
  const [orgs, setOrgs] = useState<Record<Org, boolean>>({ gl: true, rm: true, nbs: true });
  const [showNeg, setShowNeg] = useState(false);
  const [start, setStart] = useState(""); const [end, setEnd] = useState("");
  const s0 = start || dates[0] || "", e0 = end || dates[dates.length - 1] || "";

  const data = useMemo(() => {
    const m = new Map<number, any>();
    approval.forEach((p) => {
      if (p.d < s0 || p.d > e0) return;
      const t = ts(p.d); const row = m.get(t) || { t };
      row[p.o] = p.a; if (p.n != null && !isNaN(p.n)) row[p.o + "_n"] = p.n; m.set(t, row);
    });
    return Array.from(m.values()).sort((a, b) => a.t - b.t);
  }, [approval, s0, e0]);

  /* 임의 추출(PNG) */
  const [xOrgs, setXOrgs] = useState<Record<Org, boolean>>({ gl: true, rm: true, nbs: true });
  const { xs0, xe0, xeEnd, setXs, setXe } = useWeekRange(pdates);
  const [sz, setSz] = useState<Size>(DEF_SIZE);
  const [preview, setPreview] = useState("");
  const canvasFor = () => {
    const series: Ser[] = ORGS.filter((o) => xOrgs[o]).map((o) => ({
      name: ORG_LABEL[o], color: ORG_COLOR[o],
      pts: approval.filter((p) => p.o === o && pubD(p) >= xs0 && pubD(p) <= xeEnd).map((p) => ({ t: ts(pubD(p)), v: p.a })),
    })).filter((s) => s.pts.length);
    if (!series.length) return null;
    return renderPng({ vs: sz.vs, ts: sz.ts,
      title: "이재명 대통령 국정 지지율 (긍정 평가, %)", width: 1100, height: 560,
      footnote: "자료: 한국갤럽·NBS 결과표(중앙선거여론조사심의위원회 등록), 리얼미터 주간동향. 리얼미터는 발표 주 기준. 조사기관별 방식이 달라 직접 비교에 유의."
        + (approval.some((p) => p.manual && xOrgs[p.o] && pubD(p) >= xs0 && pubD(p) <= xeEnd) ? " ※ 이용자 직접 입력 수치 포함(공식 등록 전 값)." : ""),
      panels: [{ title: "", series }], legend: series.map((s) => ({ name: s.name, color: s.color })),
    });
  };
  useEffect(() => { const c = canvasFor(); setPreview(c ? c.toDataURL("image/png") : ""); /* eslint-disable-next-line */ }, [approval, xOrgs, xs0, xe0, sz]);

  if (view === "export") return (
    <div style={{ background: T.surface, borderRadius: 16, padding: "20px 4px 20px", border: "1px solid " + T.border }}>
      <div style={{ paddingLeft: 16, fontSize: 16, fontWeight: 700 }}>🏛 이재명 대통령 국정 지지율</div>
      <ExportBox title="PNG 내보내기" sz={sz} setSz={setSz} preview={preview} onDownload={() => { const c = canvasFor(); if (c) downloadCanvas(c, "이재명_국정지지율_" + fmtWeek(xs0).replace(/ /g, "") + "-" + fmtWeek(xe0).replace(/ /g, "") + ".png"); }}>
        <WeekPicker dates={pdates} start={xs0} end={xe0} setStart={setXs} setEnd={setXe} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: T.muted }}>기관</span>
          {ORGS.map((o) => <Chip key={o} on={xOrgs[o]} color={ORG_COLOR[o]} label={ORG_LABEL[o]} onClick={() => setXOrgs((s) => ({ ...s, [o]: !s[o] }))} />)}
        </div>
      </ExportBox>
    </div>
  );
  return (
    <div style={{ background: T.surface, borderRadius: 16, padding: "24px 16px 20px", border: "1px solid " + T.border }}>
      <div style={{ paddingLeft: 16, marginBottom: 12, display: "flex", flexDirection: "column", gap: 10 }}>
        <span style={{ fontSize: 16, fontWeight: 700 }}>🏛 이재명 대통령 국정 지지율 (긍정 평가)</span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {ORGS.map((o) => <Chip key={o} on={orgs[o]} color={ORG_COLOR[o]} label={ORG_LABEL[o]} onClick={() => setOrgs((s) => ({ ...s, [o]: !s[o] }))} />)}
          <label style={{ fontSize: 12, color: T.muted, display: "inline-flex", alignItems: "center", gap: 4, marginLeft: 8 }}>
            <input type="checkbox" checked={showNeg} onChange={() => setShowNeg((v) => !v)} /> 부정 평가도 표시
          </label>
        </div>
        <PeriodPicker dates={dates} start={s0} end={e0} setStart={setStart} setEnd={setEnd} presets={[4, 8, 26]} />
      </div>
      <ResponsiveContainer width="100%" height={380}>
        <LineChart data={data} margin={{ top: 8, right: 24, left: -6, bottom: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
          <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={fmtTick} ticks={monthTicks(data)} tick={{ fontSize: 11, fill: T.muted }} />
          <YAxis domain={[0, 80]} tickFormatter={(v) => v + "%"} tick={{ fontSize: 11, fill: T.muted }} />
          <RTooltip content={<ChartTooltip />} />
          <ReferenceLine y={50} stroke="#e2e8f0" strokeDasharray="4 3" />
          <ReferenceLine y={30} stroke="#fecaca" strokeDasharray="3 2" />
          {ORGS.filter((o) => orgs[o]).map((o) => (
            <Line key={o} type="monotone" dataKey={o} name={ORG_LABEL[o] + " 긍정"} stroke={ORG_COLOR[o]} strokeWidth={2.4} dot={{ r: 2.5 }} connectNulls isAnimationActive={false} />
          ))}
          {showNeg && ORGS.filter((o) => orgs[o]).map((o) => (
            <Line key={o + "_n"} type="monotone" dataKey={o + "_n"} name={ORG_LABEL[o] + " 부정"} stroke={ORG_COLOR[o]} strokeWidth={1.4} strokeDasharray="5 4" dot={false} connectNulls isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
      <div style={{ paddingLeft: 16, marginTop: 6, fontSize: 11, color: T.muted, lineHeight: 1.6 }}>
        ※ 출처: 중앙선거여론조사심의위원회 등록 결과표. 조사기관별 방식이 달라 직접 비교·합산하지 않았습니다.<br />
        ※ 리얼미터 국정 지지율은 리얼미터 주간동향 발표치입니다(중앙선거여론조사심의위원회 등록 통계표에는 없음).
      </div>

    </div>
  );
}

type Size = { vs: number; ts: number };
const DEF_SIZE: Size = { vs: 1.5, ts: 1.2 }; // 보고서용 기본: 수치 150%, 제목·축 120%
function SizeCtl(props: { label: string; v: number; set: (v: number) => void; min: number; max: number }) {
  const b = (d: number) => () => props.set(Math.min(props.max, Math.max(props.min, Math.round((props.v + d) * 10) / 10)));
  const sq = { ...btnS, padding: "2px 10px", fontSize: 15, fontWeight: 700, lineHeight: "20px" } as const;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: T.muted }}>{props.label}
      <button style={sq} onClick={b(-0.1)} disabled={props.v <= props.min} aria-label={props.label + " 작게"}>−</button>
      <b style={{ minWidth: 40, textAlign: "center", color: T.text }}>{Math.round(props.v * 100)}%</b>
      <button style={sq} onClick={b(0.1)} disabled={props.v >= props.max} aria-label={props.label + " 크게"}>+</button>
    </span>
  );
}
function ExportBox(props: { title: string; sz: Size; setSz: (s: Size) => void; preview: string; onDownload: () => void; children: any }) {
  return (
    <div style={{ margin: "18px 16px 0", padding: 14, border: "1px dashed #cbd5e1", borderRadius: 12, background: T.soft, display: "flex", flexDirection: "column", gap: 10 }}>
      <b style={{ fontSize: 13 }}>✂ {props.title}</b>
      {props.children}
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
        <SizeCtl label="수치 크기" v={props.sz.vs} set={(v) => props.setSz({ ...props.sz, vs: v })} min={0.7} max={3} />
        <SizeCtl label="제목·축·범례 크기" v={props.sz.ts} set={(v) => props.setSz({ ...props.sz, ts: v })} min={0.7} max={2.5} />
        <button style={btnS} onClick={() => props.setSz(DEF_SIZE)}>기본값</button>
      </div>
      <div>
        <button onClick={props.onDownload} disabled={!props.preview}
          style={{ padding: "8px 18px", borderRadius: 18, border: "none", background: props.preview ? T.accent : "#cbd5e1", color: "#fff", fontSize: 13, fontWeight: 700, cursor: props.preview ? "pointer" : "default" }}>
          ⬇ PNG 다운로드 (2배율)
        </button>
        <span style={{ fontSize: 11, color: T.muted, marginLeft: 10 }}>흰 배경 · 점마다 수치 라벨 표시</span>
      </div>
      {props.preview ? <img src={props.preview} alt="미리보기" style={{ width: "100%", maxWidth: 880, border: "1px solid " + T.border, borderRadius: 8, background: "#fff" }} />
        : <div style={{ fontSize: 12, color: T.muted }}>선택한 조건에 맞는 데이터가 없습니다.</div>}
    </div>
  );
}

/* ───────────────────────── 정당 지지율 ───────────────────────── */
type PP = PartyPoll & { manual?: boolean };
function PartyChart({ party, view }: { party: PP[]; view: View }) {
  const dates = useMemo(() => Array.from(new Set(party.map((p) => p.d))).sort(), [party]);
  const pdates = useMemo(() => Array.from(new Set(party.map(pubD))).sort(), [party]);
  const [org, setOrg] = useState<Org>("gl");
  const [on, setOn] = useState<Record<PartyKey, boolean>>(() => { const o: any = {}; PARTIES.forEach((p) => { o[p.key] = p.defaultOn; }); return o; });
  const [start, setStart] = useState(""); const [end, setEnd] = useState("");
  const s0 = start || dates[0] || "", e0 = end || dates[dates.length - 1] || "";

  const data = useMemo(() => party.filter((p) => p.o === org && p.d >= s0 && p.d <= e0)
    .map((p) => ({ t: ts(p.d), dp: p.dp, ppp: p.ppp, reform: p.reform, cho: p.cho, jinbo: p.jinbo, basic: p.basic, etc: p.etc, indep: p.indep }))
    .sort((a, b) => a.t - b.t), [party, org, s0, e0]);

  /* 임의 추출(PNG) */
  const [xOrgs, setXOrgs] = useState<Record<Org, boolean>>({ gl: true, rm: false, nbs: false });
  const [xOn, setXOn] = useState<Record<PartyKey, boolean>>(() => { const o: any = {}; PARTIES.forEach((p) => { o[p.key] = p.defaultOn; }); return o; });
  const [mode, setMode] = useState<"overlay" | "split">("overlay");
  const { xs0, xe0, xeEnd, setXs, setXe } = useWeekRange(pdates);
  const [sz, setSz] = useState<Size>(DEF_SIZE);
  const [preview, setPreview] = useState("");
  const selOrgs = ORGS.filter((o) => xOrgs[o]);
  const selParties = PARTIES.filter((p) => xOn[p.key]);
  const DASH: Record<Org, number[] | undefined> = { gl: undefined, rm: [7, 3], nbs: [2, 3] };

  const canvasFor = () => {
    if (!selOrgs.length || !selParties.length) return null;
    const mk = (o: Org, suffix: boolean): Ser[] => selParties.map((p) => ({
      name: p.label + (suffix ? " · " + ORG_LABEL[o] : ""), color: p.color, dash: suffix ? DASH[o] : p.dash,
      pts: party.filter((q) => q.o === o && pubD(q) >= xs0 && pubD(q) <= xeEnd && (q as any)[p.key] != null).map((q) => ({ t: ts(pubD(q)), v: (q as any)[p.key] as number })),
    })).filter((s) => s.pts.length);
    let panels: { title: string; series: Ser[] }[];
    let legend: { name: string; color: string; dash?: number[] }[];
    if (mode === "split" && selOrgs.length > 1) {
      panels = selOrgs.map((o) => ({ title: ORG_LABEL[o], series: mk(o, false) }));
      legend = selParties.map((p) => ({ name: p.label, color: p.color, dash: p.dash }));
    } else {
      const multi = selOrgs.length > 1;
      panels = [{ title: multi ? "" : ORG_LABEL[selOrgs[0]], series: selOrgs.flatMap((o) => mk(o, multi)) }];
      legend = multi
        ? [...selParties.map((p) => ({ name: p.label, color: p.color })), ...selOrgs.map((o) => ({ name: ORG_LABEL[o] + (DASH[o] ? "(점선)" : "(실선)"), color: "#475569", dash: DASH[o] }))]
        : selParties.map((p) => ({ name: p.label, color: p.color, dash: p.dash }));
    }
    if (!panels.some((p) => p.series.length)) return null;
    return renderPng({ vs: sz.vs, ts: sz.ts,
      title: "정당 지지율 (%)", width: mode === "split" && selOrgs.length > 1 ? 1500 : 1100, height: 600,
      footnote: "자료: " + selOrgs.map((o) => ORG_LABEL[o]).join("·") + " 여론조사 결과표(중앙선거여론조사심의위원회 등록). '무당층'은 없음+모름/응답거절."
        + (party.some((p) => p.manual && xOrgs[p.o] && pubD(p) >= xs0 && pubD(p) <= xeEnd) ? " ※ 이용자 직접 입력 수치 포함(공식 등록 전 값)." : ""),
      panels, legend,
    });
  };
  useEffect(() => { const c = canvasFor(); setPreview(c ? c.toDataURL("image/png") : ""); /* eslint-disable-next-line */ }, [party, xOrgs, xOn, mode, xs0, xe0, sz]);

  if (view === "export") return (
    <div style={{ background: T.surface, borderRadius: 16, padding: "20px 4px 20px", border: "1px solid " + T.border }}>
      <div style={{ paddingLeft: 16, fontSize: 16, fontWeight: 700 }}>🗳 정당 지지율</div>
      <ExportBox title="PNG 내보내기" sz={sz} setSz={setSz} preview={preview} onDownload={() => { const c = canvasFor(); if (c) downloadCanvas(c, "정당지지율_" + selOrgs.map((o) => ORG_LABEL[o]).join("-") + "_" + fmtWeek(xs0).replace(/ /g, "") + "-" + fmtWeek(xe0).replace(/ /g, "") + ".png"); }}>
        <WeekPicker dates={pdates} start={xs0} end={xe0} setStart={setXs} setEnd={setXe} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: T.muted }}>기관</span>
          {ORGS.map((o) => <Chip key={o} on={xOrgs[o]} color={ORG_COLOR[o]} label={ORG_LABEL[o]} onClick={() => setXOrgs((s) => ({ ...s, [o]: !s[o] }))} />)}
          {selOrgs.length > 1 && (
            <span style={{ marginLeft: 8, display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12, color: T.muted }}>보기
              <button style={{ ...btnS, ...(mode === "overlay" ? { background: T.accent, color: "#fff", borderColor: T.accent } : {}) }} onClick={() => setMode("overlay")}>한 차트에 겹치기</button>
              <button style={{ ...btnS, ...(mode === "split" ? { background: T.accent, color: "#fff", borderColor: T.accent } : {}) }} onClick={() => setMode("split")}>기관별 분할</button>
            </span>
          )}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: T.muted }}>정당</span>
          {PARTIES.map((p) => <Chip key={p.key} on={xOn[p.key]} color={p.color} label={p.label} onClick={() => setXOn((s) => ({ ...s, [p.key]: !s[p.key] }))} />)}
        </div>
      </ExportBox>
    </div>
  );
  return (
    <div style={{ background: T.surface, borderRadius: 16, padding: "24px 16px 20px", border: "1px solid " + T.border }}>
      <div style={{ paddingLeft: 16, marginBottom: 12, display: "flex", flexDirection: "column", gap: 10 }}>
        <span style={{ fontSize: 16, fontWeight: 700 }}>🗳 정당 지지율</span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: T.muted }}>조사기관</span>
          {ORGS.map((o) => (
            <button key={o} onClick={() => setOrg(o)} style={{
              padding: "5px 14px", borderRadius: 16, cursor: "pointer", fontSize: 12, fontWeight: 600,
              border: "1px solid " + (org === o ? ORG_COLOR[o] : T.border), background: org === o ? ORG_COLOR[o] : "transparent", color: org === o ? "#fff" : T.muted,
            }}>{ORG_LABEL[o]}</button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: T.muted }}>정당</span>
          {PARTIES.map((p) => <Chip key={p.key} on={on[p.key]} color={p.color} label={p.label} onClick={() => setOn((s) => ({ ...s, [p.key]: !s[p.key] }))} />)}
        </div>
        <PeriodPicker dates={dates} start={s0} end={e0} setStart={setStart} setEnd={setEnd} presets={[4, 8, 26]} />
      </div>
      <ResponsiveContainer width="100%" height={400}>
        <LineChart data={data} margin={{ top: 8, right: 24, left: -6, bottom: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
          <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={fmtTick} ticks={monthTicks(data)} tick={{ fontSize: 11, fill: T.muted }} />
          <YAxis domain={[0, 70]} tickFormatter={(v) => v + "%"} tick={{ fontSize: 11, fill: T.muted }} />
          <RTooltip content={<ChartTooltip />} />
          {PARTIES.filter((p) => on[p.key]).map((p) => (
            <Line key={p.key} type="monotone" dataKey={p.key} name={p.label} stroke={p.color} strokeWidth={p.key === "dp" || p.key === "ppp" ? 2.6 : 1.8}
              strokeDasharray={p.dash ? p.dash.join(" ") : undefined} dot={{ r: p.key === "dp" || p.key === "ppp" ? 2.5 : 1.5 }} connectNulls isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
      <div style={{ paddingLeft: 16, marginTop: 6, fontSize: 11, color: T.muted, lineHeight: 1.6 }}>
        ※ '기타'는 사회민주당 등 이외 정당·단체, 무당층은 '없음'과 '모름/응답거절'의 합입니다. 기본소득당은 한국갤럽만 별도 집계됩니다.
      </div>

    </div>
  );
}

/* ───────────────────────── 긴급 수치 수동 입력 ───────────────────────── */
function ManualPanel(props: { manual: Manual[]; setManual: (m: Manual[]) => void; today: string }) {
  const [open, setOpen] = useState(true);
  const [f, setF] = useState<Record<string, string>>({ d: props.today, o: "gl" });
  const num = (k: string) => { const v = (f[k] || "").trim(); return v === "" || isNaN(Number(v)) ? null : Number(v); };
  const apply = () => {
    if (!f.d) return;
    const m: Manual = { id: f.o + "_" + f.d, d: f.d, o: f.o as Org, a: num("a"), n: num("n"), indep: num("indep"), dp: num("dp"), ppp: num("ppp"), cho: num("cho"), reform: num("reform"), jinbo: num("jinbo"), basic: num("basic") };
    const next = props.manual.filter((x) => x.id !== m.id).concat(m);
    props.setManual(next);
  };
  const fld = (k: string, label: string) => (
    <label style={{ display: "flex", flexDirection: "column", fontSize: 11, color: T.muted, gap: 3 }}>{label}
      <input value={f[k] || ""} onChange={(e) => setF((s) => ({ ...s, [k]: e.target.value }))} placeholder="%" inputMode="decimal" style={inpS} />
    </label>
  );
  return (
    <div style={{ background: T.surface, borderRadius: 16, padding: "14px 20px", border: "1px solid " + T.border }}>
      <button onClick={() => setOpen((v) => !v)} style={{ ...btnS, fontWeight: 700, color: T.text }}>＋ 최신 수치 직접 입력 {open ? "▲" : "▼"}</button>
      <span style={{ fontSize: 11, color: T.muted, marginLeft: 10 }}>아직 반영되지 않은 발표 수치를 직접 넣어 그래프와 임의 추출(PNG)에 쓸 수 있습니다. 입력값은 내 브라우저에만 저장되며 다른 이용자에게는 보이지 않습니다.</span>
      {props.manual.length > 0 && <span style={{ fontSize: 11, color: T.accent, marginLeft: 8 }}>직접 입력 {props.manual.length}건 적용 중</span>}
      {open && (
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "flex", flexDirection: "column", fontSize: 11, color: T.muted, gap: 3 }}>조사 종료일
              <input type="date" value={f.d || ""} onChange={(e) => setF((s) => ({ ...s, d: e.target.value }))} style={selS} /></label>
            <label style={{ display: "flex", flexDirection: "column", fontSize: 11, color: T.muted, gap: 3 }}>조사기관
              <select value={f.o} onChange={(e) => setF((s) => ({ ...s, o: e.target.value }))} style={selS}>{ORGS.map((o) => <option key={o} value={o}>{ORG_LABEL[o]}</option>)}</select></label>
            {fld("a", "국정 긍정")}{fld("n", "국정 부정")}{fld("dp", "더불어민주당")}{fld("ppp", "국민의힘")}{fld("cho", "조국혁신당")}{fld("reform", "개혁신당")}{fld("jinbo", "진보당")}{fld("basic", "기본소득당")}{fld("indep", "무당층")}
          </div>
          {f.d && (() => {
            const draft: Manual = { id: "", d: f.d, o: f.o as Org, a: num("a"), dp: num("dp"), ppp: num("ppp"), cho: num("cho"), reform: num("reform"), jinbo: num("jinbo"), basic: num("basic") };
            const wk = fmtWeek(f.o === "rm" ? addDays(weekKey(f.d), 7) : weekKey(f.d));
            const k = f.o + weekKey(f.d);
            const clash = (draft.a != null && OFF_A.has(k)) || ([draft.dp, draft.ppp, draft.cho, draft.reform, draft.jinbo, draft.basic].some((v) => v != null) && OFF_P.has(k));
            return (
              <div style={{ fontSize: 12, color: clash ? "#b45309" : T.muted }}>
                → 그래프에는 <b style={{ color: T.text }}>{wk}</b>로 표시됩니다.
                {clash && " 이 주에는 이미 " + ORG_LABEL[f.o as Org] + " 공식 데이터가 있어 공식 값이 우선 적용됩니다(입력값은 표시되지 않음)."}
              </div>
            );
          })()}
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button onClick={apply} style={{ padding: "7px 16px", borderRadius: 16, border: "none", background: T.accent, color: "#fff", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>그래프에 반영</button>
            <button onClick={() => props.setManual([])} style={btnS}>입력값 모두 지우기</button>
            <span style={{ fontSize: 11, color: T.muted }}>빈칸은 값 없음으로 처리됩니다. 예) 한국갤럽은 발표일(금) 또는 조사 종료일(목) 아무거나 넣어도 같은 주로 들어갑니다. 정식 결과표가 등록되면 정식 데이터가 우선합니다.</span>
          </div>
          {props.manual.length > 0 && (
            <div style={{ fontSize: 11, color: T.muted, display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
              <span>입력됨:</span>
              {props.manual.map((m) => {
                const off = isOverridden(m);
                return (
                  <span key={m.id} style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 10, border: "1px solid " + T.border, background: "#fff", textDecoration: off ? "line-through" : "none" }}
                    title={off ? "같은 주의 공식 데이터가 있어 공식 값이 표시됩니다" : ""}>
                    {ORG_LABEL[m.o]} {m.d}{m.a != null ? " 긍정 " + m.a + "%" : ""}{off ? " (공식값 우선)" : ""}
                    <button onClick={() => props.setManual(props.manual.filter((x) => x.id !== m.id))} style={{ border: "none", background: "none", cursor: "pointer", color: T.muted, fontSize: 12, padding: 0 }} aria-label="삭제">✕</button>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** view="analysis": 공식 데이터 전체 그래프 / view="export": 직접 입력 + 임의 추출(PNG) */
export default function PollCharts({ view = "analysis" }: { view?: View }) {
  const [manual, setManualState] = useState<Manual[]>([]);
  useEffect(() => { setManualState(loadManual()); }, []);
  const setManual = (m: Manual[]) => { setManualState(m); saveManual(m); };
  const { approval, party } = useMemo(() => mergeData(view === "export" ? manual : []), [manual, view]);
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); // 한국 시간 오늘
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      {view === "export" && <ManualPanel manual={manual} setManual={setManual} today={today} />}
      <ApprovalChart approval={approval} view={view} />
      <PartyChart party={party} view={view} />
    </div>
  );
}
