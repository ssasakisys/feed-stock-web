"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceDot, Legend,
} from "recharts";
import {
  Plus, Trash2, ChevronLeft, AlertTriangle, CalendarPlus,
  Warehouse, Package, X, Gauge, Download, Settings2, Home as HomeIcon,
  GripVertical, TrendingUp, TrendingDown, CalendarCheck, FileDown, Check, CalendarDays, Search, MapPin,
  ClipboardList, Pencil, ExternalLink, LayoutGrid,
} from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import deliveryWeekdays from "./delivery-weekdays.json";
import { LOGO_MARK_DATA_URI, LOGO_DARK_DATA_URI } from "./logo-data.js";

// 簡易パスコード保護: Vercelの環境変数 NEXT_PUBLIC_APP_PASSCODE が設定されている場合のみ有効。
// 未設定なら従来どおり素通りする。あくまで簡易的な抑止であり、本格的な認証ではない。
const APP_PASSCODE = process.env.NEXT_PUBLIC_APP_PASSCODE || "";

const GAUGE_MAX_DAYS = 30;

const COLORS = {
  bg: "#F4EFE3", panel: "#FBF8F0", panelAlt: "#EFE8D8", border: "#D8CFB8",
  text: "#211D16", textDim: "#6E6455", sage: "#2F7D46", amber: "#B07D1E",
  rust: "#B3402A", gray: "#8A8172", steel: "#4A6B84",
};
// 見出し用フォント（Oswald 廃止）
const HEAD_FONT = { fontFamily: "'IBM Plex Sans JP', sans-serif", fontWeight: 800, letterSpacing: "0.08em" };
const MONO = "'IBM Plex Mono', monospace";
// ゲージのゾーン色（0〜7日 朱／7〜21日 黄土／21日〜 緑）
const ZONE_COLORS = { red: "#B3402A", yellow: "#D9A441", green: "#3E9B4F" };
function zoneColor(days) {
  if (days == null || days <= 7) return ZONE_COLORS.red;
  if (days <= 21) return ZONE_COLORS.yellow;
  return ZONE_COLORS.green;
}
const PAPER_BG = { backgroundColor: COLORS.bg, backgroundImage: "radial-gradient(#00000010 1px, transparent 1px)", backgroundSize: "14px 14px" };

// 商品ごとの色分け（表示専用）。キーワードは上から順に判定する。
const PRODUCT_COLOR_RULES = [
  [["セサミ"], "#D97E16"],
  [["ホタくん1号", "ホタくん１号"], "#1E9C8A"],
  [["ホタくん2号", "ホタくん２号"], "#7A5FC0"],
  [["ホタくん"], "#1E9C8A"],
  [["パウダー"], "#2E86C1"],
  [["岩塩"], "#D14D7E"],
  [["ビタミン"], "#B7950B"],
  [["バミューダ"], "#6FA32A"],
  [["麦稈"], "#C75B39"],
  [["ラップ"], "#5B84AE"],
  [["乾草"], "#A68A1F"],
  [["牧草"], "#2F8F46"],
];
const PRODUCT_FALLBACK_COLORS = ["#D97E16", "#2E86C1", "#D14D7E", "#4F9A3E", "#7A5FC0", "#B7950B", "#1E9C8A", "#C75B39"];
function productColor(name) {
  const n = name == null ? "" : String(name);
  if (!n || n === "?") return "#8A8172";
  for (const [keys, color] of PRODUCT_COLOR_RULES) {
    if (keys.some((k) => n.includes(k))) return color;
  }
  let sum = 0;
  for (let i = 0; i < n.length; i++) sum += n.charCodeAt(i);
  return PRODUCT_FALLBACK_COLORS[sum % PRODUCT_FALLBACK_COLORS.length];
}
function ProductChip({ name, large }) {
  return (
    <span style={{ display: "inline-block", background: productColor(name), color: "#FFFFFF", fontWeight: 700, borderRadius: 3, padding: large ? "2px 12px" : "1px 8px", fontSize: large ? 15 : 12, whiteSpace: "nowrap", lineHeight: 1.5 }}>{name}</span>
  );
}

function uid() { return Math.random().toString(36).slice(2, 10); }
function toLocalDateStr(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function todayStr() { return toLocalDateStr(new Date()); }
function daysBetween(d1, d2) { return Math.round((new Date(d2) - new Date(d1)) / 86400000); }
function fmtDate(d) { const dt = new Date(d); return `${dt.getMonth() + 1}/${dt.getDate()}`; }
function fmtDateFull(d) { const dt = new Date(d); return `${dt.getFullYear()}/${dt.getMonth() + 1}/${dt.getDate()}`; }
const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"];
function fmtDateWeekday(d) { const dt = new Date(d); return `${dt.getMonth() + 1}/${dt.getDate()}(${WEEKDAY_LABELS[dt.getDay()]})`; }
const WEEKDAY_EN = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
// ヘッダー用：2026.12.12 SAT
function headerDateLabel() {
  const dt = new Date();
  return `${dt.getFullYear()}.${String(dt.getMonth() + 1).padStart(2, "0")}.${String(dt.getDate()).padStart(2, "0")} ${WEEKDAY_EN[dt.getDay()]}`;
}
function sortedLogs(stock) { return [...(stock.logs || [])].sort((a, b) => new Date(a.date) - new Date(b.date)); }
function getMondayOf(dateStr) {
  const d = new Date(dateStr);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return toLocalDateStr(d);
}
function addDaysStr(dateStr, n) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + n);
  return toLocalDateStr(d);
}
function getSundayOf(dateStr) { return addDaysStr(getMondayOf(dateStr), 6); }

// ---- オフライン対応: データキャッシュと未送信キュー（localStorage） ----
const CACHE_KEY = "fsg_cache_v1";
const QUEUE_KEY = "fsg_queue_v1";

function isOffline() { return typeof navigator !== "undefined" && navigator.onLine === false; }
function isNetworkError(err) {
  const msg = String((err && err.message) || err || "");
  return /fetch|network|load failed/i.test(msg);
}
function loadCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.data) return null;
    // 訪問マップ＋フォロー合体前の古いキャッシュにはキーが無いので空配列で補う
    const d = parsed.data;
    parsed.data = {
      ...d,
      visitFarms: Array.isArray(d.visitFarms) ? d.visitFarms : [],
      followTasks: Array.isArray(d.followTasks) ? d.followTasks : [],
      followNotes: Array.isArray(d.followNotes) ? d.followNotes : [],
    };
    return parsed;
  } catch (e) { return null; }
}
function saveCache(dataObj) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), data: dataObj })); } catch (e) { /* 保存失敗は無視 */ }
}
function loadQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) { return []; }
}
function writeQueue(ops) {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(ops)); } catch (e) { /* 保存失敗は無視 */ }
}
function applyOp(dataObj, op) {
  if (!dataObj || !op) return dataObj;
  return {
    ...dataObj,
    stocks: (dataObj.stocks || []).map((s) => {
      if (s.id !== op.stock_id) return s;
      if (op.type === "log") {
        const logs = s.logs || [];
        if (logs.some((l) => l.id === op.tempId)) return s;
        return { ...s, logs: [...logs, { id: op.tempId, stock_id: op.stock_id, date: op.date, remaining: op.remaining }] };
      }
      if (op.type === "planned") return { ...s, planned_deliveries: op.planned_deliveries || [] };
      if (op.type === "manual") return { ...s, use_manual: op.use_manual, manual_daily_usage: op.manual_daily_usage };
      return s;
    }),
  };
}
function applyOps(dataObj, ops) { return (ops || []).reduce((d, op) => applyOp(d, op), dataObj); }
function fmtSavedAt(ms) {
  const dt = new Date(ms);
  return `${dt.getMonth() + 1}月${dt.getDate()}日 ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
}

// ---- 訪問マップ＋フォロー: 牧場とタスクの対応付け ----
// タスクと牧場は customer が 牧場名 または 日報名 に完全一致するときだけ結びつく
function taskMatchesFarm(task, farm) {
  if (!task || !farm || !task.customer) return false;
  return task.customer === farm.name || (!!farm.diary_name && task.customer === farm.diary_name);
}
function isOpenTask(t) { return t && t.status !== "done"; }
// due_date 昇順（null は最後）→ id 昇順
function compareTasksByDue(a, b) {
  const da = a.due_date || null;
  const db = b.due_date || null;
  if (da !== db) {
    if (da == null) return 1;
    if (db == null) return -1;
    return da < db ? -1 : 1;
  }
  return Number(a.id) - Number(b.id);
}
// 牧場に結びつく未完了タスクから follow_text / follow_due を算出
function computeFollowFields(farm, tasks) {
  const open = (tasks || []).filter((t) => isOpenTask(t) && taskMatchesFarm(t, farm)).sort(compareTasksByDue);
  if (open.length === 0) return { follow_text: null, follow_due: null };
  const dues = open.map((t) => t.due_date).filter(Boolean).sort();
  return { follow_text: open.map((t) => t.title).join("／"), follow_due: dues.length > 0 ? dues[0] : null };
}
const TASK_STATUS = [["todo", "未着手"], ["doing", "対応中"], ["done", "完了"]];
const TASK_STATUS_LABEL = { todo: "未着手", doing: "対応中", done: "完了" };
const TASK_STATUS_COLOR = { todo: COLORS.steel, doing: COLORS.amber, done: COLORS.sage };
const FARM_ZONES = ["北十勝", "西十勝", "南十勝", "東十勝", "釧路方面"];
const ZONE_HINTS = [
  [["上士幌", "士幌", "音更", "鹿追", "新得"], "北十勝"],
  [["清水", "帯広", "芽室"], "西十勝"],
  [["幕別", "大樹", "広尾", "更別", "中札内"], "南十勝"],
  [["池田", "足寄", "豊頃", "本別", "浦幌"], "東十勝"],
];
function zoneHintFor(area) {
  const a = String(area || "");
  if (!a) return "";
  for (const [keys, zone] of ZONE_HINTS) if (keys.some((k) => a.includes(k))) return zone;
  return "";
}
function normalizeStages(stages) {
  const arr = Array.isArray(stages) ? stages : [];
  return [0, 1, 2, 3, 4].map((i) => !!arr[i]);
}

function computeDailyUsage(stock) {
  if (stock.use_manual && stock.manual_daily_usage != null && stock.manual_daily_usage > 0) {
    return { value: stock.manual_daily_usage, source: "manual" };
  }
  const logs = sortedLogs(stock);
  const recentRates = [];
  for (let i = logs.length - 1; i >= 1 && recentRates.length < 3; i--) {
    const prev = logs[i - 1];
    const last = logs[i];
    const days = daysBetween(prev.date, last.date);
    const used = prev.remaining - last.remaining;
    if (days > 0 && used >= 0) recentRates.push(used / days);
  }
  if (recentRates.length > 0) {
    return { value: recentRates.reduce((a, b) => a + b, 0) / recentRates.length, source: "calc" };
  }
  if (stock.manual_daily_usage != null && stock.manual_daily_usage > 0) {
    return { value: stock.manual_daily_usage, source: "manual" };
  }
  return { value: null, source: logs.length < 2 ? "none" : "invalid" };
}

function computeDaysLeft(stock) {
  const logs = sortedLogs(stock);
  const latest = logs[logs.length - 1];
  const usage = computeDailyUsage(stock);
  if (!latest || !usage.value || usage.value <= 0) return null;
  return latest.remaining / usage.value;
}

function stockoutDateWithRate(stock, rate) {
  const logs = sortedLogs(stock);
  const latest = logs[logs.length - 1];
  if (!latest || !rate || rate <= 0) return null;
  let remaining = latest.remaining;
  let cursor = latest.date;
  const deliveries = [...(stock.planned_deliveries || [])]
    .filter((d) => d.date > latest.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const d of deliveries) {
    const usedUntilDelivery = rate * daysBetween(cursor, d.date);
    if (usedUntilDelivery >= remaining) {
      const out = new Date(cursor);
      out.setDate(out.getDate() + Math.floor(remaining / rate));
      return toLocalDateStr(out);
    }
    remaining -= usedUntilDelivery;
    remaining += Number(d.quantity) || 0;
    cursor = d.date;
  }
  const out = new Date(cursor);
  out.setDate(out.getDate() + Math.floor(remaining / rate));
  return toLocalDateStr(out);
}

function computeStockoutDate(stock) {
  const usage = computeDailyUsage(stock);
  return stockoutDateWithRate(stock, usage.value);
}

// 直近（最大3区間）で最も減りが速かったペースでの使用量。減る量が増えた場合の早め予測に使う
function computeMaxDailyUsage(stock) {
  if (stock.use_manual && stock.manual_daily_usage != null) return stock.manual_daily_usage;
  const logs = sortedLogs(stock);
  const recentRates = [];
  for (let i = logs.length - 1; i >= 1 && recentRates.length < 3; i--) {
    const days = daysBetween(logs[i - 1].date, logs[i].date);
    const used = logs[i - 1].remaining - logs[i].remaining;
    if (days > 0 && used >= 0) recentRates.push(used / days);
  }
  if (recentRates.length > 0) return Math.max(...recentRates);
  if (stock.manual_daily_usage != null) return stock.manual_daily_usage;
  return null;
}

function computeEarliestStockoutDate(stock) {
  return stockoutDateWithRate(stock, computeMaxDailyUsage(stock));
}

function computeDaysUntilStockout(stockoutDate) {
  if (!stockoutDate) return null;
  return daysBetween(todayStr(), stockoutDate);
}

const USAGE_CHANGE_THRESHOLD = 0.3;
function computeUsageTrend(stock) {
  const logs = sortedLogs(stock);
  const validUsages = [];
  for (let i = logs.length - 1; i >= 1 && validUsages.length < 2; i--) {
    const prev = logs[i - 1];
    const last = logs[i];
    const days = daysBetween(prev.date, last.date);
    const used = prev.remaining - last.remaining;
    if (days > 0 && used >= 0) validUsages.push({ value: used / days });
  }
  if (validUsages.length < 2 || validUsages[1].value <= 0) return { direction: null, changePct: null };
  const [current, previous] = validUsages;
  const changePct = (current.value - previous.value) / previous.value;
  let direction = null;
  if (changePct >= USAGE_CHANGE_THRESHOLD) direction = "up";
  else if (changePct <= -USAGE_CHANGE_THRESHOLD) direction = "down";
  return { direction, changePct, current: current.value, previous: previous.value };
}

function computeMonthlyConsumption(stocksForProduct) {
  const totals = {};
  stocksForProduct.forEach((stock) => {
    const logs = sortedLogs(stock);
    for (let i = 1; i < logs.length; i++) {
      const prev = logs[i - 1];
      const last = logs[i];
      const days = daysBetween(prev.date, last.date);
      const used = prev.remaining - last.remaining;
      if (days > 0 && used >= 0) {
        const month = last.date.slice(0, 7);
        totals[month] = (totals[month] || 0) + used;
      }
    }
  });
  return Object.entries(totals)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, total]) => ({ month, total: Math.round(total * 10) / 10 }));
}

function projectRemainingOnDate(stock, dateStr) {
  const logs = sortedLogs(stock);
  const latest = logs[logs.length - 1];
  if (!latest) return null;
  const usage = computeDailyUsage(stock);
  if (!usage.value) return latest.remaining;
  const daysSince = daysBetween(latest.date, dateStr);
  if (daysSince <= 0) return latest.remaining;
  const delivered = (stock.planned_deliveries || [])
    .filter((d) => d.date > latest.date && d.date < dateStr)
    .reduce((sum, d) => sum + (Number(d.quantity) || 0), 0);
  return Math.max(0, latest.remaining - usage.value * daysSince + delivered);
}

function qtyThresholdFor(product) {
  if (!product) return null;
  if (product.unit === "個") return 2;
  return null;
}

function getStatus(daysLeft) {
  if (daysLeft == null) return "unknown";
  if (daysLeft <= 3) return "critical";
  if (daysLeft <= 7) return "warning";
  return "ok";
}

const STATUS_COLOR = { critical: COLORS.rust, warning: COLORS.amber, ok: COLORS.sage, unknown: COLORS.gray };
const STATUS_LABEL = { critical: "危険", warning: "注意", ok: "正常", unknown: "算出不可" };

function gcalUrl(title, dateStr, details) {
  const d = new Date(dateStr);
  const end = new Date(d);
  end.setDate(end.getDate() + 1);
  const fmt = (dt) => toLocalDateStr(dt).replace(/-/g, "");
  const params = new URLSearchParams({ action: "TEMPLATE", text: title, dates: `${fmt(d)}/${fmt(end)}`, details: details || "" });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function downloadCsv(filename, headers, rows) {
  const escape = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(escape).join(","), ...rows.map((row) => row.map(escape).join(","))];
  const csv = "\uFEFF" + lines.join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadIcs(items) {
  const toIcsDate = (dateStr) => dateStr.replace(/-/g, "");
  let body = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//feed-inventory//JP\r\nCALSCALE:GREGORIAN\r\n";
  items.forEach((it) => {
    const dt = new Date(it.alertDate);
    const end = new Date(dt);
    end.setDate(end.getDate() + 1);
    body += "BEGIN:VEVENT\r\n";
    body += `UID:${uid()}@feed-inventory\r\n`;
    body += `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").split(".")[0]}Z\r\n`;
    body += `DTSTART;VALUE=DATE:${toIcsDate(it.alertDate)}\r\n`;
    body += `DTEND;VALUE=DATE:${toIcsDate(end.toISOString().slice(0, 10))}\r\n`;
    body += `SUMMARY:${it.title}\r\n`;
    body += `DESCRIPTION:${it.details || ""}\r\n`;
    body += "END:VEVENT\r\n";
  });
  body += "END:VCALENDAR\r\n";
  const blob = new Blob([body], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = "inventory-alerts.ics";
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function Gauge_({ daysLeft, status }) {
  const pct = daysLeft == null ? 0 : Math.max(4, Math.min(100, (daysLeft / GAUGE_MAX_DAYS) * 100));
  const color = STATUS_COLOR[status];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 120 }}>
      <div style={{ position: "relative", height: 10, borderRadius: 2, background: "#E3DAC4", border: "1px solid #8A7F6A", overflow: "hidden" }}>
        <div style={{ position: "absolute", inset: 0, width: `${pct}%`, background: color, transition: "width 0.9s ease" }} />
        {[25, 50, 75].map((t) => (<div key={t} style={{ position: "absolute", left: `${t}%`, top: 0, bottom: 0, width: 1, background: "rgba(0,0,0,0.35)" }} />))}
      </div>
      <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 12, color, fontWeight: 600 }}>
        {daysLeft == null ? "残日数 ―" : `残り ${Math.floor(daysLeft)}日`}
      </div>
    </div>
  );
}

function Sparkline({ logs, color, width = 96, height = 26 }) {
  const pts = (logs || []).slice(-12);
  if (pts.length < 2) return null;
  const values = pts.map((l) => Number(l.remaining));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = 2;
  const innerH = height - pad * 2;
  const points = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = max === min ? height / 2 : pad + (1 - (v - min) / (max - min)) * innerH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: "block" }}>
      <polyline points={points} pathLength={100} className="fsg-spark" fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// 0→value を 900ms で easeOut 表示する数字
function CountUp({ value, style, duration = 900 }) {
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    const target = Number(value) || 0;
    let start = null;
    let raf;
    const step = (ts) => {
      if (start === null) start = ts;
      const p = Math.min((ts - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(Math.round(target * eased));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <span style={style}>{display}</span>;
}

// ホームのヒーロー用 半円ゲージ（0〜60日）。針はマウント時に 0日位置から現在値へ振れる
const STOCK_GAUGE_MAX = 60;
function StockGauge({ daysLeft }) {
  const [shown, setShown] = useState(0);
  const target = Math.max(0, Math.min(STOCK_GAUGE_MAX, Number(daysLeft) || 0));
  useEffect(() => {
    const t = setTimeout(() => setShown(target), 40);
    return () => clearTimeout(t);
  }, [target]);
  const W = 240, cx = 120, cy = 124, r = 96;
  const pt = (v, rr) => {
    const a = Math.PI - (v / STOCK_GAUGE_MAX) * Math.PI;
    return [cx + rr * Math.cos(a), cy - rr * Math.sin(a)];
  };
  const arc = (v0, v1, rr) => {
    const [x0, y0] = pt(v0, rr);
    const [x1, y1] = pt(v1, rr);
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${rr} ${rr} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };
  const ticks = [];
  for (let v = 0; v <= STOCK_GAUGE_MAX; v += 5) {
    const major = v % 10 === 0;
    const [x0, y0] = pt(v, r - 10);
    const [x1, y1] = pt(v, r - (major ? 20 : 15));
    ticks.push(<line key={`t${v}`} x1={x0} y1={y0} x2={x1} y2={y1} stroke={COLORS.text} strokeWidth={major ? 1.6 : 1} />);
    if (major) {
      const [lx, ly] = pt(v, r - 31);
      ticks.push(<text key={`l${v}`} x={lx} y={ly} textAnchor="middle" dominantBaseline="middle" fontFamily={MONO} fontSize={10} fill={COLORS.textDim}>{v}</text>);
    }
  }
  const deg = (shown / STOCK_GAUGE_MAX) * 180;
  return (
    <svg width="100%" viewBox={`0 0 ${W} 136`} style={{ display: "block", maxWidth: 300 }} aria-hidden="true">
      <path d={arc(0, 7, r)} stroke={ZONE_COLORS.red} strokeWidth={12} fill="none" />
      <path d={arc(7, 21, r)} stroke={ZONE_COLORS.yellow} strokeWidth={12} fill="none" />
      <path d={arc(21, 60, r)} stroke={ZONE_COLORS.green} strokeWidth={12} fill="none" />
      {ticks}
      <g style={{ transformOrigin: `${cx}px ${cy}px`, transformBox: "view-box", transform: `rotate(${deg}deg)`, transition: "transform 1.4s cubic-bezier(.25,1.4,.35,1)" }}>
        <polygon points={`${cx - r + 14},${cy} ${cx},${cy - 3.5} ${cx + 12},${cy} ${cx},${cy + 3.5}`} fill={COLORS.rust} />
      </g>
      <circle cx={cx} cy={cy} r={7} fill={COLORS.text} />
      <circle cx={cx} cy={cy} r={2.5} fill={COLORS.panel} />
    </svg>
  );
}

// ホーム：最も切迫している在庫の看板
function HomeHero({ stock, farmName, product, onSelect }) {
  const d = Math.floor(stock.daysLeft);
  const over = d < 0;
  const qty = stock.qtyValue != null ? Math.round(stock.qtyValue) : null;
  const action = stock.isSesame && d <= 21 ? "金曜に配送係へ連絡" : d <= 7 ? "要確認" : null;
  const stamp = d <= 21 ? (stock.isSesame ? "要連絡" : "要確認") : null;
  return (
    <div onClick={() => onSelect(stock.id)} style={{ position: "relative", display: "flex", alignItems: "stretch", gap: 12, background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: "14px 12px 14px 16px", cursor: "pointer", overflow: "hidden" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ ...HEAD_FONT, fontSize: 12, letterSpacing: "0.3em", color: COLORS.sage, overflowWrap: "anywhere", paddingRight: stamp ? 76 : 0 }}>最も切迫 ― {farmName} {product.name}</div>
        <div style={{ marginTop: 10 }}>
          <StockGauge daysLeft={d} />
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 14, flexWrap: "wrap", marginTop: 2 }}>
          <div style={{ lineHeight: 1, color: over || d <= 7 ? COLORS.rust : COLORS.text }}>
            <CountUp value={Math.abs(d)} duration={1100} style={{ fontFamily: MONO, fontSize: 72, fontWeight: 800, letterSpacing: "-0.02em" }} />
            <span style={{ fontSize: 16, fontWeight: 800, marginLeft: 4 }}>{over ? "日超過" : "日"}</span>
          </div>
          <div style={{ paddingBottom: 8, display: "flex", flexDirection: "column", gap: 4 }}>
            {qty != null && <div style={{ fontFamily: MONO, fontSize: 13, color: COLORS.textDim }}>残{qty}{product.unit}</div>}
            {action && <div style={{ fontSize: 13, fontWeight: 800, color: COLORS.rust }}>{action}</div>}
          </div>
        </div>
      </div>
      {stamp && (
        <div style={{ position: "absolute", top: 34, right: 52, width: 70, height: 70, border: `3px solid ${COLORS.rust}`, borderRadius: "50%", transform: "rotate(-12deg)", opacity: 0.88, display: "flex", alignItems: "center", justifyContent: "center", color: COLORS.rust, ...HEAD_FONT, fontSize: 15, letterSpacing: "0.05em", pointerEvents: "none" }}>
          {stamp}
        </div>
      )}
      <div style={{ writingMode: "vertical-rl", letterSpacing: "0.5em", ...HEAD_FONT, fontSize: 12, color: COLORS.text, borderRight: `2px solid ${COLORS.text}`, paddingRight: 6, flexShrink: 0 }}>今日の要点</div>
    </div>
  );
}

// ホーム：残日数の小さい順に最大5件の残量バー
function HomeStockBars({ stocks, farmName, productInfo, onSelect }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 40);
    return () => clearTimeout(t);
  }, []);
  if (stocks.length === 0) return null;
  return (
    <div>
      <div style={{ ...HEAD_FONT, fontSize: 14, letterSpacing: "0.35em", paddingBottom: 6, borderBottom: `2px solid ${COLORS.text}`, marginBottom: 4 }}>在庫の残量</div>
      {stocks.map((s) => {
        const p = productInfo(s.productId);
        const ratio = Math.min(1, Math.max(0.04, s.daysLeft / STOCK_GAUGE_MAX));
        const qty = s.qtyValue != null ? Math.round(s.qtyValue) : null;
        return (
          <div key={s.id} onClick={() => onSelect(s.id)} style={{ padding: "9px 0", borderBottom: `1px solid ${COLORS.border}`, cursor: "pointer" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 13, minWidth: 0, overflowWrap: "anywhere" }}>{farmName(s.farmId)} {p.name}</div>
              {qty != null && <div style={{ fontFamily: MONO, fontSize: 12, flexShrink: 0 }}>残{qty}{p.unit}</div>}
            </div>
            <div style={{ position: "relative", height: 10, marginTop: 5, border: "1px solid #8A7F6A", background: "#E3DAC4" }}>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: mounted ? `${ratio * 100}%` : "0%", background: zoneColor(s.daysLeft), transition: "width 1.2s ease" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TrendBadge({ trend }) {
  if (!trend || !trend.direction) return null;
  const isUp = trend.direction === "up";
  const color = isUp ? COLORS.steel : COLORS.rust;
  const label = isUp ? "使用量急増" : "使用量急減";
  const Icon = isUp ? TrendingUp : TrendingDown;
  const pct = Math.round(Math.abs(trend.changePct) * 100);
  return (
    <span title={`前回比 ${isUp ? "+" : "-"}${pct}%`} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, fontWeight: 600, padding: "2px 6px", borderRadius: 3, border: `1px solid ${color}88`, color, background: `${color}14`, whiteSpace: "nowrap" }}>
      <Icon size={11} /> {label}
    </span>
  );
}

function QtyAlertBadge({ qtyValue, unit }) {
  const color = COLORS.rust;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, fontWeight: 600, padding: "2px 6px", borderRadius: 3, border: `1px solid ${color}88`, color, background: `${color}14`, whiteSpace: "nowrap" }}>
      在庫わずか 残り約{Math.round(qtyValue)}{unit}
    </span>
  );
}

// 配達曜日パターン（売上日報の配達実績から集計）。JSONの曜日番号は月=0、WEEKDAY_LABELS は日=0 なので +1 して引く。
const DELIVERY_BASIS_LABEL = { sesame: "セサミ実績", all: "納品実績", region: "地域の実績" };
function DeliveryWeekdayChips({ name }) {
  const entry = name ? deliveryWeekdays[name] : null;
  if (!entry || !Array.isArray(entry.days) || entry.days.length === 0) return null;
  const color = COLORS.sage;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap", verticalAlign: "middle" }}>
      <span style={{ fontSize: 10, color: COLORS.textDim, whiteSpace: "nowrap" }}>配達曜日</span>
      {entry.days.map((d) => (
        <span key={d} style={{ display: "inline-flex", alignItems: "center", fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, fontWeight: 600, padding: "2px 6px", borderRadius: 3, border: `1px solid ${color}88`, color, background: `${color}14`, whiteSpace: "nowrap" }}>
          {WEEKDAY_LABELS[(d + 1) % 7]}
        </span>
      ))}
      {DELIVERY_BASIS_LABEL[entry.basis] && <span style={{ fontSize: 9, color: COLORS.textDim, whiteSpace: "nowrap" }}>{DELIVERY_BASIS_LABEL[entry.basis]}</span>}
    </span>
  );
}

// セサミは「金曜連絡→翌週配送」運用のため、残量kgではなく切れるまでの日数でアラート（21日以内）
function SesameAlertBadge({ daysLeft }) {
  const color = COLORS.rust;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, fontWeight: 600, padding: "2px 6px", borderRadius: 3, border: `1px solid ${color}88`, color, background: `${color}14`, whiteSpace: "nowrap" }}>
      セサミ要確認 あと{Math.max(0, Math.floor(daysLeft))}日
    </span>
  );
}

function StatusBadge({ status }) {
  const color = STATUS_COLOR[status];
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, fontWeight: 600, padding: "3px 8px", borderRadius: 3, border: `1px solid ${color}`, color, background: `${color}1A`, textTransform: "uppercase" }}>
      <span style={{ width: 6, height: 6, borderRadius: "50%", background: color }} />{STATUS_LABEL[status]}
    </span>
  );
}

function Btn({ children, onClick, variant = "default", style, ...rest }) {
  const variants = {
    default: { background: COLORS.panelAlt, color: COLORS.text, border: `1px solid ${COLORS.border}` },
    primary: { background: COLORS.sage, color: "#fff", border: `1px solid ${COLORS.sage}` },
    danger: { background: COLORS.rust, color: "#fff", border: `1px solid ${COLORS.rust}` },
    ghost: { background: "transparent", color: COLORS.text, border: `1px solid ${COLORS.text}` },
  };
  return (
    <button onClick={onClick} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontFamily: "'IBM Plex Sans JP', sans-serif", fontSize: 13, fontWeight: 500, padding: "7px 12px", borderRadius: 4, cursor: "pointer", ...variants[variant], ...style }} {...rest}>
      {children}
    </button>
  );
}

function Field({ label, children }) {
  return (<label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: COLORS.textDim }}>{label}{children}</label>);
}

const inputStyle = { background: "#FFFDF6", border: `1px solid ${COLORS.border}`, borderRadius: 4, padding: "7px 9px", color: COLORS.text, fontSize: 13, fontFamily: "'IBM Plex Sans JP', sans-serif", outline: "none" };

function Panel({ title, children }) {
  return (
    <div style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: 16 }}>
      <div style={{ ...HEAD_FONT, fontSize: 13, letterSpacing: "0.12em", color: COLORS.text, marginBottom: 12, paddingBottom: 6, borderBottom: `1px solid ${COLORS.border}` }}>{title}</div>
      {children}
    </div>
  );
}

function Empty({ text }) { return (<div style={{ color: COLORS.textDim, fontSize: 13, padding: "16px 0", fontStyle: "italic" }}>{text}</div>); }

function StatCard({ label, value, color }) {
  return (
    <div style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: "14px 16px", flex: 1, minWidth: 130 }}>
      <div style={{ fontSize: 11, color: COLORS.textDim, textTransform: "uppercase" }}>{label}</div>
      <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 26, fontWeight: 600, color: color || COLORS.text, marginTop: 4 }}>{value}</div>
    </div>
  );
}

function VisitDateCell({ farm, onUpdateVisitDate, stockoutDate }) {
  const [editing, setEditing] = useState(false);
  if (!farm) return null;
  const date = farm.next_visit_date || "";

  if (editing) {
    return (
      <input type="date" autoFocus value={date} onChange={(e) => onUpdateVisitDate(farm.id, e.target.value)} onBlur={() => setEditing(false)} style={{ ...inputStyle, width: "100%", fontSize: 12 }} />
    );
  }
  if (!date) {
    return (
      <button onClick={() => setEditing(true)} style={{ display: "flex", alignItems: "center", gap: 4, width: "100%", background: "transparent", border: `1px dashed ${COLORS.border}`, borderRadius: 4, color: COLORS.textDim, fontSize: 11, padding: "5px 8px", cursor: "pointer" }}>
        <CalendarCheck size={12} /> 訪問日を設定
      </button>
    );
  }
  const daysUntil = daysBetween(todayStr(), date);
  let color = COLORS.sage;
  let label;
  if (daysUntil < 0) { color = COLORS.rust; label = `予定より${Math.abs(daysUntil)}日超過`; }
  else if (daysUntil === 0) { color = COLORS.amber; label = "本日訪問予定"; }
  else if (daysUntil <= 2) { color = COLORS.amber; label = `${daysUntil}日後に訪問`; }
  else { label = `${daysUntil}日後に訪問`; }
  const mismatch = stockoutDate && stockoutDate < date;
  return (
    <button onClick={() => setEditing(true)} title="クリックして訪問予定日を変更" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2, width: "100%", background: `${color}14`, border: `1px solid ${color}77`, borderRadius: 4, color, fontSize: 11, padding: "5px 8px", cursor: "pointer", fontWeight: 600 }}>
      <span style={{ display: "flex", alignItems: "center", gap: 4 }}><CalendarCheck size={12} /> {fmtDateFull(date)}</span>
      <span style={{ fontWeight: 400 }}>{label}</span>
      {mismatch && <span style={{ color: COLORS.rust, fontWeight: 600 }}>⚠ 訪問前に在庫切れの見込み</span>}
    </button>
  );
}

function LockScreen({ onUnlock }) {
  const [input, setInput] = useState("");
  const [failed, setFailed] = useState(false);
  const submit = () => {
    if (input === APP_PASSCODE) {
      sessionStorage.setItem("fsg_unlocked", "1");
      onUnlock();
    } else {
      setFailed(true);
    }
  };
  return (
    <div style={{ fontFamily: "'IBM Plex Sans JP', sans-serif", ...PAPER_BG, color: COLORS.text, minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderTop: `3px double ${COLORS.text}`, borderRadius: 6, padding: 24, width: "100%", maxWidth: 340 }}>
        <img src={LOGO_DARK_DATA_URI} alt="FEED STOCK GAUGE" style={{ display: "block", width: 240, maxWidth: "100%", height: "auto", margin: "0 auto 16px" }} />
        <div style={{ ...HEAD_FONT, fontSize: 17, letterSpacing: "0.14em" }}>FEED STOCK GAUGE</div>
        <div style={{ fontSize: 12, color: COLORS.textDim, marginTop: 4, marginBottom: 16 }}>パスコードを入力してください</div>
        <input type="password" value={input} onChange={(e) => { setInput(e.target.value); setFailed(false); }} onKeyDown={(e) => { if (e.key === "Enter") submit(); }} style={{ ...inputStyle, width: "100%", boxSizing: "border-box" }} placeholder="パスコード" autoFocus />
        {failed && <div style={{ fontSize: 12, color: COLORS.rust, marginTop: 8 }}>パスコードが違います</div>}
        <Btn variant="primary" onClick={submit} style={{ marginTop: 14, width: "100%", justifyContent: "center" }}>開く</Btn>
      </div>
    </div>
  );
}

export default function App() {
  const [data, setData] = useState({ farms: [], products: [], stocks: [], visitFarms: [], followTasks: [], followNotes: [] });
  // マップ→フォロータブへ「フォローを追加」でタスクフォーム初期値を受け渡す
  const [followDraft, setFollowDraft] = useState(null);
  // 優先順位マトリクス（priority_tasks）は refresh とは独立に取得する
  const [priorityTasks, setPriorityTasks] = useState([]);
  const [priorityLoadFailed, setPriorityLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("home");
  const [selectedStockId, setSelectedStockId] = useState(null);
  const [history, setHistory] = useState([]);
  const navigateTo = (nextTab, nextStockId = null) => {
    if (nextTab === tab && nextStockId === selectedStockId) return;
    setHistory((h) => [...h.slice(-19), { tab, selectedStockId }]);
    setTab(nextTab);
    setSelectedStockId(nextStockId);
  };
  const goBack = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory(history.slice(0, -1));
    setTab(prev.tab);
    setSelectedStockId(prev.selectedStockId);
  };
  const [leadDays, setLeadDays] = useState(3);
  const [filterStatus, setFilterStatus] = useState("all");
  const [error, setError] = useState(null);
  const [unlocked, setUnlocked] = useState(() => typeof window !== "undefined" && sessionStorage.getItem("fsg_unlocked") === "1");

  // ---- オフライン対応の状態 ----
  const [netOnline, setNetOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  const [cacheSavedAt, setCacheSavedAt] = useState(null);
  const [pendingOps, setPendingOps] = useState([]);
  const pendingOpsRef = useRef([]);
  const flushingRef = useRef(false);
  const flushQueueRef = useRef(null);
  const cacheModeRef = useRef(false);
  // セサミ納品予定の自動反映
  const autoApplySesameRef = useRef(null);
  const autoSesameRunningRef = useRef(false);
  const [sesameNotice, setSesameNotice] = useState(null);

  // state・ref・localStorage を常に一致させる
  const saveQueue = useCallback((ops) => {
    pendingOpsRef.current = ops;
    setPendingOps(ops);
    writeQueue(ops);
  }, []);
  const enqueue = useCallback((...ops) => {
    saveQueue([...pendingOpsRef.current, ...ops]);
  }, [saveQueue]);

  // 起動時に未送信キューを復元（refresh より先に実行される）
  useEffect(() => {
    const q = loadQueue();
    pendingOpsRef.current = q;
    setPendingOps(q);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    let freshForAuto = null;
    try {
      const [farmsRes, productsRes, stocksRes, visitFarmsRes, followTasksRes, followNotesRes] = await Promise.all([
        supabase.from("farms").select("*").order("region").order("order_num"),
        supabase.from("products").select("*").order("name"),
        supabase.from("stocks").select("*, logs(*)"),
        supabase.from("visit_farms").select("*").order("id"),
        supabase.from("follow_tasks").select("*").order("id"),
        supabase.from("follow_notes").select("*").order("id"),
      ]);
      if (farmsRes.error) throw farmsRes.error;
      if (productsRes.error) throw productsRes.error;
      if (stocksRes.error) throw stocksRes.error;
      if (visitFarmsRes.error) throw visitFarmsRes.error;
      if (followTasksRes.error) throw followTasksRes.error;
      if (followNotesRes.error) throw followNotesRes.error;
      const fresh = {
        farms: farmsRes.data || [],
        products: productsRes.data || [],
        stocks: (stocksRes.data || []).map((s) => ({ ...s, planned_deliveries: s.planned_deliveries || [] })),
        visitFarms: visitFarmsRes.data || [],
        followTasks: followTasksRes.data || [],
        followNotes: followNotesRes.data || [],
      };
      saveCache(fresh);
      setData(pendingOpsRef.current.length > 0 ? applyOps(fresh, pendingOpsRef.current) : fresh);
      cacheModeRef.current = false;
      setCacheSavedAt(null);
      setError(null);
      if (pendingOpsRef.current.length > 0 && !flushingRef.current && flushQueueRef.current) {
        flushQueueRef.current();
      } else if (pendingOpsRef.current.length === 0) {
        freshForAuto = fresh;
      }
    } catch (e) {
      const cached = loadCache();
      if (cached) {
        setData(applyOps(cached.data, pendingOpsRef.current));
        cacheModeRef.current = true;
        setCacheSavedAt(cached.savedAt || Date.now());
        setError(null);
      } else {
        setError("データ取得エラー: " + e.message);
      }
    }
    setLoading(false);
    // セサミ納品予定の自動反映（オンラインで最新データを取得でき、未送信キューが空のときだけ）
    if (freshForAuto && autoApplySesameRef.current) await autoApplySesameRef.current(freshForAuto);
  }, []);

  const flushQueue = useCallback(async () => {
    if (flushingRef.current) return;
    if (isOffline()) return;
    if (pendingOpsRef.current.length === 0) return;
    flushingRef.current = true;
    let allOk = true;
    try {
      while (pendingOpsRef.current.length > 0) {
        const op = pendingOpsRef.current[0];
        let res;
        try {
          if (op.type === "log") {
            res = await supabase.from("logs").insert({ stock_id: op.stock_id, date: op.date, remaining: Number(op.remaining) });
          } else if (op.type === "planned") {
            res = await supabase.from("stocks").update({ planned_deliveries: op.planned_deliveries }).eq("id", op.stock_id);
          } else if (op.type === "manual") {
            res = await supabase.from("stocks").update({ use_manual: op.use_manual, manual_daily_usage: op.manual_daily_usage }).eq("id", op.stock_id);
          } else {
            res = { error: null }; // 不明なオプは破棄
          }
        } catch (e) {
          res = { error: e };
        }
        if (res && res.error) { allOk = false; break; }
        // 送信中にキューが変化しても、送信済みのオプだけを取り除く
        saveQueue(pendingOpsRef.current.filter((o) => o !== op));
      }
    } finally {
      flushingRef.current = false;
    }
    if (allOk) await refresh();
  }, [refresh, saveQueue]);
  flushQueueRef.current = flushQueue;

  useEffect(() => { refresh(); }, [refresh]);

  // ---- 優先順位マトリクス: priority_tasks の取得（refresh とは独立。失敗しても他の画面に影響させない） ----
  const fetchPriorityTasks = useCallback(async () => {
    try {
      const { data: rows, error: err } = await supabase.from("priority_tasks").select("*").order("id");
      if (err) throw err;
      setPriorityTasks(rows || []);
      setPriorityLoadFailed(false);
    } catch (e) {
      setPriorityTasks([]);
      setPriorityLoadFailed(true);
    }
  }, []);
  // マウント時と「優先」タブを開いたときに読み直す
  useEffect(() => { fetchPriorityTasks(); }, [fetchPriorityTasks]);
  useEffect(() => { if (tab === "priority") fetchPriorityTasks(); }, [tab, fetchPriorityTasks]);

  // ネットワーク状態の監視。復帰時に未送信キューを送信（なければキャッシュ表示を解除するため再取得）
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOnline = () => {
      setNetOnline(true);
      if (pendingOpsRef.current.length > 0) flushQueueRef.current && flushQueueRef.current();
      else if (cacheModeRef.current) refresh();
    };
    const handleOffline = () => setNetOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [refresh]);

  // Service Worker 登録（失敗は握りつぶす）
  useEffect(() => {
    try {
      if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    } catch (e) { /* noop */ }
  }, []);

  const farmName = (id) => data.farms.find((f) => f.id === id)?.name || "?";
  const productInfo = (id) => data.products.find((p) => p.id === id) || { name: "?", unit: "" };

  const enrichedStocks = useMemo(() => {
    return data.stocks.map((s) => {
      const usage = computeDailyUsage(s);
      const stockoutDate = computeStockoutDate(s);
      const earliestStockoutDate = computeEarliestStockoutDate(s);
      const daysLeft = computeDaysUntilStockout(stockoutDate);
      const status = getStatus(daysLeft);
      const logs = sortedLogs(s);
      const latest = logs[logs.length - 1];
      const projectedRemaining = projectRemainingOnDate(s, todayStr());
      const trend = computeUsageTrend(s);
      const product = data.products.find((p) => p.id === s.product_id);
      const qtyThreshold = qtyThresholdFor(product);
      const qtyValue = projectedRemaining != null ? projectedRemaining : (latest?.remaining ?? null);
      // 個数商品：今の残数ではなく「14日後の予想残量（予定納品込み）が2個以下」でアラート。持って行く頃に0個になるのを防ぐバッファ
      const projected14 = qtyThreshold != null ? projectRemainingOnDate(s, addDaysStr(todayStr(), 14)) : null;
      const qtyAlert = qtyThreshold != null && projected14 != null && projected14 <= qtyThreshold;
      // セサミ：金曜連絡→翌週配送の最大14日＋使用量変動バッファ7日 = 21日以内でアラート
      const isSesame = ((product && product.name) || "").includes("セサミ");
      const sesameAlert = isSesame && daysLeft != null && daysLeft <= 21;
      return { ...s, farmId: s.farm_id, productId: s.product_id, daysLeft, status, usage, stockoutDate, earliestStockoutDate, latest, projectedRemaining, trend, qtyThreshold, qtyValue, qtyAlert, isSesame, sesameAlert };
    });
  }, [data.stocks, data.products]);

  const sortedByUrgency = useMemo(() => {
    const rank = { critical: 0, warning: 1, unknown: 2, ok: 3 };
    const rankOf = (s) => (s.qtyAlert || s.sesameAlert ? Math.min(rank[s.status], rank.warning) : rank[s.status]);
    return [...enrichedStocks].sort((a, b) => {
      if (rankOf(a) !== rankOf(b)) return rankOf(a) - rankOf(b);
      if (a.daysLeft == null) return 1;
      if (b.daysLeft == null) return -1;
      return a.daysLeft - b.daysLeft;
    });
  }, [enrichedStocks]);

  const alertItems = useMemo(() => sortedByUrgency.filter((s) => (s.daysLeft != null && s.daysLeft <= leadDays + 7) || s.qtyAlert || s.sesameAlert), [sortedByUrgency, leadDays]);

  // 訪問先（visit_farms）ごとの派生情報: 未完了タスク・在庫アラート・フォロー有無
  const visitFarmInfo = useMemo(() => {
    const invFarmNameById = new Map((data.farms || []).map((f) => [f.id, f.name]));
    const productById = new Map((data.products || []).map((p) => [p.id, p]));
    const alertsByFarmName = new Map();
    enrichedStocks.forEach((s) => {
      if (!(s.status === "critical" || s.status === "warning" || s.qtyAlert || s.sesameAlert)) return;
      const fname = invFarmNameById.get(s.farmId);
      if (!fname) return;
      const p = productById.get(s.productId) || { name: "?", unit: "" };
      let text;
      if (s.qtyAlert && s.qtyValue != null) text = `${p.name} 残り約${Math.round(s.qtyValue)}${p.unit || ""}`;
      else if (s.daysLeft != null) text = s.daysLeft <= 0 ? `${p.name} 在庫切れの見込み` : `${p.name} あと${Math.floor(s.daysLeft)}日`;
      else text = p.name;
      if (!alertsByFarmName.has(fname)) alertsByFarmName.set(fname, []);
      alertsByFarmName.get(fname).push({ id: s.id, text, status: s.status, qtyAlert: s.qtyAlert, sesameAlert: s.sesameAlert });
    });
    const info = new Map();
    (data.visitFarms || []).forEach((vf) => {
      const openTasks = (data.followTasks || []).filter((t) => isOpenTask(t) && taskMatchesFarm(t, vf)).sort(compareTasksByDue);
      const stockAlerts = [...(alertsByFarmName.get(vf.name) || []), ...(vf.diary_name && vf.diary_name !== vf.name ? alertsByFarmName.get(vf.diary_name) || [] : [])];
      const hasFollow = openTasks.length > 0 || !!(vf.follow_text && String(vf.follow_text).trim());
      info.set(vf.id, { openTasks, stockAlerts, hasFollow });
    });
    return info;
  }, [data.visitFarms, data.followTasks, data.farms, data.products, enrichedStocks]);

  if (loading && data.farms.length === 0 && data.products.length === 0) {
    return <div style={{ minHeight: "100vh", background: COLORS.bg, color: COLORS.textDim, display: "flex", alignItems: "center", justifyContent: "center" }}>読み込み中...</div>;
  }

  // ---- Actions ----
  // オンライン専用の操作のガード
  const requireOnline = () => {
    if (isOffline()) { setError("この操作はオンラインのときのみ可能です"); return false; }
    return true;
  };
  const newTempId = () => `tmp-${Date.now().toString(36)}-${uid()}`;

  const addFarm = async (name, note = "", region = "") => {
    if (!requireOnline()) return;
    if (!name.trim()) return;
    const regionKey = region.trim();
    const maxOrder = data.farms.filter((f) => (f.region || "") === regionKey).reduce((m, f) => Math.max(m, f.order_num ?? 0), -1);
    const { error: err } = await supabase.from("farms").insert({ name: name.trim(), note: note.trim(), region: regionKey, order_num: maxOrder + 1 });
    if (err) { setError("農家の追加に失敗: " + err.message); return; }
    setError(null);
    await refresh();
  };

  const addFarmsBulk = async (list) => {
    if (!requireOnline()) return;
    let added = 0, updated = 0;
    const orderCounters = {};
    data.farms.forEach((f) => { const r = f.region || ""; orderCounters[r] = Math.max(orderCounters[r] ?? -1, f.order_num ?? 0); });
    for (const item of list) {
      const name = (item.name || "").trim();
      if (!name) continue;
      const note = (item.note || "").trim();
      const region = (item.region || "").trim();
      const existing = data.farms.find((f) => f.name.trim().toLowerCase() === name.toLowerCase());
      if (existing) {
        const patch = {};
        if (note && note !== existing.note) patch.note = note;
        if (region && region !== existing.region) patch.region = region;
        if (Object.keys(patch).length > 0) {
          const { error: err } = await supabase.from("farms").update(patch).eq("id", existing.id);
          if (err) { setError("農家の更新に失敗: " + err.message); continue; }
          updated++;
        }
        continue;
      }
      orderCounters[region] = (orderCounters[region] ?? -1) + 1;
      const { error: err } = await supabase.from("farms").insert({ name, note, region, order_num: orderCounters[region] });
      if (err) { setError("農家の追加に失敗: " + err.message); continue; }
      added++;
    }
    await refresh();
    return { added, updated, skipped: list.length - added - updated };
  };

  // 農家を並び替える。newRegionが現在と異なる地域の場合は地域も変更する。
  const moveFarm = async (farmId, newRegion, insertBeforeId) => {
    if (!requireOnline()) return;
    const regionFarms = data.farms
      .filter((f) => f.id !== farmId && (f.region || "") === newRegion)
      .sort((a, b) => (a.order_num ?? 0) - (b.order_num ?? 0));
    const ids = regionFarms.map((f) => f.id);
    const insertAt = insertBeforeId ? ids.indexOf(insertBeforeId) : -1;
    ids.splice(insertAt === -1 ? ids.length : insertAt, 0, farmId);
    const updates = ids.map((id, idx) => {
      if (id === farmId) return supabase.from("farms").update({ region: newRegion, order_num: idx }).eq("id", id);
      return supabase.from("farms").update({ order_num: idx }).eq("id", id);
    });
    const results = await Promise.all(updates);
    const err = results.find((r) => r.error)?.error;
    if (err) { setError("並び替えに失敗: " + err.message); return; }
    setError(null);
    await refresh();
  };

  const deleteFarm = async (id) => {
    if (!requireOnline()) return;
    const { error: err } = await supabase.from("farms").delete().eq("id", id);
    if (err) { setError("削除に失敗: " + err.message); return; }
    setError(null);
    if (selectedStockId) setSelectedStockId(null);
    await refresh();
  };

  const updateFarmVisitDate = async (farmId, date) => {
    if (!requireOnline()) return;
    const { error: err } = await supabase.from("farms").update({ next_visit_date: date || null }).eq("id", farmId);
    if (err) { setError("訪問予定日の更新に失敗: " + err.message); return; }
    setError(null);
    await refresh();
  };

  const addProduct = async (name, unit) => {
    if (!requireOnline()) return;
    if (!name.trim()) return;
    const { error: err } = await supabase.from("products").insert({ name: name.trim(), unit: unit.trim() || "個" });
    if (err) { setError("商品の追加に失敗: " + err.message); return; }
    setError(null);
    await refresh();
  };
  const deleteProduct = async (id) => {
    if (!requireOnline()) return;
    const { error: err } = await supabase.from("products").delete().eq("id", id);
    if (err) { setError("削除に失敗: " + err.message); return; }
    setError(null);
    await refresh();
  };

  const addStock = async (farmIdVal, productId, initialRemaining, initialDate) => {
    if (!requireOnline()) return;
    if (!farmIdVal || !productId) return;
    const { data: inserted, error } = await supabase.from("stocks").insert({ farm_id: farmIdVal, product_id: productId }).select().single();
    if (error) { setError("商品の割当に失敗: " + error.message); await refresh(); return; }
    setError(null);
    if (initialRemaining !== "" && initialRemaining != null) {
      const { error: logErr } = await supabase.from("logs").insert({ stock_id: inserted.id, date: initialDate || todayStr(), remaining: Number(initialRemaining) });
      if (logErr) setError("初期残数の記録に失敗: " + logErr.message);
    }
    await refresh();
  };
  const deleteStock = async (id) => {
    if (!requireOnline()) return;
    const { error: err } = await supabase.from("stocks").delete().eq("id", id);
    if (err) { setError("削除に失敗: " + err.message); return; }
    setError(null);
    if (selectedStockId === id) {
      setSelectedStockId(null);
      setTab("home");
      setHistory((h) => h.filter((s) => s.selectedStockId !== id));
    }
    await refresh();
  };

  const addLog = async (stockId, date, remaining) => {
    const queueLog = () => {
      const op = { type: "log", stock_id: stockId, date, remaining: Number(remaining), tempId: newTempId() };
      enqueue(op);
      setData((d) => applyOp(d, op));
    };
    if (isOffline()) { queueLog(); return; }
    let err;
    try {
      ({ error: err } = await supabase.from("logs").insert({ stock_id: stockId, date, remaining: Number(remaining) }));
    } catch (e) { err = e; }
    if (err && isNetworkError(err)) { queueLog(); return; }
    if (err) { setError("記録の追加に失敗: " + err.message); return; }
    setError(null);
    await refresh();
  };
  const deleteLog = async (logId) => {
    if (typeof logId === "string" && logId.startsWith("tmp-")) {
      // 未送信の楽観ログ: キューと表示から取り除くだけ（サーバーへは送らない）
      saveQueue(pendingOpsRef.current.filter((o) => !(o.type === "log" && o.tempId === logId)));
      setData((d) => ({ ...d, stocks: d.stocks.map((s) => ({ ...s, logs: (s.logs || []).filter((l) => l.id !== logId) })) }));
      return;
    }
    if (!requireOnline()) return;
    const { error: err } = await supabase.from("logs").delete().eq("id", logId);
    if (err) { setError("削除に失敗: " + err.message); return; }
    setError(null);
    await refresh();
  };
  const updateManual = async (stockId, useManual, manualDailyUsage) => {
    if (isOffline()) {
      const op = { type: "manual", stock_id: stockId, use_manual: useManual, manual_daily_usage: manualDailyUsage };
      enqueue(op);
      setData((d) => applyOp(d, op));
      return;
    }
    const { error: err } = await supabase.from("stocks").update({ use_manual: useManual, manual_daily_usage: manualDailyUsage }).eq("id", stockId);
    if (err) { setError("設定の保存に失敗: " + err.message); return; }
    setError(null);
    await refresh();
  };

  const addPlannedDelivery = async (stockId, date, quantity) => {
    if (!date || quantity === "" || isNaN(Number(quantity))) return;
    const stock = data.stocks.find((s) => s.id === stockId);
    if (!stock) return;
    const next = [...(stock.planned_deliveries || []), { id: uid(), date, quantity: Number(quantity) }];
    if (isOffline()) {
      const op = { type: "planned", stock_id: stockId, planned_deliveries: next };
      enqueue(op);
      setData((d) => applyOp(d, op));
      return;
    }
    const { error: err } = await supabase.from("stocks").update({ planned_deliveries: next }).eq("id", stockId);
    if (err) { setError("納品予定の追加に失敗: " + err.message); return; }
    setError(null);
    await refresh();
  };
  const deletePlannedDelivery = async (stockId, deliveryId) => {
    const stock = data.stocks.find((s) => s.id === stockId);
    if (!stock) return;
    const next = (stock.planned_deliveries || []).filter((d) => d.id !== deliveryId);
    if (isOffline()) {
      const op = { type: "planned", stock_id: stockId, planned_deliveries: next };
      enqueue(op);
      setData((d) => applyOp(d, op));
      return;
    }
    const { error: err } = await supabase.from("stocks").update({ planned_deliveries: next }).eq("id", stockId);
    if (err) { setError("納品予定の削除に失敗: " + err.message); return; }
    setError(null);
    await refresh();
  };
  const fulfillPlannedDelivery = async (stockId, deliveryId, actualRemaining) => {
    if (actualRemaining === "" || isNaN(Number(actualRemaining))) return;
    const stock = data.stocks.find((s) => s.id === stockId);
    if (!stock) return;
    const delivery = (stock.planned_deliveries || []).find((d) => d.id === deliveryId);
    if (!delivery) return;
    const nextDeliveries = stock.planned_deliveries.filter((d) => d.id !== deliveryId);
    const logOp = { type: "log", stock_id: stockId, date: delivery.date, remaining: Number(actualRemaining), tempId: newTempId() };
    const plannedOp = { type: "planned", stock_id: stockId, planned_deliveries: nextDeliveries };
    const queueBoth = () => {
      enqueue(logOp, plannedOp);
      setData((d) => applyOps(d, [logOp, plannedOp]));
    };
    if (isOffline()) { queueBoth(); return; }
    let logErr;
    try {
      ({ error: logErr } = await supabase.from("logs").insert({ stock_id: stockId, date: delivery.date, remaining: Number(actualRemaining) }));
    } catch (e) { logErr = e; }
    if (logErr && isNetworkError(logErr)) { queueBoth(); return; }
    if (logErr) { setError("記録の追加に失敗: " + logErr.message); return; }
    let updErr;
    try {
      ({ error: updErr } = await supabase.from("stocks").update({ planned_deliveries: nextDeliveries }).eq("id", stockId));
    } catch (e) { updErr = e; }
    if (updErr && isNetworkError(updErr)) {
      // ログは送信済みなので、納品予定の更新だけをキューに積む（ログは表示のみ反映）
      enqueue(plannedOp);
      setData((d) => applyOps(d, [logOp, plannedOp]));
      return;
    }
    if (updErr) { setError("納品予定の更新に失敗: " + updErr.message); return; }
    setError(null);
    await refresh();
  };

  // ---- セサミ納品予定の自動反映：予定日が今日以前の予定をログに変換し、予定から外す ----
  const autoApplySesameDeliveries = async (fresh) => {
    if (autoSesameRunningRef.current) return;
    if (pendingOpsRef.current.length > 0) return;
    if (cacheModeRef.current || isOffline()) return;
    autoSesameRunningRef.current = true;
    const today = todayStr();
    const appliedAll = [];
    let supersededAll = 0;
    let errMsg = null;
    let changed = false;
    try {
      const farmNameOf = (id) => (fresh.farms || []).find((f) => f.id === id)?.name || "?";
      const cmpId = (a, b) => {
        if (typeof a.id === "number" && typeof b.id === "number") return a.id - b.id;
        return String(a.id).localeCompare(String(b.id));
      };
      for (const stock of fresh.stocks || []) {
        const product = (fresh.products || []).find((p) => p.id === stock.product_id);
        const isSesame = ((product && product.name) || "").includes("セサミ");
        if (!isSesame) continue;
        const due = (stock.planned_deliveries || [])
          .filter((d) => d && d.date && d.date <= today)
          .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : cmpId(a, b)));
        if (due.length === 0) continue;
        const originalLogs = sortedLogs(stock);
        const working = { ...stock, logs: [...originalLogs], planned_deliveries: [...(stock.planned_deliveries || [])] };
        const toInsert = [];
        const applied = [];
        let superseded = 0;
        for (const d of due) {
          const hasActual = originalLogs.some((l) => String(l.date).slice(0, 10) >= d.date);
          if (hasActual) {
            working.planned_deliveries = working.planned_deliveries.filter((x) => x !== d);
            superseded += 1;
            continue;
          }
          const proj = projectRemainingOnDate(working, d.date);
          const remaining = Math.round((proj ?? 0) + (Number(d.quantity) || 0));
          toInsert.push({ stock_id: stock.id, date: d.date, remaining });
          working.logs = [...working.logs, { date: d.date, remaining }];
          working.planned_deliveries = working.planned_deliveries.filter((x) => x !== d);
          applied.push({ farm: farmNameOf(stock.farm_id), quantity: Number(d.quantity) || 0, date: d.date });
        }
        if (toInsert.length > 0) {
          let logErr;
          try {
            ({ error: logErr } = await supabase.from("logs").insert(toInsert));
          } catch (e) { logErr = e; }
          if (logErr) { errMsg = "セサミ納品予定の自動反映に失敗: " + logErr.message; continue; }
        }
        const nextDeliveries = working.planned_deliveries;
        let updErr;
        try {
          ({ error: updErr } = await supabase.from("stocks").update({ planned_deliveries: nextDeliveries }).eq("id", stock.id));
        } catch (e) { updErr = e; }
        if (updErr && isNetworkError(updErr)) {
          // ログは送信済みなので、納品予定の更新だけをキューに積む（ログは表示のみ反映）
          const logOps = toInsert.map((l) => ({ type: "log", stock_id: stock.id, date: l.date, remaining: l.remaining, tempId: newTempId() }));
          const plannedOp = { type: "planned", stock_id: stock.id, planned_deliveries: nextDeliveries };
          enqueue(plannedOp);
          setData((dd) => applyOps(dd, [...logOps, plannedOp]));
        } else if (updErr) {
          errMsg = "納品予定の更新に失敗: " + updErr.message;
          if (toInsert.length > 0) changed = true; // ログは追加済み
          appliedAll.push(...applied);
          continue;
        }
        changed = true;
        appliedAll.push(...applied);
        supersededAll += superseded;
      }
    } finally {
      autoSesameRunningRef.current = false;
    }
    if (appliedAll.length > 0 || supersededAll > 0) setSesameNotice({ applied: appliedAll, superseded: supersededAll });
    if (changed && pendingOpsRef.current.length === 0) await refresh();
    if (errMsg) setError(errMsg);
  };
  autoApplySesameRef.current = autoApplySesameDeliveries;

  // ---- 訪問マップ＋フォロー（visit_farms / follow_tasks / follow_notes）: オンライン時のみ書き込み ----
  // id は identity 列ではないため「既存の最大id+1」を採番する（直前にサーバーの最大値を取得）
  const nextIdFor = async (table) => {
    const { data: rows, error: err } = await supabase.from(table).select("id").order("id", { ascending: false }).limit(1);
    if (err) throw err;
    return (rows && rows[0] ? Number(rows[0].id) : 0) + 1;
  };

  // 指定 customer に対応する牧場の follow_text / follow_due を再計算し、変わったものだけ更新する
  const syncFollowForCustomers = async (customers) => {
    const names = [...new Set((customers || []).filter(Boolean))];
    if (names.length === 0) return true;
    const [tasksRes, farmsRes] = await Promise.all([
      supabase.from("follow_tasks").select("*"),
      supabase.from("visit_farms").select("id, name, diary_name, follow_text, follow_due"),
    ]);
    if (tasksRes.error || farmsRes.error) { setError("フォロー同期に失敗: " + (tasksRes.error || farmsRes.error).message); return false; }
    const targets = (farmsRes.data || []).filter((f) => names.some((n) => n === f.name || (!!f.diary_name && n === f.diary_name)));
    for (const farm of targets) {
      const next = computeFollowFields(farm, tasksRes.data || []);
      if ((farm.follow_text ?? null) === next.follow_text && (farm.follow_due ?? null) === next.follow_due) continue;
      const { error: err } = await supabase.from("visit_farms").update(next).eq("id", farm.id);
      if (err) { setError("フォロー同期に失敗: " + err.message); return false; }
    }
    return true;
  };

  const addVisitFarm = async (payload) => {
    if (!requireOnline()) return false;
    try {
      const id = await nextIdFor("visit_farms");
      const { error: err } = await supabase.from("visit_farms").insert({ id, ...payload });
      if (err) throw err;
    } catch (e) { setError("牧場の追加に失敗: " + e.message); return false; }
    setError(null);
    await syncFollowForCustomers([payload.name, payload.diary_name]);
    await refresh();
    return true;
  };
  const updateVisitFarm = async (id, payload) => {
    if (!requireOnline()) return false;
    const before = data.visitFarms.find((f) => f.id === id);
    const { error: err } = await supabase.from("visit_farms").update(payload).eq("id", id);
    if (err) { setError("牧場の更新に失敗: " + err.message); return false; }
    setError(null);
    await syncFollowForCustomers([payload.name, payload.diary_name, before?.name, before?.diary_name]);
    await refresh();
    return true;
  };
  const deleteVisitFarm = async (id) => {
    if (!requireOnline()) return false;
    const { error: err } = await supabase.from("visit_farms").delete().eq("id", id);
    if (err) { setError("牧場の削除に失敗: " + err.message); return false; }
    setError(null);
    await refresh();
    return true;
  };

  const addFollowTask = async (payload) => {
    if (!requireOnline()) return false;
    try {
      const id = await nextIdFor("follow_tasks");
      const { error: err } = await supabase.from("follow_tasks").insert({
        id, status: "todo", stages: [false, false, false, false, false], ...payload, updated_at: new Date().toISOString(),
      });
      if (err) throw err;
    } catch (e) { setError("フォローの追加に失敗: " + e.message); return false; }
    setError(null);
    await syncFollowForCustomers([payload.customer]);
    await refresh();
    return true;
  };
  // 編集・ステータス変更・段階変更の共通入口
  const updateFollowTask = async (id, patch) => {
    if (!requireOnline()) return false;
    const before = data.followTasks.find((t) => t.id === id);
    const { error: err } = await supabase.from("follow_tasks").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
    if (err) { setError("フォローの更新に失敗: " + err.message); return false; }
    setError(null);
    await syncFollowForCustomers([before?.customer, patch.customer ?? before?.customer]);
    await refresh();
    return true;
  };
  const deleteFollowTask = async (id) => {
    if (!requireOnline()) return false;
    const before = data.followTasks.find((t) => t.id === id);
    const { error: err } = await supabase.from("follow_tasks").delete().eq("id", id);
    if (err) { setError("フォローの削除に失敗: " + err.message); return false; }
    setError(null);
    await syncFollowForCustomers([before?.customer]);
    await refresh();
    return true;
  };

  const addFollowNote = async (taskId, text) => {
    if (!requireOnline()) return false;
    const t = String(text || "").trim();
    if (!t) return false;
    try {
      const id = await nextIdFor("follow_notes");
      const { error: err } = await supabase.from("follow_notes").insert({ id, task_id: taskId, text: t });
      if (err) throw err;
    } catch (e) { setError("メモの追加に失敗: " + e.message); return false; }
    setError(null);
    await refresh();
    return true;
  };
  const deleteFollowNote = async (id) => {
    if (!requireOnline()) return false;
    const { error: err } = await supabase.from("follow_notes").delete().eq("id", id);
    if (err) { setError("メモの削除に失敗: " + err.message); return false; }
    setError(null);
    await refresh();
    return true;
  };

  // ---- 優先順位マトリクス（priority_tasks）: オンライン時のみ書き込み。follow_tasks とは連携しない ----
  const addPriorityTask = async (payload) => {
    if (!requireOnline()) return false;
    let warn = null;
    try {
      const id = await nextIdFor("priority_tasks");
      const now = new Date().toISOString();
      let { error: err } = await supabase.from("priority_tasks").insert({ id, done: false, ...payload, created_at: now, updated_at: now });
      // review_date / completed_at 列が未作成でも追加できるよう、その2列を除いて1回だけ再試行
      if (err && ("review_date" in payload || "completed_at" in payload)) {
        const { review_date, completed_at, ...rest } = payload;
        const retry = await supabase.from("priority_tasks").insert({ id, done: false, ...rest, created_at: now, updated_at: now });
        err = retry.error;
        if (!err && review_date != null) warn = "見直し日の保存に失敗しました（SQL未実行の可能性）";
      }
      if (err) throw err;
    } catch (e) { setError("優先タスクの追加に失敗: " + e.message); return false; }
    setError(warn);
    await fetchPriorityTasks();
    return true;
  };
  // 編集・象限移動・完了切替の共通入口
  // review_date / completed_at 列が未作成（SQL未実行）でも止まらないよう、その2列を除いて1回だけ再試行する
  const updatePriorityTask = async (id, patch) => {
    if (!requireOnline()) return false;
    const now = new Date().toISOString();
    let { error: err } = await supabase.from("priority_tasks").update({ ...patch, updated_at: now }).eq("id", id);
    let warn = null;
    if (err && ("review_date" in patch || "completed_at" in patch)) {
      const { review_date, completed_at, ...rest } = patch;
      const retry = await supabase.from("priority_tasks").update({ ...rest, updated_at: now }).eq("id", id);
      err = retry.error;
      if (!err && review_date != null) warn = "見直し日の保存に失敗しました（SQL未実行の可能性）";
    }
    if (err) { setError("優先タスクの更新に失敗: " + err.message); return false; }
    setError(warn);
    await fetchPriorityTasks();
    return true;
  };
  const deletePriorityTask = async (id) => {
    if (!requireOnline()) return false;
    const { error: err } = await supabase.from("priority_tasks").delete().eq("id", id);
    if (err) { setError("優先タスクの削除に失敗: " + err.message); return false; }
    setError(null);
    await fetchPriorityTasks();
    return true;
  };

  // マップの「フォローを追加」: フォロータブへ移動し、タスクフォームを customer 付きで開く
  const openFollowFormFor = (customer) => {
    setFollowDraft({ customer: customer || "", nonce: Date.now() });
    navigateTo("follow");
  };

  const selectedStock = enrichedStocks.find((s) => s.id === selectedStockId);

  if (APP_PASSCODE && !unlocked) {
    return <LockScreen onUnlock={() => setUnlocked(true)} />;
  }

  return (
    <div style={{ fontFamily: "'IBM Plex Sans JP', sans-serif", ...PAPER_BG, color: COLORS.text, minHeight: "100vh" }}>
      <style>{`@keyframes fsgFade { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
.fsg-card { animation: fsgFade .6s ease both; }
@keyframes fsgDraw { from { stroke-dashoffset: 100; } to { stroke-dashoffset: 0; } }
.fsg-spark { stroke-dasharray: 100; animation: fsgDraw 1.4s ease both; }`}</style>
      <div style={{ padding: "12px 20px", borderBottom: `3px double ${COLORS.text}`, display: "flex", alignItems: "center", justifyContent: "space-between", background: COLORS.panel, flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <img src={LOGO_MARK_DATA_URI} alt="FEED STOCK GAUGE" style={{ height: 28, width: "auto", display: "block" }} />
          <div style={{ ...HEAD_FONT, fontSize: 16, letterSpacing: "0.14em" }}>FEED STOCK GAUGE</div>
        </div>
        <div style={{ fontFamily: MONO, fontSize: 13, fontWeight: 600, letterSpacing: "0.06em", color: COLORS.text }}>{headerDateLabel()}</div>
      </div>

      <div style={{ padding: 20, paddingBottom: 92, maxWidth: 1100, margin: "0 auto" }}>
        {cacheSavedAt != null && (
          <div style={{ background: `${COLORS.amber}1A`, border: `1px solid ${COLORS.amber}66`, borderRadius: 4, color: COLORS.text, fontSize: 12, padding: "6px 10px", marginBottom: 8 }}>
            オフライン：{fmtSavedAt(cacheSavedAt)} 時点のデータを表示中
          </div>
        )}
        {pendingOps.length > 0 && (
          <div style={{ background: COLORS.panelAlt, border: `1px solid ${COLORS.border}`, borderRadius: 4, color: COLORS.text, fontSize: 12, padding: "6px 10px", marginBottom: 8 }}>
            未送信の記録 {pendingOps.length} 件（電波が戻ると自動で送信されます）
          </div>
        )}
        {sesameNotice && (
          <div style={{ background: `${COLORS.sage}14`, border: `1px solid ${COLORS.sage}55`, borderRadius: 4, color: COLORS.text, fontSize: 12, padding: "6px 10px", marginBottom: 8, display: "flex", alignItems: "flex-start", gap: 8 }}>
            <div style={{ flex: 1 }}>
              {sesameNotice.applied.length > 0 && (
                <div>
                  セサミの納品予定を自動反映しました：
                  {sesameNotice.applied.slice(0, 3).map((a) => `${a.farm} ${a.quantity}kg（${fmtDate(a.date)}）`).join("、")}
                  {sesameNotice.applied.length > 3 ? `、ほか${sesameNotice.applied.length - 3}件` : ""}
                </div>
              )}
              {sesameNotice.superseded > 0 && <div>実績記録済みの予定{sesameNotice.superseded}件は取り消しました</div>}
            </div>
            <button onClick={() => setSesameNotice(null)} aria-label="閉じる" style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer", padding: 0, display: "flex" }}>
              <X size={14} />
            </button>
          </div>
        )}
        {error && <div style={{ color: COLORS.rust, fontSize: 12, marginBottom: 10 }}>{error}</div>}
        {loading && <div style={{ color: COLORS.textDim, fontSize: 12, marginBottom: 10 }}>読み込み中...</div>}
        {tab !== "detail" && history.length > 0 && (
          <button onClick={goBack} style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer", display: "flex", alignItems: "center", gap: 5, fontSize: 13, padding: 0, marginBottom: 12 }}>
            <ChevronLeft size={16} /> 一つ前に戻る
          </button>
        )}

        {tab === "home" && !selectedStockId && (
          <>
            <HomeView enrichedStocks={sortedByUrgency} farmName={farmName} productInfo={productInfo} filterStatus={filterStatus} setFilterStatus={setFilterStatus} farms={data.farms} onUpdateVisitDate={updateFarmVisitDate} onSelect={(id) => navigateTo("detail", id)} priorityTasks={priorityTasks} priorityLoadFailed={priorityLoadFailed} onOpenPriority={() => navigateTo("priority")} />
          </>
        )}
        {tab === "detail" && selectedStock && (
          <DetailView
            stock={selectedStock}
            farmName={farmName(selectedStock.farmId)}
            product={productInfo(selectedStock.productId)}
            onBack={goBack}
            onAddLog={addLog}
            onDeleteLog={deleteLog}
            onUpdateManual={updateManual}
            onDeleteStock={deleteStock}
            onAddPlannedDelivery={addPlannedDelivery}
            onDeletePlannedDelivery={deletePlannedDelivery}
            onFulfillPlannedDelivery={fulfillPlannedDelivery}
          />
        )}
        {tab === "farms" && (
          <FarmsView data={data} enrichedStocks={enrichedStocks} onAddFarm={addFarm} onAddFarmsBulk={addFarmsBulk} onDeleteFarm={deleteFarm} onMoveFarm={moveFarm} onUpdateVisitDate={updateFarmVisitDate} onAddStock={addStock} onDeleteStock={deleteStock} onSelect={(id) => navigateTo("detail", id)} />
        )}
        {tab === "products" && (<ProductsView data={data} enrichedStocks={enrichedStocks} farmName={farmName} onAddProduct={addProduct} onDeleteProduct={deleteProduct} />)}
        {tab === "weekly" && (<WeeklyPlanView enrichedStocks={enrichedStocks} farms={data.farms} productInfo={productInfo} onUpdateVisitDate={updateFarmVisitDate} onAddPlannedDelivery={addPlannedDelivery} onDeletePlannedDelivery={deletePlannedDelivery} />)}
        {tab === "alerts" && (<AlertsView items={alertItems} enrichedStocks={enrichedStocks} farmName={farmName} productInfo={productInfo} leadDays={leadDays} setLeadDays={setLeadDays} onSelect={(id) => navigateTo("detail", id)} />)}
        {tab === "map" && (
          <MapView
            visitFarms={data.visitFarms || []}
            farmInfo={visitFarmInfo}
            onAddFarm={addVisitFarm}
            onUpdateFarm={updateVisitFarm}
            onDeleteFarm={deleteVisitFarm}
            onAddFollow={openFollowFormFor}
          />
        )}
        {tab === "follow" && (
          <FollowView
            tasks={data.followTasks || []}
            notes={data.followNotes || []}
            visitFarms={data.visitFarms || []}
            draft={followDraft}
            onConsumeDraft={() => setFollowDraft(null)}
            onAddTask={addFollowTask}
            onUpdateTask={updateFollowTask}
            onDeleteTask={deleteFollowTask}
            onAddNote={addFollowNote}
            onDeleteNote={deleteFollowNote}
            onAddFarm={addVisitFarm}
          />
        )}
        {tab === "priority" && (
          <MatrixView
            tasks={priorityTasks}
            loadFailed={priorityLoadFailed}
            onAdd={addPriorityTask}
            onUpdate={updatePriorityTask}
            onDelete={deletePriorityTask}
            followTasks={data.followTasks || []}
            onOpenFollow={() => navigateTo("follow")}
          />
        )}
      </div>

      <nav style={{ position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 1200, background: COLORS.panel, borderTop: `3px solid ${COLORS.text}`, display: "flex" }}>
        {[["home", "ホーム", HomeIcon], ["weekly", "週間計画", CalendarDays], ["farms", "農家", Warehouse], ["products", "商品", Package], ["alerts", "アラート", AlertTriangle], ["map", "マップ", MapPin], ["follow", "フォロー", ClipboardList], ["priority", "優先", LayoutGrid]].map(([key, label, Icon]) => {
          const active = tab === key;
          return (
            <button key={key} onClick={() => navigateTo(key)} style={{ flex: 1, position: "relative", display: "flex", flexDirection: "column", alignItems: "center", gap: 3, background: "transparent", border: "none", cursor: "pointer", padding: "8px 0 11px", color: active ? COLORS.sage : COLORS.textDim }}>
              {active && <span style={{ position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", width: 16, height: 3, borderRadius: 0, background: COLORS.sage }} />}
              <Icon size={17} />
              <span style={{ fontSize: 10, fontWeight: active ? 800 : 400 }}>{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

function HomeView({ enrichedStocks, farmName, productInfo, filterStatus, setFilterStatus, farms, onUpdateVisitDate, onSelect, priorityTasks, priorityLoadFailed, onOpenPriority }) {
  const [searchQuery, setSearchQuery] = useState("");

  const sunday = useMemo(() => getSundayOf(todayStr()), []);
  const needsThisWeek = useMemo(() => enrichedStocks.filter((s) => s.stockoutDate && s.stockoutDate <= sunday), [enrichedStocks, sunday]);
  const needsThisWeekIds = useMemo(() => new Set(needsThisWeek.map((s) => s.id)), [needsThisWeek]);

  const filtered =
    filterStatus === "all" ? enrichedStocks
    : filterStatus === "thisWeek" ? needsThisWeek
    : enrichedStocks.filter((s) => s.status === filterStatus);

  const q = searchQuery.trim();
  const searched = q ? filtered.filter((s) => farmName(s.farmId).includes(q)) : filtered;

  // 残日数が算出できる在庫を残日数の小さい順に（マイナス含む）
  const byDaysLeft = useMemo(() => enrichedStocks.filter((s) => s.daysLeft != null).sort((a, b) => a.daysLeft - b.daysLeft), [enrichedStocks]);
  const heroStock = byDaysLeft[0] || null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {heroStock && <HomeHero stock={heroStock} farmName={farmName(heroStock.farmId)} product={productInfo(heroStock.productId)} onSelect={onSelect} />}
      <div>
        <div style={{ height: 6, background: COLORS.text, margin: "0 8px 10px" }} />
        <div style={{ display: "flex", alignItems: "stretch", padding: "4px 0" }}>
          {[
            [needsThisWeek.length, "今週配達", COLORS.amber],
            [enrichedStocks.filter((s) => s.status === "critical").length, "3日以内に切れる", COLORS.rust],
            [enrichedStocks.length, "管理中の在庫", COLORS.text],
          ].map(([num, label, color], idx) => (
            <div key={label} style={{ display: "contents" }}>
              {idx > 0 && <div style={{ width: 1, background: COLORS.text, opacity: 0.6, flexShrink: 0 }} />}
              <div style={{ flex: 1, textAlign: "center" }}>
                <CountUp value={num} style={{ fontFamily: MONO, fontSize: 34, fontWeight: 800, color, lineHeight: 1.1 }} />
                <div style={{ fontSize: 10, color: COLORS.textDim, letterSpacing: "0.08em", marginTop: 2 }}>{label}</div>
              </div>
            </div>
          ))}
        </div>
        <div style={{ height: 1, background: COLORS.text, margin: "10px 8px 0" }} />
      </div>
      {!priorityLoadFailed && <HomePrioritySummary tasks={priorityTasks || []} onOpen={onOpenPriority} />}
      <HomeStockBars stocks={byDaysLeft.slice(0, 5)} farmName={farmName} productInfo={productInfo} onSelect={onSelect} />
      <div style={{ display: "flex", alignItems: "center", gap: 8, background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: "10px 14px" }}>
        <Search size={16} color={COLORS.textDim} />
        <input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="農家名で検索" style={{ flex: 1, background: "transparent", border: "none", outline: "none", color: COLORS.text, fontSize: 14, fontFamily: "inherit" }} />
        {searchQuery && (
          <button onClick={() => setSearchQuery("")} style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer", display: "flex", padding: 2 }}>
            <X size={15} />
          </button>
        )}
      </div>
      <div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <div style={{ ...HEAD_FONT, fontSize: 14, letterSpacing: "0.12em" }}>農家全体の在庫状況（切れそうな順）</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {["all", "thisWeek", "critical", "warning", "ok", "unknown"].map((k) => (
              <button key={k} onClick={() => setFilterStatus(k)} style={{ fontSize: 11, padding: "4px 9px", borderRadius: 3, cursor: "pointer", background: filterStatus === k ? COLORS.text : "transparent", border: `1px solid ${filterStatus === k ? COLORS.text : COLORS.border}`, color: filterStatus === k ? COLORS.panel : COLORS.textDim, fontWeight: filterStatus === k ? 700 : 400 }}>
                {k === "all" ? "すべて" : k === "thisWeek" ? "今週配達" : STATUS_LABEL[k]}
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {searched.length === 0 && <Empty text={q ? `「${q}」に一致する農家がありません` : "該当する在庫アイテムがありません"} />}
          {searched.map((s, i) => (
            <div key={s.id} className="fsg-card" onClick={() => onSelect(s.id)} style={{ animationDelay: `${Math.min(i * 60, 600)}ms`, background: needsThisWeekIds.has(s.id) ? `${COLORS.amber}0D` : COLORS.panel, border: needsThisWeekIds.has(s.id) ? `2px solid ${COLORS.amber}` : `1px solid ${COLORS.border}`, borderRadius: 6, padding: "13px 14px", cursor: "pointer" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{farmName(s.farmId)}</div>
                  <div style={{ fontSize: 12, color: COLORS.textDim }}><ProductChip name={productInfo(s.productId).name} /></div>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 22, fontWeight: 800, color: STATUS_COLOR[s.status], lineHeight: 1 }}>
                    {s.daysLeft == null ? "―" : (<>{Math.floor(s.daysLeft)}<span style={{ fontSize: 11, fontWeight: 600 }}>日</span></>)}
                  </div>
                  {s.stockoutDate && (
                    <div style={{ fontSize: 10, color: COLORS.textDim, marginTop: 4 }}>{fmtDateWeekday(s.stockoutDate)} 切れ</div>
                  )}
                </div>
              </div>
              <div style={{ marginTop: 10 }}>
                <Gauge_ daysLeft={s.daysLeft} status={s.status} />
                <Sparkline logs={sortedLogs(s)} color={productColor(productInfo(s.productId).name)} />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                <div>
                  <div style={{ fontSize: 12, color: COLORS.textDim }}>
                    {s.latest ? (<>本日予想 <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 700, color: COLORS.text }}>{Math.round(s.projectedRemaining)}{productInfo(s.productId).unit}</span></>) : "記録なし"}
                  </div>
                  {s.latest && <div style={{ fontSize: 10, marginTop: 2, color: daysBetween(s.latest.date, todayStr()) >= 14 ? COLORS.amber : COLORS.textDim }}>最終記録 {fmtDate(s.latest.date)}{daysBetween(s.latest.date, todayStr()) > 0 ? `（${daysBetween(s.latest.date, todayStr())}日前）` : ""}</div>}
                </div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                  <StatusBadge status={s.status} />
                  {s.qtyAlert && <QtyAlertBadge qtyValue={s.qtyValue} unit={productInfo(s.productId).unit} />}
                  {s.sesameAlert && <SesameAlertBadge daysLeft={s.daysLeft} />}
                  <TrendBadge trend={s.trend} />
                  {needsThisWeekIds.has(s.id) && (
                    <span style={{ fontSize: 10, fontWeight: 600, color: COLORS.amber, border: `1px solid ${COLORS.amber}77`, borderRadius: 3, padding: "2px 6px", background: `${COLORS.amber}14`, whiteSpace: "nowrap" }}>今週配達</span>
                  )}
                </div>
                <div style={{ width: 150, flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
                  <VisitDateCell farm={farms.find((f) => f.id === s.farmId)} onUpdateVisitDate={onUpdateVisitDate} stockoutDate={s.stockoutDate} />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function WeeklySummaryWidget({ enrichedStocks, farms, onOpenWeekly }) {
  const monday = useMemo(() => getMondayOf(todayStr()), []);
  const weekDates = useMemo(() => [0, 1, 2, 3, 4].map((i) => addDaysStr(monday, i)), [monday]);
  const dayLabels = ["月", "火", "水", "木", "金"];
  const friday = weekDates[4];

  const farmSummaries = useMemo(() => {
    const map = new Map();
    enrichedStocks.forEach((s) => {
      if (!map.has(s.farmId)) map.set(s.farmId, []);
      map.get(s.farmId).push(s);
    });
    return Array.from(map.entries()).map(([farmId, items]) => {
      const farm = farms.find((f) => f.id === farmId);
      const stockoutDates = items.map((i) => i.stockoutDate).filter(Boolean).sort();
      return { farmId, farm, earliestStockout: stockoutDates[0] || null };
    }).filter((s) => s.farm);
  }, [enrichedStocks, farms]);

  const countPerDay = weekDates.map((date) => farmSummaries.filter(({ farm }) => farm.next_visit_date === date).length);
  const unassignedCount = farmSummaries.filter(({ farm, earliestStockout }) => {
    const inThisWeek = farm.next_visit_date && weekDates.includes(farm.next_visit_date);
    if (inThisWeek) return false;
    const needsThisWeek = earliestStockout && earliestStockout <= friday;
    const overdue = farm.next_visit_date && farm.next_visit_date < monday;
    return needsThisWeek || overdue;
  }).length;

  return (
    <div onClick={onOpenWeekly} style={{ cursor: "pointer", background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <div style={{ ...HEAD_FONT, fontSize: 14 }}>今週の配送計画</div>
        <div style={{ fontSize: 11, color: COLORS.steel }}>週間計画を開く →</div>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {weekDates.map((date, i) => {
          const isToday = date === todayStr();
          return (
            <div key={date} style={{ flex: "1 1 60px", textAlign: "center", padding: "8px 4px", borderRadius: 5, background: isToday ? `${COLORS.sage}22` : COLORS.panelAlt, border: `1px solid ${isToday ? COLORS.sage : COLORS.border}` }}>
              <div style={{ fontSize: 11, color: COLORS.textDim }}>{dayLabels[i]}{isToday && "・本日"}</div>
              <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 18, fontWeight: 600 }}>{countPerDay[i]}</div>
            </div>
          );
        })}
        {unassignedCount > 0 && (
          <div style={{ flex: "1 1 70px", textAlign: "center", padding: "8px 4px", borderRadius: 5, background: `${COLORS.rust}18`, border: `1px solid ${COLORS.rust}66` }}>
            <div style={{ fontSize: 11, color: COLORS.rust }}>未割当</div>
            <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 18, fontWeight: 600, color: COLORS.rust }}>{unassignedCount}</div>
          </div>
        )}
      </div>
    </div>
  );
}

function DeliveryQuickAdd({ stockId, unit, defaultDate, defaultQty, onAdd }) {
  const [date, setDate] = useState(defaultDate);
  const [qty, setQty] = useState(defaultQty);
  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={inputStyle} />
      <input type="number" value={qty} onChange={(e) => setQty(e.target.value)} style={{ ...inputStyle, width: 100 }} placeholder={`数量 (${unit})`} />
      <Btn variant="primary" onClick={() => onAdd(stockId, date, qty)}>予定に追加</Btn>
    </div>
  );
}

function WeeklyPlanView({ enrichedStocks, farms, productInfo, onUpdateVisitDate, onAddPlannedDelivery, onDeletePlannedDelivery }) {
  const [weekOffset, setWeekOffset] = useState(0);
  const monday = useMemo(() => addDaysStr(getMondayOf(todayStr()), weekOffset * 7), [weekOffset]);
  const weekDates = useMemo(() => [0, 1, 2, 3, 4].map((i) => addDaysStr(monday, i)), [monday]);
  const dayLabels = ["月", "火", "水", "木", "金"];
  const friday = weekDates[4];
  const isThisWeek = weekOffset === 0;

  const farmSummaries = useMemo(() => {
    const map = new Map();
    enrichedStocks.forEach((s) => {
      if (!map.has(s.farmId)) map.set(s.farmId, []);
      map.get(s.farmId).push(s);
    });
    return Array.from(map.entries()).map(([farmId, items]) => {
      const farm = farms.find((f) => f.id === farmId);
      const stockoutDates = items.map((i) => i.stockoutDate).filter(Boolean).sort();
      const earliestStockout = stockoutDates[0] || null;
      const rank = { critical: 0, warning: 1, unknown: 2, ok: 3 };
      const worstStatus = items.reduce((worst, i) => (rank[i.status] < rank[worst] ? i.status : worst), "ok");
      return { farmId, farm, items, earliestStockout, worstStatus };
    }).filter((s) => s.farm);
  }, [enrichedStocks, farms]);

  const unassigned = farmSummaries.filter(({ farm, earliestStockout }) => {
    const inThisWeek = farm.next_visit_date && weekDates.includes(farm.next_visit_date);
    if (inThisWeek) return false;
    if (!isThisWeek) return false;
    const needsThisWeek = earliestStockout && earliestStockout <= friday;
    const overdue = farm.next_visit_date && farm.next_visit_date < monday;
    return needsThisWeek || overdue;
  }).sort((a, b) => (a.earliestStockout || "9999").localeCompare(b.earliestStockout || "9999"));

  const byDay = weekDates.map((date) => ({ date, items: farmSummaries.filter(({ farm }) => farm.next_visit_date === date) }));
  const scheduledCount = byDay.reduce((sum, d) => sum + d.items.length, 0);

  const sunday = addDaysStr(monday, 6);
  const weekDeliveries = useMemo(() => {
    const list = [];
    enrichedStocks.forEach((s) => {
      (s.planned_deliveries || []).forEach((d) => {
        if (d.date >= monday && d.date <= sunday) list.push({ stock: s, delivery: d, farm: farms.find((f) => f.id === s.farmId) });
      });
    });
    return list.sort((a, b) => a.delivery.date.localeCompare(b.delivery.date) || (a.farm?.name || "").localeCompare(b.farm?.name || ""));
  }, [enrichedStocks, farms, monday, sunday]);
  const weekTotalsByProduct = useMemo(() => {
    const map = new Map();
    weekDeliveries.forEach(({ stock, delivery }) => {
      map.set(stock.productId, (map.get(stock.productId) || 0) + (Number(delivery.quantity) || 0));
    });
    return Array.from(map.entries());
  }, [weekDeliveries]);
  const planHorizon = addDaysStr(monday, 13);
  const needsPlan = isThisWeek
    ? enrichedStocks.filter((s) => s.stockoutDate && s.stockoutDate <= planHorizon).sort((a, b) => a.stockoutDate.localeCompare(b.stockoutDate))
    : [];
  const sesameHorizon = addDaysStr(monday, 20);
  const sesameChecks = isThisWeek
    ? enrichedStocks.filter((s) => productInfo(s.productId).name.includes("セサミ") && s.stockoutDate && s.stockoutDate <= sesameHorizon).sort((a, b) => a.stockoutDate.localeCompare(b.stockoutDate))
    : [];
  const nextMonday = addDaysStr(monday, 7);
  const thisFriday = addDaysStr(monday, 4);
  const urgentThisWeek = isThisWeek
    ? enrichedStocks
        .filter((s) => {
          if (productInfo(s.productId).name.includes("セサミ")) return false;
          const judge = s.earliestStockoutDate || s.stockoutDate;
          return judge && judge <= nextMonday;
        })
        .sort((a, b) => (a.earliestStockoutDate || a.stockoutDate).localeCompare(b.earliestStockoutDate || b.stockoutDate))
    : [];

  const handleExportWeekIcs = () => {
    const icsItems = [];
    byDay.forEach(({ date, items }) => {
      items.forEach(({ farm, items: farmItems }) => {
        icsItems.push({ alertDate: date, title: `【配送予定】${farm.name}`, details: farmItems.map((i) => productInfo(i.productId).name).join("・") });
      });
    });
    if (icsItems.length === 0) return;
    downloadIcs(icsItems);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div style={{ ...HEAD_FONT, fontSize: 16 }}>
          {fmtDateFull(monday)} 〜 {fmtDateFull(friday)} の配送計画
          {isThisWeek && <span style={{ fontSize: 11, color: COLORS.sage, marginLeft: 8 }}>今週</span>}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Btn onClick={() => setWeekOffset((w) => w - 1)}>← 前週</Btn>
          <Btn onClick={() => setWeekOffset(0)}>今週</Btn>
          <Btn onClick={() => setWeekOffset((w) => w + 1)}>翌週 →</Btn>
          <Btn variant="primary" onClick={handleExportWeekIcs} disabled={scheduledCount === 0}><Download size={14} /> この週の予定をカレンダーに一括登録（{scheduledCount}件）</Btn>
        </div>
      </div>
      <div style={{ fontSize: 11, color: COLORS.textDim, marginTop: -8 }}>
        ボタンを押すと .ics ファイルがダウンロードされます。Googleカレンダーの設定から「インポート」を選び、そのファイルを選択すると、この週に割り当てた農家の予定がまとめて登録されます。
      </div>

      {isThisWeek && sesameChecks.length > 0 && (
        <Panel title={`セサミ在庫確認（来週納品分 / ${sesameChecks.length}件）`}>
          <div style={{ fontSize: 11, color: COLORS.textDim, marginBottom: 10 }}>セサミは「前週に在庫確認 → 翌週に納品」の流れなので、再来週の日曜（{fmtDate(sesameHorizon)}）までに切れる見込みのものを早めに出しています。今週の訪問時に実在庫を確認し、最終記録が古いものは記録を更新してください。</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {sesameChecks.map((s) => {
              const farm = farms.find((f) => f.id === s.farmId);
              const product = productInfo(s.productId);
              const daysSinceRecord = s.latest ? daysBetween(s.latest.date, todayStr()) : null;
              const upcoming = (s.planned_deliveries || []).filter((d) => d.date < s.stockoutDate).sort((a, b) => a.date.localeCompare(b.date))[0];
              const defDateRaw = addDaysStr(s.stockoutDate, -1);
              const defDate = defDateRaw < todayStr() ? todayStr() : defDateRaw;
              const defQty = s.usage.value ? String(Math.ceil(s.usage.value * 14)) : "";
              return (
                <div key={s.id} style={{ display: "flex", flexDirection: "column", gap: 6, padding: "9px 10px", background: COLORS.panelAlt, borderRadius: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12 }}>
                    <StatusBadge status={s.status} />
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{farm?.name || "?"}{farm?.region ? `（${farm.region}）` : ""}</span>
                    <DeliveryWeekdayChips name={farm?.name} />
                    <ProductChip name={product.name} />
                    <span style={{ color: COLORS.textDim }}>本日予想 {s.projectedRemaining != null ? `${Math.round(s.projectedRemaining)}${product.unit}` : "―"} ／ 切れ予測 {fmtDateFull(s.stockoutDate)}</span>
                    {s.latest && <span style={{ fontSize: 11, color: daysSinceRecord >= 14 ? COLORS.amber : COLORS.textDim }}>最終記録 {fmtDate(s.latest.date)}{daysSinceRecord > 0 ? `（${daysSinceRecord}日前）` : ""}{daysSinceRecord >= 14 ? " ← 要確認" : ""}</span>}
                    {upcoming && <span style={{ fontSize: 10, color: COLORS.steel, border: `1px solid ${COLORS.steel}77`, borderRadius: 3, padding: "2px 6px", whiteSpace: "nowrap" }}>{fmtDate(upcoming.date)}に納品予定あり</span>}
                  </div>
                  <DeliveryQuickAdd stockId={s.id} unit={product.unit} defaultDate={defDate} defaultQty={defQty} onAdd={onAddPlannedDelivery} />
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {isThisWeek && urgentThisWeek.length > 0 && (
        <Panel title={`今週中に配送（来週月曜までに切れる分 / ${urgentThisWeek.length}件）`}>
          <div style={{ fontSize: 11, color: COLORS.textDim, marginBottom: 10 }}>セサミ以外の商品で、来週の月曜までに切れる見込みのものです。減る量が増えると予測より早くなくなることがあるため、今週中の配送を前提にしています。「速いペース」は直近で一番減りが速かった区間での計算です。日付の初期値は今週の金曜です。</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {urgentThisWeek.map((s) => {
              const farm = farms.find((f) => f.id === s.farmId);
              const product = productInfo(s.productId);
              const upcoming = (s.planned_deliveries || []).filter((d) => d.date < (s.stockoutDate || "9999")).sort((a, b) => a.date.localeCompare(b.date))[0];
              const defDate = thisFriday < todayStr() ? todayStr() : thisFriday;
              const defQty = s.usage.value ? String(Math.ceil(s.usage.value * 14)) : "";
              return (
                <div key={s.id} style={{ display: "flex", flexDirection: "column", gap: 6, padding: "9px 10px", background: COLORS.panelAlt, borderRadius: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12 }}>
                    <StatusBadge status={s.status} />
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{farm?.name || "?"}{farm?.region ? `（${farm.region}）` : ""}</span>
                    <DeliveryWeekdayChips name={farm?.name} />
                    <ProductChip name={product.name} />
                    <span style={{ color: COLORS.textDim }}>本日予想 {s.projectedRemaining != null ? `${Math.round(s.projectedRemaining)}${product.unit}` : "―"} ／ 切れ予測 {s.stockoutDate ? fmtDateFull(s.stockoutDate) : "―"}</span>
                    {s.earliestStockoutDate && s.stockoutDate && s.earliestStockoutDate < s.stockoutDate && <span style={{ fontSize: 11, color: COLORS.amber }}>速いペースだと {fmtDateFull(s.earliestStockoutDate)}</span>}
                    {upcoming && <span style={{ fontSize: 10, color: COLORS.steel, border: `1px solid ${COLORS.steel}77`, borderRadius: 3, padding: "2px 6px", whiteSpace: "nowrap" }}>{fmtDate(upcoming.date)}に納品予定あり</span>}
                  </div>
                  <DeliveryQuickAdd stockId={s.id} unit={product.unit} defaultDate={defDate} defaultQty={defQty} onAdd={onAddPlannedDelivery} />
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {isThisWeek && (
        <Panel title={`今週の要手配（${needsPlan.length}件）`}>
          <div style={{ fontSize: 11, color: COLORS.textDim, marginBottom: 10 }}>来週の日曜（{fmtDate(planHorizon)}）までに切れる見込みの在庫です。数量の初期値は2週間分の目安なので、必要なら直してから追加してください。追加した予定は予想残量と切れ予測に自動で反映されます。</div>
          {needsPlan.length === 0 ? (
            <Empty text="手配が必要な在庫はありません" />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {needsPlan.map((s) => {
                const farm = farms.find((f) => f.id === s.farmId);
                const product = productInfo(s.productId);
                const upcoming = (s.planned_deliveries || []).filter((d) => d.date < s.stockoutDate).sort((a, b) => a.date.localeCompare(b.date))[0];
                const defDateRaw = addDaysStr(s.stockoutDate, -1);
                const defDate = defDateRaw < todayStr() ? todayStr() : defDateRaw;
                const defQty = s.usage.value ? String(Math.ceil(s.usage.value * 14)) : "";
                return (
                  <div key={s.id} style={{ display: "flex", flexDirection: "column", gap: 6, padding: "9px 10px", background: COLORS.panelAlt, borderRadius: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12 }}>
                      <StatusBadge status={s.status} />
                      <span style={{ fontWeight: 600, fontSize: 13 }}>{farm?.name || "?"}{farm?.region ? `（${farm.region}）` : ""}</span>
                      <DeliveryWeekdayChips name={farm?.name} />
                      <ProductChip name={product.name} />
                      <span style={{ color: COLORS.textDim }}>本日予想 {s.projectedRemaining != null ? `${Math.round(s.projectedRemaining)}${product.unit}` : "―"} ／ 切れ予測 {fmtDateFull(s.stockoutDate)} ／ 1日 {s.usage.value ? s.usage.value.toFixed(2) : "―"}{product.unit}</span>
                      {upcoming && <span style={{ fontSize: 10, color: COLORS.steel, border: `1px solid ${COLORS.steel}77`, borderRadius: 3, padding: "2px 6px", whiteSpace: "nowrap" }}>{fmtDate(upcoming.date)}に納品予定あり</span>}
                    </div>
                    <DeliveryQuickAdd stockId={s.id} unit={product.unit} defaultDate={defDate} defaultQty={defQty} onAdd={onAddPlannedDelivery} />
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      )}

      <Panel title={`この週の納品予定（${weekDeliveries.length}件）`}>
        {weekDeliveries.length === 0 ? (
          <Empty text="この週の納品予定はまだありません" />
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {weekDeliveries.map(({ stock, delivery, farm }) => {
                const product = productInfo(stock.productId);
                const before = projectRemainingOnDate(stock, delivery.date);
                return (
                  <div key={delivery.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, padding: "7px 9px", background: COLORS.panelAlt, borderRadius: 5, flexWrap: "wrap" }}>
                    <div style={{ width: 128, fontWeight: 600 }}>{fmtDateFull(delivery.date)}{delivery.date === todayStr() ? "（本日）" : ""}</div>
                    <div style={{ minWidth: 110 }}>{farm?.name || "?"}</div>
                    <div style={{ color: COLORS.textDim }}><ProductChip name={product.name} /></div>
                    <div style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{delivery.quantity}{product.unit}</div>
                    <div style={{ fontSize: 11, color: COLORS.textDim, flex: 1 }}>納品前の予想残量: {before != null ? `${Math.round(before * 10) / 10}${product.unit}` : "―"}</div>
                    <button onClick={() => onDeletePlannedDelivery(stock.id, delivery.id)} style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer" }}><X size={13} /></button>
                  </div>
                );
              })}
            </div>
            {weekTotalsByProduct.length > 0 && (
              <div style={{ fontSize: 11, color: COLORS.textDim, marginTop: 10 }}>
                週の合計（積み込み目安）：{weekTotalsByProduct.map(([pid, qty], idx) => (
                  <span key={pid}>{idx > 0 && " ／ "}<ProductChip name={productInfo(pid).name} /> {qty}{productInfo(pid).unit}</span>
                ))}
              </div>
            )}
          </>
        )}
      </Panel>

      {isThisWeek && (
        <Panel title={`未割当（今週中の対応が必要 / ${unassigned.length}件）`}>
          {unassigned.length === 0 ? (
            <Empty text="今週中に対応が必要な農家はすべて割り当て済みです" />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {unassigned.map(({ farmId, farm, items, earliestStockout, worstStatus }) => (
                <div key={farmId} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", background: COLORS.panelAlt, borderRadius: 6, flexWrap: "wrap" }}>
                  <StatusBadge status={worstStatus} />
                  <div style={{ fontWeight: 600, fontSize: 13, minWidth: 110 }}>{farm.name}</div>
                  <DeliveryWeekdayChips name={farm.name} />
                  <div style={{ fontSize: 11, color: COLORS.textDim, flex: 1 }}>
                    {items.map((i, idx) => (<span key={i.id}>{idx > 0 && " "}<ProductChip name={productInfo(i.productId).name} /></span>))}
                    {earliestStockout && ` ／ 予測: ${fmtDateFull(earliestStockout)}`}
                  </div>
                  <div style={{ display: "flex", gap: 4 }}>
                    {dayLabels.map((label, i) => (
                      <button key={label} onClick={() => onUpdateVisitDate(farmId, weekDates[i])} style={{ fontSize: 11, padding: "4px 8px", borderRadius: 4, cursor: "pointer", background: "transparent", border: `1px solid ${COLORS.border}`, color: COLORS.text }}>{label}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {byDay.map(({ date, items }) => (
          <div key={date} style={{ flex: "1 1 180px", minWidth: 180, background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: 12 }}>
            <div style={{ ...HEAD_FONT, fontSize: 13, marginBottom: 8, color: date === todayStr() ? COLORS.sage : COLORS.text }}>
              {dayLabels[weekDates.indexOf(date)]}曜日 <span style={{ fontSize: 11, color: COLORS.textDim, fontWeight: 400 }}>{fmtDate(date)}</span>
              {date === todayStr() && <span style={{ fontSize: 10, color: COLORS.sage, marginLeft: 6 }}>本日</span>}
            </div>
            {items.length === 0 ? (
              <div style={{ fontSize: 11, color: COLORS.textDim, fontStyle: "italic" }}>予定なし</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {items.map(({ farmId, farm, items: farmItems, worstStatus }) => (
                  <div key={farmId} style={{ background: COLORS.panelAlt, borderRadius: 5, padding: "7px 9px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: "space-between" }}>
                      <span style={{ fontSize: 12, fontWeight: 600 }}>{farm.name}</span>
                      <StatusBadge status={worstStatus} />
                    </div>
                    <div style={{ fontSize: 10, color: COLORS.textDim, marginTop: 2 }}>{farmItems.map((i, idx) => (<span key={i.id}>{idx > 0 && " "}<ProductChip name={productInfo(i.productId).name} /></span>))}</div>
                    <button onClick={() => onUpdateVisitDate(farmId, "")} style={{ fontSize: 10, color: COLORS.textDim, background: "transparent", border: "none", cursor: "pointer", marginTop: 4, padding: 0 }}>未割当に戻す</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function DetailView({ stock, farmName, product, onBack, onAddLog, onDeleteLog, onUpdateManual, onDeleteStock, onAddPlannedDelivery, onDeletePlannedDelivery, onFulfillPlannedDelivery }) {
  const [date, setDate] = useState(todayStr());
  const [remaining, setRemaining] = useState("");
  const [manualInput, setManualInput] = useState(stock.manual_daily_usage ?? "");
  const [useManual, setUseManualLocal] = useState(stock.use_manual);

  const logs = sortedLogs(stock);
  const projectedToday = projectRemainingOnDate(stock, todayStr());
  const [chartRange, setChartRange] = useState("90d");
  const today = todayStr();
  const recentLogs = logs.filter((l) => daysBetween(l.date, today) <= 90);
  const chartLogs = chartRange === "90d" && recentLogs.length >= 2 ? recentLogs : logs;
  // 日別の予想残量（今日から14日分）。折れ線グラフの予測線を日刻みにするため先に計算する。使用量が算出できない場合は空
  const forecastDays = stock.usage?.value ? Array.from({ length: 14 }, (_, i) => {
    const d = addDaysStr(today, i);
    const proj = projectRemainingOnDate(stock, d);
    const deliveryQty = (stock.planned_deliveries || []).filter((pd) => pd.date === d).reduce((sum, pd) => sum + (Number(pd.quantity) || 0), 0);
    return { date: d, proj, deliveryQty };
  }) : [];

  const chartRows = {};
  const chartRow = (iso) => (chartRows[iso] = chartRows[iso] || { iso, date: fmtDate(iso), actual: null, forecast: null });
  chartLogs.forEach((l) => { chartRow(l.date).actual = l.remaining; });
  const lastChartLog = chartLogs[chartLogs.length - 1];
  if (lastChartLog) {
    chartRow(lastChartLog.date).forecast = lastChartLog.remaining;
    if (projectedToday != null && today > lastChartLog.date) chartRow(today).forecast = projectedToday;
  }
  forecastDays.forEach((r) => { if (r.proj != null) chartRow(r.date).forecast = Math.round(r.proj * 10) / 10; });
  if (stock.stockoutDate) chartRow(stock.stockoutDate).forecast = 0;
  const chartData = Object.values(chartRows)
    .sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0))
    .map(({ date, actual, forecast }) => ({ date, actual, forecast }));

  const submitLog = () => { if (remaining === "" || isNaN(Number(remaining))) return; onAddLog(stock.id, date, remaining); setRemaining(""); };
  const submitManual = () => onUpdateManual(stock.id, useManual, manualInput === "" ? null : Number(manualInput));

  const calendarLink = stock.stockoutDate
    ? gcalUrl(`【在庫アラート】${farmName} / ${product.name}`, stock.stockoutDate, `在庫が切れる見込みです。（自動計算: 1日${stock.usage.value ? stock.usage.value.toFixed(2) : "?"}${product.unit}使用）`)
    : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <button onClick={onBack} style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer", display: "flex", alignItems: "center", gap: 5, fontSize: 13 }}>
          <ChevronLeft size={16} /> 一つ前に戻る
        </button>
        <Btn variant="danger" onClick={() => { if (confirm("この在庫アイテムを削除しますか？")) onDeleteStock(stock.id); }}><Trash2 size={13} /> このアイテムを削除</Btn>
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: COLORS.textDim }}>{farmName}</div>
          <DeliveryWeekdayChips name={farmName} />
          <div style={{ ...HEAD_FONT, fontSize: 24 }}><ProductChip name={product.name} large /></div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
          <StatusBadge status={stock.status} />
          {stock.qtyAlert && <QtyAlertBadge qtyValue={stock.qtyValue} unit={product.unit} />}
          {stock.sesameAlert && <SesameAlertBadge daysLeft={stock.daysLeft} />}
          <TrendBadge trend={stock.trend} />
        </div>
      </div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <StatCard label="現在の残数" value={stock.latest ? `${stock.latest.remaining}${product.unit}` : "―"} />
        <StatCard label="本日の予想残量" value={projectedToday != null ? `${Math.round(projectedToday * 10) / 10}${product.unit}` : "―"} />
        <StatCard label="1日の使用量" value={stock.usage.value ? `${stock.usage.value.toFixed(2)}${product.unit}` : "―"} color={stock.usage.source === "manual" ? COLORS.steel : COLORS.text} />
        <StatCard label="月あたりの使用量" value={stock.usage.value ? `${(stock.usage.value * 30).toFixed(1)}${product.unit}` : "―"} color={stock.usage.source === "manual" ? COLORS.steel : COLORS.text} />
        <StatCard label="在庫切れ予測日" value={stock.stockoutDate ? fmtDateFull(stock.stockoutDate) : "―"} color={STATUS_COLOR[stock.status]} />
      </div>
      <Gauge_ daysLeft={stock.daysLeft} status={stock.status} />
      {stock.trend?.direction && (
        <div style={{ fontSize: 12, color: COLORS.textDim, marginTop: -10 }}>
          前回の使用量 {stock.trend.previous.toFixed(2)}{product.unit}/日 → 今回 {stock.trend.current.toFixed(2)}{product.unit}/日
          （{stock.trend.direction === "up" ? "増加" : "減少"}。{stock.trend.direction === "down" ? "頭数減少や離反の可能性があるので訪問時に確認をおすすめします。" : "増頭など追加提案のチャンスかもしれません。"}）
        </div>
      )}
      {chartLogs.length >= 2 && (
        <div style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: 14, height: 220, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
            {[["90d", "直近90日"], ["all", "全期間"]].map(([k, label]) => (
              <button key={k} onClick={() => setChartRange(k)} style={{ fontSize: 11, padding: "3px 8px", borderRadius: 4, cursor: "pointer", background: chartRange === k ? COLORS.panelAlt : "transparent", border: `1px solid ${COLORS.border}`, color: COLORS.textDim }}>{label}</button>
            ))}
          </div>
          <div style={{ flex: 1, minHeight: 0 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid stroke="#D8CFB8" strokeDasharray="3 3" />
                <XAxis dataKey="date" stroke="#211D16" tick={{ fontSize: 11, fill: "#211D16" }} />
                <YAxis stroke="#211D16" tick={{ fontSize: 11, fill: "#211D16" }} />
                <Tooltip contentStyle={{ background: "#FBF8F0", border: `1px solid ${COLORS.border}`, borderRadius: 4, fontSize: 12, color: "#211D16" }} labelStyle={{ color: "#211D16" }} itemStyle={{ color: "#211D16" }} />
                <Legend wrapperStyle={{ fontSize: 11, color: "#211D16" }} />
                <Line type="monotone" dataKey="actual" name="実績" stroke="#2F7D46" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                <Line type="monotone" dataKey="forecast" name="予測" stroke={stock.status === "critical" ? "#B3402A" : "#D9A441"} strokeWidth={2} strokeDasharray="5 4" dot={{ r: 2 }} connectNulls />
                {stock.stockoutDate && <ReferenceDot x={fmtDate(stock.stockoutDate)} y={0} r={5} fill={COLORS.rust} stroke="none" />}
                {(stock.planned_deliveries || []).filter((d) => d.date >= today && d.date <= addDaysStr(today, 13)).map((d) => { const y = projectRemainingOnDate(stock, d.date); return y == null ? null : <ReferenceDot key={d.id || d.date} x={fmtDate(d.date)} y={Math.round(y * 10) / 10} r={4} fill={COLORS.sage} stroke="none" />; })}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Panel title="残数を記録する">
          <div style={{ display: "flex", gap: 8 }}>
            <Field label="日付"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={inputStyle} /></Field>
            <Field label={`残数 (${product.unit})`}><input type="number" value={remaining} onChange={(e) => setRemaining(e.target.value)} style={inputStyle} placeholder="例: 40" /></Field>
          </div>
          <Btn variant="primary" onClick={submitLog} style={{ marginTop: 10 }}><Plus size={14} /> 記録を追加</Btn>
          <div style={{ marginTop: 14 }}>
            <table>
              <thead><tr><th>日付</th><th>残数</th><th></th></tr></thead>
              <tbody>
                {logs.slice().reverse().map((l) => (
                  <tr key={l.id}>
                    <td>{fmtDateFull(l.date)}</td>
                    <td style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{l.remaining}{product.unit}</td>
                    <td><button onClick={() => { if (confirm("この記録を削除しますか？")) onDeleteLog(l.id); }} style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer" }}><X size={13} /></button></td>
                  </tr>
                ))}
                {logs.length === 0 && <tr><td colSpan={3} style={{ color: COLORS.textDim, fontStyle: "italic" }}>記録がありません</td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="1日の使用量を手入力">
          <div style={{ fontSize: 12, color: COLORS.textDim, marginBottom: 10 }}>通常は直近2件の記録から自動算出されます。合わない場合は手入力の値を優先できます。</div>
          <Field label={`1日あたりの使用量 (${product.unit}/日)`}><input type="number" value={manualInput} onChange={(e) => setManualInput(e.target.value)} style={inputStyle} placeholder="例: 3.5" /></Field>
          <label style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 10, fontSize: 12, color: COLORS.textDim, cursor: "pointer" }}>
            <input type="checkbox" checked={useManual} onChange={(e) => setUseManualLocal(e.target.checked)} /> 自動計算より手入力の値を優先する
          </label>
          <Btn onClick={submitManual} style={{ marginTop: 10 }}><Settings2 size={13} /> 設定を保存</Btn>
          <div style={{ marginTop: 18, paddingTop: 14, borderTop: `1px solid ${COLORS.border}` }}>
            <div style={{ fontSize: 12, color: COLORS.textDim, marginBottom: 8 }}>在庫切れ予測日をカレンダーに追加</div>
            {calendarLink ? (<a href={calendarLink} target="_blank" rel="noopener noreferrer"><Btn variant="primary"><CalendarPlus size={14} /> Googleカレンダーに追加</Btn></a>) : (<div style={{ fontSize: 12, color: COLORS.textDim, fontStyle: "italic" }}>予測に必要な記録がまだありません</div>)}
          </div>
        </Panel>
      </div>
      <PlannedDeliveryPanel stock={stock} product={product} onAddPlannedDelivery={onAddPlannedDelivery} onDeletePlannedDelivery={onDeletePlannedDelivery} onFulfillPlannedDelivery={onFulfillPlannedDelivery} />
    </div>
  );
}

function PlannedDeliveryPanel({ stock, product, onAddPlannedDelivery, onDeletePlannedDelivery, onFulfillPlannedDelivery }) {
  const [date, setDate] = useState(todayStr());
  const [quantity, setQuantity] = useState("");
  const [fulfillingId, setFulfillingId] = useState(null);
  const [fulfillValue, setFulfillValue] = useState("");

  const deliveries = [...(stock.planned_deliveries || [])].sort((a, b) => a.date.localeCompare(b.date));

  const startFulfill = (delivery) => {
    const projected = projectRemainingOnDate(stock, delivery.date);
    const suggested = projected != null ? Math.round((projected + delivery.quantity) * 10) / 10 : delivery.quantity;
    setFulfillingId(delivery.id);
    setFulfillValue(String(suggested));
  };

  return (
    <Panel title="納品予定">
      <div style={{ fontSize: 12, color: COLORS.textDim, marginBottom: 10 }}>今後の納品予定を登録しておくと、納品が完了したときにワンタップで残数記録を作成できます。</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Field label="納品予定日"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={inputStyle} /></Field>
        <Field label={`納品予定数 (${product.unit})`}><input type="number" value={quantity} onChange={(e) => setQuantity(e.target.value)} style={inputStyle} placeholder="例: 50" /></Field>
        <Btn variant="primary" onClick={() => { onAddPlannedDelivery(stock.id, date, quantity); setQuantity(""); }} style={{ alignSelf: "flex-end" }}><Plus size={13} /> 予定を追加</Btn>
      </div>
      {deliveries.length > 0 && (
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
          {deliveries.map((d) => (
            <div key={d.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, padding: "8px 0", borderBottom: `1px solid ${COLORS.border}44`, flexWrap: "wrap" }}>
              <div style={{ width: 100 }}>{fmtDateFull(d.date)}</div>
              <div style={{ width: 90, fontFamily: "'IBM Plex Mono', monospace" }}>{d.quantity}{product.unit}</div>
              {fulfillingId === d.id ? (
                <>
                  <Field label={`納品後の残数 (${product.unit})`}><input type="number" value={fulfillValue} onChange={(e) => setFulfillValue(e.target.value)} style={{ ...inputStyle, width: 110 }} /></Field>
                  <Btn variant="primary" onClick={() => { onFulfillPlannedDelivery(stock.id, d.id, fulfillValue); setFulfillingId(null); }} style={{ alignSelf: "flex-end" }}>確定</Btn>
                  <button onClick={() => setFulfillingId(null)} style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer", alignSelf: "flex-end", marginBottom: 8 }}>キャンセル</button>
                </>
              ) : (
                <>
                  <Btn onClick={() => startFulfill(d)}><Check size={13} /> 納品完了として記録</Btn>
                  <button onClick={() => onDeletePlannedDelivery(stock.id, d.id)} style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer" }}><X size={13} /></button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function FarmsView({ data, enrichedStocks, onAddFarm, onAddFarmsBulk, onDeleteFarm, onMoveFarm, onUpdateVisitDate, onAddStock, onDeleteStock, onSelect }) {
  const [newFarm, setNewFarm] = useState("");
  const [newRegion, setNewRegion] = useState("");
  const [openFarmId, setOpenFarmId] = useState(null);
  const [productSel, setProductSel] = useState("");
  const [initRemaining, setInitRemaining] = useState("");
  const [initDate, setInitDate] = useState(todayStr());
  const [draggedId, setDraggedId] = useState(null);
  const [dragOverId, setDragOverId] = useState(null);
  const [dragOverRegion, setDragOverRegion] = useState(null);
  const [farmQuery, setFarmQuery] = useState("");
  const [sortMode, setSortMode] = useState("region"); // "region"（地域順）| "urgency"（緊急度順）

  const grouped = useMemo(() => {
    const map = new Map();
    data.farms.forEach((f) => {
      const region = (f.region || "").trim() || "地域未設定";
      if (!map.has(region)) map.set(region, []);
      map.get(region).push(f);
    });
    map.forEach((list) => list.sort((a, b) => (a.order_num ?? 0) - (b.order_num ?? 0)));
    const regions = Array.from(map.keys()).sort((a, b) => (a === "地域未設定" ? 1 : b === "地域未設定" ? -1 : a.localeCompare(b, "ja")));
    return regions.map((region) => ({ region, farms: map.get(region) }));
  }, [data.farms]);

  // 残日数の短い順、算出不可（null）は最後
  const compareDaysLeft = (a, b) => {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return a - b;
  };

  // 農家ごとの在庫アイテム（残日数順）と、最短残日数のアイテム
  const farmItemsMap = useMemo(() => {
    const map = new Map();
    data.farms.forEach((f) => {
      const items = enrichedStocks.filter((s) => s.farmId === f.id).sort((a, b) => compareDaysLeft(a.daysLeft, b.daysLeft));
      const minItem = items.find((s) => s.daysLeft != null) || null;
      map.set(f.id, { items, minItem });
    });
    return map;
  }, [data.farms, enrichedStocks]);

  const q = farmQuery.trim();
  const matchesQuery = (f) => !q || (f.name || "").includes(q);

  // 地域順：一致のない地域グループは隠す（絞り込み時のみ）
  const visibleGroups = grouped
    .map((g) => ({ ...g, farms: g.farms.filter(matchesQuery) }))
    .filter((g) => !q || g.farms.length > 0);

  // 緊急度順：地域グループを外し、最短残日数の短い順（算出不可は最後）
  const urgencyFarms = grouped
    .flatMap((g) => g.farms)
    .filter(matchesQuery)
    .sort((a, b) => compareDaysLeft(farmItemsMap.get(a.id)?.minItem?.daysLeft ?? null, farmItemsMap.get(b.id)?.minItem?.daysLeft ?? null));

  const toActualRegion = (regionKey) => (regionKey === "地域未設定" ? "" : regionKey);
  const resetDrag = () => { setDraggedId(null); setDragOverId(null); setDragOverRegion(null); };

  const performDrop = () => {
    if (!draggedId) { resetDrag(); return; }
    if (dragOverId && dragOverId !== draggedId) {
      const targetGroup = grouped.find((g) => g.farms.some((f) => f.id === dragOverId));
      if (targetGroup) onMoveFarm(draggedId, toActualRegion(targetGroup.region), dragOverId);
    } else if (dragOverRegion) {
      onMoveFarm(draggedId, toActualRegion(dragOverRegion), null);
    }
    resetDrag();
  };

  const sortBtnStyle = (active) => ({ background: active ? `${COLORS.steel}22` : "transparent", border: `1px solid ${active ? COLORS.steel : COLORS.border}`, color: active ? COLORS.steel : COLORS.textDim, borderRadius: 4, padding: "6px 10px", fontSize: 12, cursor: "pointer", whiteSpace: "nowrap" });

  const renderFarmCard = (f, { draggable, showRegion }) => {
    const { items, minItem } = farmItemsMap.get(f.id) || { items: [], minItem: null };
    const open = openFarmId === f.id;
    const isDragOver = draggable && dragOverId === f.id && draggedId !== f.id;
    const regionLabel = (f.region || "").trim() || "地域未設定";
    return (
      <div key={f.id} data-farm-id={draggable ? f.id : undefined} style={{ background: COLORS.panel, border: `1px solid ${isDragOver ? COLORS.steel : COLORS.border}`, borderRadius: 6, padding: 14, opacity: draggable && draggedId === f.id ? 0.4 : 1, transition: "border-color .1s, opacity .1s" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {draggable && (
              <span
                onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDraggedId(f.id); }}
                onPointerMove={(e) => {
                  if (draggedId !== f.id) return;
                  const el = document.elementFromPoint(e.clientX, e.clientY);
                  const rowEl = el?.closest("[data-farm-id]");
                  if (rowEl) {
                    const overId = rowEl.getAttribute("data-farm-id");
                    setDragOverId((cur) => (cur === overId ? cur : overId));
                    setDragOverRegion(null);
                  } else {
                    const regionEl = el?.closest("[data-region]");
                    if (regionEl) {
                      const overRegion = regionEl.getAttribute("data-region");
                      setDragOverRegion((cur) => (cur === overRegion ? cur : overRegion));
                      setDragOverId(null);
                    }
                  }
                }}
                onPointerUp={(e) => { e.currentTarget.releasePointerCapture(e.pointerId); performDrop(); }}
                onPointerCancel={resetDrag}
                style={{ cursor: "grab", color: COLORS.textDim, display: "flex", touchAction: "none" }}
              >
                <GripVertical size={15} />
              </span>
            )}
            <div onClick={() => setOpenFarmId(open ? null : f.id)} style={{ cursor: "pointer" }}>
              {showRegion && <div style={{ fontSize: 10, color: COLORS.textDim, marginBottom: 2 }}>{regionLabel}</div>}
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>{f.name} <span style={{ color: COLORS.textDim, fontSize: 12, fontWeight: 400 }}>（{items.length}品目）</span></span>
                <DeliveryWeekdayChips name={f.name} />
                {minItem && (
                  <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, fontWeight: 600, color: STATUS_COLOR[minItem.status], whiteSpace: "nowrap" }}>
                    最短 あと{Math.floor(minItem.daysLeft)}日
                  </span>
                )}
              </div>
              {f.note && <div style={{ fontSize: 11, color: COLORS.textDim, marginTop: 2 }}>{f.note}</div>}
              {(() => {
                const earliestStockout = items.map((i) => i.stockoutDate).filter(Boolean).sort()[0];
                const hasCritical = items.some((i) => i.status === "critical" || i.status === "warning");
                if (f.next_visit_date) {
                  const mismatch = earliestStockout && earliestStockout < f.next_visit_date;
                  return (
                    <div style={{ fontSize: 11, marginTop: 2, color: mismatch ? COLORS.rust : COLORS.textDim, display: "flex", alignItems: "center", gap: 4 }}>
                      <CalendarCheck size={11} /> 次回訪問: {fmtDateFull(f.next_visit_date)}{mismatch && " (訪問予定より先に在庫切れの可能性)"}
                    </div>
                  );
                }
                if (hasCritical) return (<div style={{ fontSize: 11, marginTop: 2, color: COLORS.amber }}>訪問予定日が未設定です</div>);
                return null;
              })()}
            </div>
          </div>
          <Btn variant="danger" onClick={() => { if (confirm(`${f.name} を削除しますか？関連する在庫データも削除されます。`)) onDeleteFarm(f.id); }}><Trash2 size={13} /></Btn>
        </div>

        {items.length > 0 && (
          <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 4 }}>
            {items.map((s) => {
              const p = data.products.find((pp) => pp.id === s.productId);
              const unit = p?.unit || "";
              const remaining = s.projectedRemaining != null ? Math.round(s.projectedRemaining) : (s.latest ? s.latest.remaining : null);
              const color = STATUS_COLOR[s.status];
              return (
                <div key={s.id} onClick={() => onSelect(s.id)} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, padding: "6px 8px", borderRadius: 4, background: "#FFFDF6", border: `1px solid ${COLORS.border}`, cursor: "pointer", flexWrap: "wrap" }}>
                  <span style={{ width: 8, height: 8, borderRadius: "50%", background: color, flexShrink: 0 }} />
                  <div style={{ width: 110 }}><ProductChip name={p?.name || "?"} /></div>
                  <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 700, color: COLORS.text, whiteSpace: "nowrap" }}>{remaining != null ? `${remaining}${unit}` : "―"}</span>
                  <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 12, fontWeight: 600, color, whiteSpace: "nowrap" }}>{s.daysLeft != null ? `あと${Math.floor(s.daysLeft)}日` : "算出不可"}</span>
                  {s.sesameAlert && <SesameAlertBadge daysLeft={s.daysLeft} />}
                  {s.qtyAlert && <QtyAlertBadge qtyValue={s.qtyValue} unit={unit} />}
                  <span style={{ flex: 1 }} />
                  <button onClick={(e) => { e.stopPropagation(); onSelect(s.id); }} style={{ background: "transparent", border: "none", color: COLORS.steel, cursor: "pointer", fontSize: 12 }}>詳細</button>
                  <button onClick={(e) => { e.stopPropagation(); onDeleteStock(s.id); }} style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer" }}><X size={13} /></button>
                </div>
              );
            })}
          </div>
        )}

        {open && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Field label="次回訪問予定日"><input type="date" value={f.next_visit_date || ""} onChange={(e) => onUpdateVisitDate(f.id, e.target.value)} style={{ ...inputStyle, width: 160 }} /></Field>
              {f.next_visit_date && (<button onClick={() => onUpdateVisitDate(f.id, "")} style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer", fontSize: 12, marginTop: 16 }}>クリア</button>)}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
              <select value={productSel} onChange={(e) => setProductSel(e.target.value)} style={{ ...inputStyle, flex: 1 }}>
                <option value="">商品を選択して追加...</option>
                {data.products.filter((p) => !items.some((i) => i.productId === p.id)).map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
              </select>
              <input type="number" placeholder="初期残数(任意)" value={initRemaining} onChange={(e) => setInitRemaining(e.target.value)} style={{ ...inputStyle, width: 130 }} />
              <input type="date" value={initDate} onChange={(e) => setInitDate(e.target.value)} style={{ ...inputStyle, width: 140 }} />
              <Btn variant="primary" onClick={() => { onAddStock(f.id, productSel, initRemaining, initDate); setProductSel(""); setInitRemaining(""); setInitDate(todayStr()); }}><Plus size={13} /> 割当</Btn>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Panel title="農家を追加">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input value={newFarm} onChange={(e) => setNewFarm(e.target.value)} placeholder="農家名（例: 山田牧場）" style={{ ...inputStyle, flex: 2 }} />
          <input value={newRegion} onChange={(e) => setNewRegion(e.target.value)} placeholder="地域（例: 帯広地区）" style={{ ...inputStyle, flex: 1 }} />
          <Btn variant="primary" onClick={() => { onAddFarm(newFarm, "", newRegion); setNewFarm(""); setNewRegion(""); }}><Plus size={14} /> 追加</Btn>
        </div>
      </Panel>

      {data.farms.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input value={farmQuery} onChange={(e) => setFarmQuery(e.target.value)} placeholder="農家名で絞り込み" style={{ ...inputStyle, flex: 1, minWidth: 160 }} />
          <div style={{ display: "flex", gap: 4 }}>
            <button onClick={() => setSortMode("region")} style={sortBtnStyle(sortMode === "region")}>地域順</button>
            <button onClick={() => { resetDrag(); setSortMode("urgency"); }} style={sortBtnStyle(sortMode === "urgency")}>緊急度順</button>
          </div>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        {data.farms.length === 0 && <Empty text="農家が登録されていません" />}
        {data.farms.length > 0 && q && (sortMode === "region" ? visibleGroups.length === 0 : urgencyFarms.length === 0) && <Empty text="該当する農家がありません" />}
        {sortMode === "region" && visibleGroups.map(({ region, farms }) => {
          const isRegionDragOver = dragOverRegion === region && !dragOverId;
          return (
            <div key={region} data-region={region} style={{ borderRadius: 6, outline: isRegionDragOver ? `2px dashed ${COLORS.steel}` : "none", outlineOffset: 4 }}>
              <div style={{ ...HEAD_FONT, fontSize: 13, letterSpacing: "0.12em", color: COLORS.text, marginBottom: 8 }}>
                {region} <span style={{ fontSize: 11, fontWeight: 400 }}>（{farms.length}軒）</span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: farms.length === 0 ? 40 : undefined }}>
                {farms.length === 0 && (<div style={{ fontSize: 11, color: COLORS.textDim, fontStyle: "italic", padding: "8px 0" }}>（ここに農家をドラッグして移動できます）</div>)}
                {farms.map((f) => renderFarmCard(f, { draggable: true, showRegion: false }))}
              </div>
            </div>
          );
        })}
        {sortMode === "urgency" && urgencyFarms.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {urgencyFarms.map((f) => renderFarmCard(f, { draggable: false, showRegion: true }))}
          </div>
        )}
      </div>

      <CsvImportPanel onImport={onAddFarmsBulk} />
      <CsvExportPanel data={data} enrichedStocks={enrichedStocks} />
    </div>
  );
}

function CsvExportPanel({ data, enrichedStocks }) {
  const exportFarms = () => {
    const rows = data.farms.map((f) => [f.name, f.region || "", f.note || "", f.next_visit_date || ""]);
    downloadCsv("farms.csv", ["農家名", "地域", "メモ", "次回訪問予定日"], rows);
  };
  const exportLogs = () => {
    const farmName = (id) => data.farms.find((f) => f.id === id)?.name || "";
    const productInfo = (id) => data.products.find((p) => p.id === id) || { name: "", unit: "" };
    const rows = [];
    enrichedStocks.forEach((s) => {
      const p = productInfo(s.productId);
      (s.logs || []).forEach((l) => { rows.push([farmName(s.farmId), p.name, p.unit, l.date, l.remaining]); });
    });
    downloadCsv("stock-logs.csv", ["農家名", "商品名", "単位", "日付", "残数"], rows);
  };
  return (
    <Panel title="データをCSVでエクスポート">
      <div style={{ fontSize: 12, color: COLORS.textDim, marginBottom: 10 }}>バックアップやExcelでの分析用に、登録データをCSVファイルとして書き出せます。</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Btn onClick={exportFarms}><FileDown size={14} /> 農家一覧をエクスポート</Btn>
        <Btn onClick={exportLogs}><FileDown size={14} /> 残数記録の全履歴をエクスポート</Btn>
      </div>
    </Panel>
  );
}

function CsvImportPanel({ onImport }) {
  const [rows, setRows] = useState([]);
  const [headers, setHeaders] = useState([]);
  const [nameCol, setNameCol] = useState("");
  const [noteCol, setNoteCol] = useState("");
  const [regionCol, setRegionCol] = useState("");
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState(null);
  const [parseError, setParseError] = useState("");

  const parseCsv = (text) => {
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return { fields: [], rows: [] };
    const splitLine = (line) => line.split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
    const fields = splitLine(lines[0]);
    const rows = lines.slice(1).map((line) => {
      const cells = splitLine(line);
      const obj = {};
      fields.forEach((f, i) => { obj[f] = cells[i] ?? ""; });
      return obj;
    });
    return { fields, rows };
  };

  const handleFile = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setFileName(file.name); setResult(null); setParseError("");
    const reader = new FileReader();
    reader.onload = (ev) => {
      const { fields, rows } = parseCsv(ev.target.result);
      if (rows.length === 0) { setParseError("データを読み取れませんでした。1行目に見出し行があるCSVを指定してください。"); return; }
      setHeaders(fields); setRows(rows);
      const guessName = fields.find((h) => /名|farm|name|顧客|牧場/i.test(h));
      const guessRegion = fields.find((h) => /地域|エリア|region|area|地区/i.test(h));
      setNameCol(guessName || fields[0] || ""); setRegionCol(guessRegion || ""); setNoteCol("");
    };
    reader.readAsText(file, "UTF-8");
  };

  const preview = rows.slice(0, 5);
  const handleImport = async () => {
    if (!nameCol) return;
    const list = rows.map((r) => ({ name: r[nameCol], note: noteCol ? r[noteCol] : "", region: regionCol ? r[regionCol] : "" }));
    const res = await onImport(list);
    setResult(res);
  };

  return (
    <Panel title="CSVから顧客リストを取り込む">
      <div style={{ fontSize: 12, color: COLORS.textDim, marginBottom: 10 }}>農家名の列を含むCSVファイルを選択してください（1行目は見出し）。既に登録済みの農家名（完全一致）は重複登録されず、地域・メモに新しい情報があれば更新します。</div>
      <input type="file" accept=".csv" onChange={handleFile} style={{ fontSize: 12, color: COLORS.textDim }} />
      {parseError && <div style={{ color: COLORS.rust, fontSize: 12, marginTop: 8 }}>{parseError}</div>}
      {headers.length > 0 && (
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Field label="農家名の列（必須）"><select value={nameCol} onChange={(e) => setNameCol(e.target.value)} style={inputStyle}>{headers.map((h) => <option key={h} value={h}>{h}</option>)}</select></Field>
            <Field label="地域の列（任意）"><select value={regionCol} onChange={(e) => setRegionCol(e.target.value)} style={inputStyle}><option value="">（なし）</option>{headers.map((h) => <option key={h} value={h}>{h}</option>)}</select></Field>
            <Field label="メモ列（任意）"><select value={noteCol} onChange={(e) => setNoteCol(e.target.value)} style={inputStyle}><option value="">（なし）</option>{headers.map((h) => <option key={h} value={h}>{h}</option>)}</select></Field>
          </div>
          <div style={{ fontSize: 12, color: COLORS.textDim }}>{fileName} : {rows.length}件を検出</div>
          <table><thead><tr><th>農家名</th><th>地域</th><th>メモ</th></tr></thead><tbody>{preview.map((r, i) => (<tr key={i}><td>{r[nameCol] || "―"}</td><td>{regionCol ? (r[regionCol] || "―") : "―"}</td><td>{noteCol ? (r[noteCol] || "―") : "―"}</td></tr>))}</tbody></table>
          {rows.length > 5 && <div style={{ fontSize: 11, color: COLORS.textDim }}>...他 {rows.length - 5}件</div>}
          <Btn variant="primary" onClick={handleImport} style={{ alignSelf: "flex-start" }}><Plus size={14} /> {rows.length}件をインポート</Btn>
          {result != null && <div style={{ fontSize: 12, color: COLORS.sage }}>新規追加 {result.added}件 / 情報更新 {result.updated}件 / 変更なし {result.skipped}件</div>}
        </div>
      )}
    </Panel>
  );
}

function ProductsView({ data, enrichedStocks, farmName, onAddProduct, onDeleteProduct }) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("袋");
  const [openProductId, setOpenProductId] = useState(null);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Panel title="商品を追加">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="商品名（例: 配合飼料A）" style={{ ...inputStyle, flex: 2 }} />
          <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="単位" style={{ ...inputStyle, width: 90 }} />
          <Btn variant="primary" onClick={() => { onAddProduct(name, unit); setName(""); }}><Plus size={14} /> 追加</Btn>
        </div>
      </Panel>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {data.products.length === 0 && <Empty text="商品が登録されていません" />}
        {data.products.map((p) => {
          const open = openProductId === p.id;
          const stocksForProduct = enrichedStocks.filter((s) => s.productId === p.id);
          return (
            <div key={p.id} style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: "10px 14px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div onClick={() => setOpenProductId(open ? null : p.id)} style={{ cursor: "pointer" }}>
                  <ProductChip name={p.name} /> <span style={{ color: COLORS.textDim, fontSize: 12 }}>（単位: {p.unit}）</span>
                  <span style={{ color: COLORS.steel, fontSize: 12, marginLeft: 8 }}>{open ? "▲ 閉じる" : "▼ 分析を見る"}</span>
                </div>
                <Btn variant="danger" onClick={() => { if (confirm(`${p.name} を削除しますか？関連する在庫データも削除されます。`)) onDeleteProduct(p.id); }}><Trash2 size={13} /></Btn>
              </div>
              {open && (<ProductAnalysis product={p} stocksForProduct={stocksForProduct} farmName={farmName} />)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ProductAnalysis({ product, stocksForProduct, farmName }) {
  const ranking = useMemo(() => [...stocksForProduct].filter((s) => s.usage.value != null).sort((a, b) => b.usage.value - a.usage.value), [stocksForProduct]);
  const monthly = useMemo(() => computeMonthlyConsumption(stocksForProduct), [stocksForProduct]);

  return (
    <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <div style={{ ...HEAD_FONT, fontSize: 12, color: COLORS.text, marginBottom: 8 }}>農家別消費量ランキング</div>
        {ranking.length === 0 ? (<Empty text="使用量を算出できる記録がありません" />) : (
          <table>
            <thead><tr><th>順位</th><th>農家</th><th>1日の使用量</th><th>月あたりの使用量</th><th>現在の残数</th><th>残日数</th></tr></thead>
            <tbody>
              {ranking.map((s, i) => (
                <tr key={s.id}>
                  <td style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{i + 1}</td>
                  <td>{farmName(s.farmId)}</td>
                  <td style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{s.usage.value.toFixed(2)}{product.unit}/日</td>
                  <td style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{(s.usage.value * 30).toFixed(1)}{product.unit}/月</td>
                  <td style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{s.latest ? `${s.latest.remaining}${product.unit}` : "―"}</td>
                  <td><StatusBadge status={s.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div>
        <div style={{ ...HEAD_FONT, fontSize: 12, color: COLORS.text, marginBottom: 8 }}>月別消費量の推移（全農家合計）</div>
        {monthly.length === 0 ? (<Empty text="集計できる記録がまだありません" />) : (
          <div style={{ height: 200 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthly}>
                <CartesianGrid stroke="#D8CFB8" strokeDasharray="3 3" />
                <XAxis dataKey="month" stroke="#211D16" tick={{ fontSize: 11, fill: "#211D16" }} />
                <YAxis stroke="#211D16" tick={{ fontSize: 11, fill: "#211D16" }} />
                <Tooltip contentStyle={{ background: "#FBF8F0", border: `1px solid ${COLORS.border}`, borderRadius: 4, fontSize: 12, color: "#211D16" }} labelStyle={{ color: "#211D16" }} itemStyle={{ color: "#211D16" }} cursor={{ fill: "#EFE8D8" }} formatter={(v) => [`${v}${product.unit}`, "消費量"]} />
                <Bar dataKey="total" fill={COLORS.sage} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        <div style={{ fontSize: 10, color: COLORS.textDim, marginTop: 4 }}>※ 記録の間隔をもとにした概算値です（消費量は記録した日の月に計上しています）</div>
      </div>
    </div>
  );
}

function AlertsView({ items, enrichedStocks, farmName, productInfo, leadDays, setLeadDays, onSelect }) {
  const urgentForCalendar = items.filter((s) => s.stockoutDate);

  const upcomingDeliveries = useMemo(() => {
    const list = [];
    enrichedStocks.forEach((s) => {
      (s.planned_deliveries || []).forEach((d) => { list.push({ ...d, stockId: s.id, farmId: s.farmId, productId: s.productId }); });
    });
    return list.sort((a, b) => a.date.localeCompare(b.date));
  }, [enrichedStocks]);

  const handleBulkIcs = () => {
    const icsItems = urgentForCalendar.map((s) => {
      const alertDate = new Date(s.stockoutDate);
      alertDate.setDate(alertDate.getDate() - leadDays);
      const useDate = alertDate < new Date() ? s.stockoutDate : toLocalDateStr(alertDate);
      return { alertDate: useDate, title: `【在庫アラート】${farmName(s.farmId)} / ${productInfo(s.productId).name}`, details: `在庫切れ予測日: ${fmtDateFull(s.stockoutDate)}` };
    });
    if (icsItems.length === 0) return;
    downloadIcs(icsItems);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Panel title="アラート設定">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <Field label="在庫切れの何日前に通知するか"><input type="number" value={leadDays} onChange={(e) => setLeadDays(Number(e.target.value))} style={{ ...inputStyle, width: 80 }} /></Field>
          <Btn onClick={handleBulkIcs} style={{ marginTop: 18 }}><Download size={14} /> 対象アイテムを .ics で一括書き出し</Btn>
        </div>
      </Panel>
      {upcomingDeliveries.length > 0 && (
        <Panel title="今後の納品予定">
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {upcomingDeliveries.map((d) => (
              <div key={d.id} onClick={() => onSelect(d.stockId)} style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 13, cursor: "pointer", padding: "6px 0", borderBottom: `1px solid ${COLORS.border}44`, flexWrap: "wrap" }}>
                <div style={{ width: 100, fontFamily: "'IBM Plex Mono', monospace" }}>{fmtDateFull(d.date)}</div>
                <div style={{ width: 140 }}>{farmName(d.farmId)}</div>
                <div style={{ flex: 1, color: COLORS.textDim }}><ProductChip name={productInfo(d.productId).name} /></div>
                <div style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{d.quantity}{productInfo(d.productId).unit}</div>
              </div>
            ))}
          </div>
        </Panel>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {items.length === 0 && <Empty text="直近で在庫切れが近いアイテムはありません" />}
        {items.map((s) => {
          const product = productInfo(s.productId);
          const link = s.stockoutDate ? gcalUrl(`【在庫アラート】${farmName(s.farmId)} / ${product.name}`, s.stockoutDate, `在庫切れ予測日: ${fmtDateFull(s.stockoutDate)}`) : null;
          return (
            <div key={s.id} style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: "12px 16px", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
              <div style={{ width: 150 }}>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{farmName(s.farmId)}</div>
                <div style={{ fontSize: 12, color: COLORS.textDim }}><ProductChip name={product.name} /></div>
              </div>
              <div style={{ flex: 1, minWidth: 120 }}><Gauge_ daysLeft={s.daysLeft} status={s.status} /></div>
              <div style={{ fontSize: 12, color: COLORS.textDim, width: 110 }}>予測: {s.stockoutDate ? fmtDateFull(s.stockoutDate) : "―"}</div>
              <StatusBadge status={s.status} />
              {link && (<a href={link} target="_blank" rel="noopener noreferrer"><Btn variant="primary"><CalendarPlus size={13} /> 追加</Btn></a>)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ===== マップ: Supabase の visit_farms を表示・編集（フォロー/在庫アラートは派生判定） =====
const MAP_ZONES = ["全て", "北十勝", "西十勝", "南十勝", "東十勝", "釧路方面"];
const LEAFLET_CSS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
const LEAFLET_JS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";

function loadLeaflet() {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = LEAFLET_CSS;
    document.head.appendChild(link);
  }
  if (window.L) return Promise.resolve(window.L);
  return new Promise((resolve, reject) => {
    let script = document.querySelector(`script[src="${LEAFLET_JS}"]`);
    if (!script) {
      script = document.createElement("script");
      script.src = LEAFLET_JS;
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", () => (window.L ? resolve(window.L) : reject(new Error("Leaflet not available"))));
    script.addEventListener("error", () => reject(new Error("Leaflet load failed")));
  });
}

// ピン色: フォローあり（未完了タスク or follow_text）→赤／在庫アラートあり→黄／その他→青灰
function mapPinColor(info) {
  if (info && info.hasFollow) return MAP_PIN_COLORS.follow;
  if (info && info.stockAlerts && info.stockAlerts.length > 0) return MAP_PIN_COLORS.alert;
  return MAP_PIN_COLORS.other;
}
const MAP_PIN_COLORS = { follow: "#C8322B", alert: "#C99212", other: "#4A6B84" };

// 画面全体を覆うフォーム用の枠（地図より前面・下部ナビより前面）
function Overlay({ title, onClose, children }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1300, background: "rgba(33,29,22,.45)", display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "24px 12px" }}>
      <div style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderTop: `3px solid ${COLORS.text}`, borderRadius: 6, padding: 16, width: "100%", maxWidth: 520, display: "flex", flexDirection: "column", gap: 10, color: COLORS.text }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ ...HEAD_FONT, fontSize: 14, letterSpacing: "0.12em", color: COLORS.text }}>{title}</div>
          <button onClick={onClose} aria-label="閉じる" style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer", padding: 2 }}><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

// 牧場フォーム（マップ/フォロー共用）。initial があれば編集、onSave(payload) は成功で true を返す
function FarmForm({ initial, onSave, onClose }) {
  const isEdit = !!(initial && initial.id != null);
  const [name, setName] = useState(initial?.name || "");
  const [diaryName, setDiaryName] = useState(initial?.diary_name || "");
  const [address, setAddress] = useState("");
  const [area, setArea] = useState(initial?.area || "");
  const [zone, setZone] = useState(initial?.zone || zoneHintFor(initial?.area));
  const [lastVisit, setLastVisit] = useState(initial?.last_visit || "");
  const [note, setNote] = useState(initial?.note || "");
  const [lat, setLat] = useState(initial?.lat != null ? String(initial.lat) : "");
  const [lng, setLng] = useState(initial?.lng != null ? String(initial.lng) : "");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const onAreaChange = (v) => {
    setArea(v);
    const hint = zoneHintFor(v);
    if (hint) setZone(hint);
  };

  const searchAddress = async () => {
    const q = address.trim();
    if (!q) { setMsg("住所を入力してください"); return; }
    if (isOffline()) { setMsg("この操作はオンラインのときのみ可能です"); return; }
    setMsg("検索中...");
    try {
      const res = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`);
      const list = await res.json();
      const first = Array.isArray(list) ? list[0] : null;
      const coords = first && first.geometry && first.geometry.coordinates;
      if (!coords || coords.length < 2) { setMsg("位置が見つかりませんでした"); return; }
      setLng(String(coords[0]));
      setLat(String(coords[1]));
      setMsg(`位置を設定しました：${(first.properties && first.properties.title) || q}`);
    } catch (e) {
      setMsg("位置検索に失敗しました: " + e.message);
    }
  };

  const useCurrentLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) { setMsg("この端末では現在地を取得できません"); return; }
    setMsg("現在地を取得中...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(String(pos.coords.latitude));
        setLng(String(pos.coords.longitude));
        setMsg("現在地を設定しました");
      },
      (err) => setMsg("現在地の取得に失敗しました: " + err.message),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  const save = async () => {
    if (!name.trim()) { setMsg("牧場名は必須です"); return; }
    const latN = Number(lat);
    const lngN = Number(lng);
    if (lat.trim() === "" || lng.trim() === "" || !Number.isFinite(latN) || !Number.isFinite(lngN)) { setMsg("緯度・経度を数値で入力してください（住所検索か現在地でも設定できます）"); return; }
    const payload = {
      name: name.trim(),
      diary_name: diaryName.trim() || null,
      area: area.trim() || null,
      zone: zone || null,
      lat: latN,
      lng: lngN,
      last_visit: lastVisit || null,
      note: note.trim() || null,
    };
    setBusy(true);
    const ok = await onSave(payload);
    setBusy(false);
    if (ok) onClose();
  };

  const full = { ...inputStyle, width: "100%", boxSizing: "border-box" };
  return (
    <Overlay title={isEdit ? "牧場を編集" : "牧場を追加"} onClose={onClose}>
      <Field label="牧場名（必須）"><input value={name} onChange={(e) => setName(e.target.value)} style={full} /></Field>
      <Field label="日報名"><input value={diaryName} onChange={(e) => setDiaryName(e.target.value)} style={full} /></Field>
      <Field label="住所（位置検索用）">
        <div style={{ display: "flex", gap: 6 }}>
          <input value={address} onChange={(e) => setAddress(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 0 }} placeholder="例: 河東郡音更町..." />
          <Btn onClick={searchAddress} type="button"><Search size={13} /> 住所から位置を検索</Btn>
        </div>
      </Field>
      <Field label="市町村エリア"><input value={area} onChange={(e) => onAreaChange(e.target.value)} style={full} placeholder="例: 音更町" /></Field>
      <Field label="方面ゾーン">
        <select value={zone} onChange={(e) => setZone(e.target.value)} style={full}>
          <option value="">（未設定）</option>
          {FARM_ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
      </Field>
      <Field label="最終訪問日（任意）"><input type="date" value={lastVisit} onChange={(e) => setLastVisit(e.target.value)} style={full} /></Field>
      <Field label="メモ"><textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} style={{ ...full, resize: "vertical" }} /></Field>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
        <Field label="緯度（必須）"><input inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} style={{ ...inputStyle, width: 130 }} /></Field>
        <Field label="経度（必須）"><input inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} style={{ ...inputStyle, width: 130 }} /></Field>
        <Btn onClick={useCurrentLocation} type="button"><MapPin size={13} /> 現在地を使う</Btn>
      </div>
      {msg && <div style={{ fontSize: 12, color: COLORS.textDim }}>{msg}</div>}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 4 }}>
        <Btn onClick={onClose}>キャンセル</Btn>
        <Btn variant="primary" onClick={save} disabled={busy}>{busy ? "保存中..." : "保存"}</Btn>
      </div>
    </Overlay>
  );
}

function MapChip({ active, onClick, children }) {
  return (
    <button onClick={onClick} style={{ background: active ? COLORS.sage : COLORS.panelAlt, color: active ? "#fff" : COLORS.textDim, border: `1px solid ${active ? COLORS.sage : COLORS.border}`, borderRadius: 3, padding: "5px 12px", fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: "'IBM Plex Sans JP', sans-serif" }}>
      {children}
    </button>
  );
}

function MapView({ visitFarms, farmInfo, onAddFarm, onUpdateFarm, onDeleteFarm, onAddFollow }) {
  // id 昇順。ピン番号は id 順の連番（従来のピン番号と一致）
  const allFarms = useMemo(() => [...(visitFarms || [])].sort((a, b) => Number(a.id) - Number(b.id)), [visitFarms]);
  const infoOf = (f) => (farmInfo && farmInfo.get(f.id)) || { openTasks: [], stockAlerts: [], hasFollow: false };
  const [zone, setZone] = useState("全て");
  const [followOnly, setFollowOnly] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [farmForm, setFarmForm] = useState(null); // null | { initial }
  const [mapReady, setMapReady] = useState(false);
  const [loadError, setLoadError] = useState("");
  const mapDivRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const detailRef = useRef(null);

  const visibleFarms = useMemo(
    () => allFarms.filter((f) => (zone === "全て" || f.zone === zone) && (!followOnly || infoOf(f).hasFollow)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allFarms, zone, followOnly, farmInfo]
  );
  const selectedFarm = useMemo(() => visibleFarms.find((f) => f.id === selectedId) || null, [visibleFarms, selectedId]);

  // Leaflet読み込み＋地図生成（1回だけ）。アンマウント時に地図を破棄する。
  useEffect(() => {
    let cancelled = false;
    loadLeaflet()
      .then((L) => {
        if (cancelled || mapRef.current || !mapDivRef.current) return;
        const map = L.map(mapDivRef.current).setView([42.92, 143.20], 9);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map);
        layerRef.current = L.layerGroup().addTo(map);
        mapRef.current = map;
        setMapReady(true);
      })
      .catch(() => { if (!cancelled) setLoadError("地図ライブラリの読み込みに失敗しました。通信状況を確認してください。"); });
    return () => {
      cancelled = true;
      if (mapRef.current) { mapRef.current.remove(); mapRef.current = null; }
      layerRef.current = null;
    };
  }, []);

  // フィルタ変更時はマーカーレイヤーだけ作り直す
  useEffect(() => {
    if (!mapReady || !layerRef.current || !window.L) return;
    const L = window.L;
    const layer = layerRef.current;
    layer.clearLayers();
    visibleFarms.forEach((f) => {
      if (typeof f.lat !== "number" || typeof f.lng !== "number") return;
      const num = allFarms.indexOf(f) + 1;
      const sel = f.id === selectedId;
      const size = sel ? 38 : 26;
      const badgeStyle = [
        `width:${size}px`, `height:${size}px`, "border-radius:50%",
        `background:${mapPinColor(infoOf(f))}`, `border:${sel ? 3 : 2}px solid #fff`,
        "color:#fff", `font-size:${sel ? 14 : 11}px`, "font-weight:700",
        "display:flex", "align-items:center", "justify-content:center",
        `box-shadow:${sel ? "0 0 0 6px rgba(255,255,255,.35), 0 2px 10px rgba(0,0,0,.6)" : "0 1px 4px rgba(0,0,0,.45)"}`,
        "box-sizing:border-box",
      ].join(";");
      const icon = L.divIcon({
        className: "map-num-icon",
        html: `<div style="${badgeStyle}">${num}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const marker = L.marker([f.lat, f.lng], { icon, zIndexOffset: sel ? 1000 : 0 })
        .on("click", () => setSelectedId(f.id))
        .addTo(layer);
      if (sel) {
        marker.bindTooltip(
          L.tooltip({ permanent: true, direction: "top", offset: [0, -22], className: "map-name-tip" })
            .setContent(String(f.name || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])))
        );
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, visibleFarms, selectedId, allFarms, farmInfo]);

  // 地区・フォロー絞り込み変更時に地図の表示範囲を合わせる
  useEffect(() => {
    if (!mapReady || !mapRef.current || !window.L) return;
    const map = mapRef.current;
    const targets = visibleFarms.filter((t) => typeof t.lat === "number" && typeof t.lng === "number");
    if (zone === "全て" && !followOnly) {
      map.flyTo([42.92, 143.20], 9);
    } else if (targets.length === 1) {
      map.flyTo([targets[0].lat, targets[0].lng], 12);
    } else if (targets.length > 1) {
      const cLat = targets.reduce((s, t) => s + t.lat, 0) / targets.length;
      const cLng = targets.reduce((s, t) => s + t.lng, 0) / targets.length;
      map.flyTo([cLat, cLng], 11);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, zone, followOnly]);

  // 選択時に詳細パネルを画面内へスクロール
  useEffect(() => {
    if (selectedId != null && detailRef.current) detailRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [selectedId]);

  // 絞り込み・削除で非表示になった農家の詳細は閉じる
  useEffect(() => {
    if (selectedId != null && !selectedFarm) setSelectedId(null);
  }, [selectedId, selectedFarm]);

  const f = selectedFarm;
  const fInfo = f ? infoOf(f) : null;
  const linkStyle = { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 500, padding: "7px 12px", borderRadius: 4, textDecoration: "none", background: COLORS.panelAlt, color: COLORS.text, border: `1px solid ${COLORS.border}` };

  const handleDelete = async () => {
    if (!f) return;
    if (!window.confirm(`「${f.name}」を削除しますか？この操作は取り消せません。`)) return;
    const ok = await onDeleteFarm(f.id);
    if (ok) setSelectedId(null);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <style>{`.map-num-icon{background:none;border:none}.map-name-tip{background:#FBF8F0;color:#211D16;border:1px solid #211D16;border-radius:3px;box-shadow:none;font-weight:700}.map-name-tip:before{display:none}`}</style>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Btn variant="primary" onClick={() => setFarmForm({ initial: null })}><Plus size={14} /> 牧場を追加</Btn>
      </div>

      <Panel title="絞り込み">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {MAP_ZONES.map((z) => (
            <MapChip key={z} active={zone === z} onClick={() => setZone(z)}>{z}</MapChip>
          ))}
          <span style={{ width: 1, height: 20, background: COLORS.border, margin: "0 4px" }} />
          <MapChip active={followOnly} onClick={() => setFollowOnly((v) => !v)}>フォローありのみ</MapChip>
          <span style={{ marginLeft: "auto", fontSize: 13, color: COLORS.textDim, fontFamily: "'IBM Plex Mono', monospace" }}>
            {visibleFarms.length} / {allFarms.length} 件
          </span>
        </div>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 10, fontSize: 11, color: COLORS.textDim }}>
          {[[MAP_PIN_COLORS.follow, "フォローあり"], [MAP_PIN_COLORS.alert, "在庫アラート"], [MAP_PIN_COLORS.other, "その他"]].map(([c, label]) => (
            <span key={label} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: c, border: `1px solid ${COLORS.text}` }} />{label}
            </span>
          ))}
        </div>
        <div style={{ marginTop: 6, fontSize: 11, color: COLORS.textDim }}>番号はスペース版のピン番号と同じです。</div>
      </Panel>

      {loadError && <div style={{ color: COLORS.rust, fontSize: 12 }}>{loadError}</div>}
      <div style={{ position: "relative", zIndex: 0 }}>
        <div ref={mapDivRef} style={{ height: "55vh", borderRadius: 6, border: `1px solid ${COLORS.border}`, background: COLORS.panelAlt, overflow: "hidden" }} />
      </div>

      {f ? (
        <div ref={detailRef} style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: 16, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 16 }}>{`No.${allFarms.indexOf(f) + 1} `}{f.name}</div>
              <div style={{ fontSize: 12, color: COLORS.textDim }}>{[f.zone, f.area].filter(Boolean).join(" / ")}</div>
            </div>
            <button onClick={() => setSelectedId(null)} aria-label="閉じる" style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer", padding: 2 }}><X size={16} /></button>
          </div>
          <div style={{ fontSize: 13 }}><span style={{ color: COLORS.textDim }}>最終訪問：</span>{f.last_visit ? fmtDateFull(f.last_visit) : "未記録"}</div>
          <div style={{ fontSize: 13 }}>
            <span style={{ color: COLORS.textDim }}>フォロー：</span>
            {fInfo.openTasks.length > 0 ? (
              <ul style={{ margin: "2px 0 0", paddingLeft: 18, color: COLORS.rust }}>
                {fInfo.openTasks.map((t) => (
                  <li key={t.id}>{t.title}{t.due_date ? `（期限 ${fmtDateFull(t.due_date)}）` : ""}</li>
                ))}
              </ul>
            ) : f.follow_text ? (
              <span style={{ color: COLORS.rust }}>{f.follow_text}{f.follow_due ? `（期限 ${fmtDateFull(f.follow_due)}）` : ""}</span>
            ) : (
              <span>なし</span>
            )}
          </div>
          {fInfo.stockAlerts.length > 0 && (
            <div style={{ fontSize: 13 }}>
              <span style={{ color: COLORS.textDim }}>在庫アラート：</span>
              <ul style={{ margin: "2px 0 0", paddingLeft: 18, color: COLORS.amber }}>
                {fInfo.stockAlerts.map((a) => <li key={a.id}>{a.text}</li>)}
              </ul>
            </div>
          )}
          {f.note && <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}><span style={{ color: COLORS.textDim }}>メモ：</span>{f.note}</div>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
            {f.diary_url && <a href={f.diary_url} target="_blank" rel="noreferrer" style={linkStyle}><ExternalLink size={13} /> 日報を開く</a>}
            <a href={`https://www.google.com/maps/search/?api=1&query=${f.lat},${f.lng}`} target="_blank" rel="noreferrer" style={linkStyle}><MapPin size={13} /> Googleマップで開く</a>
            <a href={`https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lng}`} target="_blank" rel="noreferrer" style={linkStyle}>経路</a>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
            <Btn variant="primary" onClick={() => onAddFollow(f.diary_name || f.name)}><Plus size={14} /> フォローを追加</Btn>
            <Btn onClick={() => setFarmForm({ initial: f })}><Pencil size={13} /> 牧場を編集</Btn>
            <Btn variant="danger" onClick={handleDelete}><Trash2 size={13} /> 牧場を削除</Btn>
          </div>
        </div>
      ) : (
        <Empty text="ピンをタップすると農家の詳細を表示します" />
      )}

      {farmForm && (
        <FarmForm
          initial={farmForm.initial}
          onClose={() => setFarmForm(null)}
          onSave={(payload) => (farmForm.initial ? onUpdateFarm(farmForm.initial.id, payload) : onAddFarm(payload))}
        />
      )}
    </div>
  );
}

// ===== フォロー: follow_tasks / follow_notes の一覧・編集 =====
function TaskForm({ initial, visitFarms, onSave, onClose }) {
  const isEdit = !!(initial && initial.id != null);
  const linkedFarm = (customer) => (visitFarms || []).find((vf) => taskMatchesFarm({ customer }, vf));
  const [customer, setCustomer] = useState(initial?.customer || "");
  const [title, setTitle] = useState(initial?.title || "");
  const [kind, setKind] = useState(initial?.kind || "normal");
  const [category, setCategory] = useState(initial?.category || "");
  const [item, setItem] = useState(initial?.item || "");
  const [quantity, setQuantity] = useState(initial?.quantity || "");
  const [source, setSource] = useState(initial?.source || "");
  const [memo, setMemo] = useState(initial?.memo || "");
  const [dueDate, setDueDate] = useState(initial?.due_date || "");
  const [visitDate, setVisitDate] = useState(isEdit ? initial?.visit_date || "" : initial?.visit_date || todayStr());
  const [area, setArea] = useState(() => {
    if (isEdit) return initial?.area || "";
    return initial?.area || linkedFarm(initial?.customer || "")?.area || "";
  });
  const [areaTouched, setAreaTouched] = useState(isEdit);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const customerOptions = useMemo(() => {
    const set = new Set();
    (visitFarms || []).forEach((vf) => { if (vf.name) set.add(vf.name); if (vf.diary_name) set.add(vf.diary_name); });
    return [...set];
  }, [visitFarms]);

  const onCustomerChange = (v) => {
    setCustomer(v);
    if (!areaTouched) {
      const farm = linkedFarm(v);
      if (farm) setArea(farm.area || "");
    }
  };

  const save = async () => {
    if (!customer.trim()) { setMsg("訪問先を入力してください"); return; }
    if (!title.trim()) { setMsg("タイトルは必須です"); return; }
    const payload = {
      customer: customer.trim(),
      title: title.trim(),
      kind,
      category: category.trim() || null,
      item: item.trim() || null,
      quantity: String(quantity).trim() || null,
      source: source.trim() || null,
      memo: memo.trim() || null,
      due_date: dueDate || null,
      visit_date: visitDate || null,
      area: area.trim() || null,
    };
    setBusy(true);
    const ok = await onSave(payload);
    setBusy(false);
    if (ok) onClose();
  };

  const full = { ...inputStyle, width: "100%", boxSizing: "border-box" };
  return (
    <Overlay title={isEdit ? "フォローを編集" : "フォローを追加"} onClose={onClose}>
      <Field label="訪問先（必須）">
        <input list="fsg-follow-customers" value={customer} onChange={(e) => onCustomerChange(e.target.value)} style={full} />
        <datalist id="fsg-follow-customers">
          {customerOptions.map((n) => <option key={n} value={n} />)}
        </datalist>
      </Field>
      <Field label="タイトル（必須）"><input value={title} onChange={(e) => setTitle(e.target.value)} style={full} /></Field>
      <Field label="種別">
        <select value={kind} onChange={(e) => setKind(e.target.value)} style={full}>
          <option value="normal">通常</option>
          <option value="delivery">配送</option>
        </select>
      </Field>
      <Field label="カテゴリ"><input value={category} onChange={(e) => setCategory(e.target.value)} style={full} /></Field>
      <div style={{ display: "flex", gap: 8 }}>
        <div style={{ flex: 2 }}><Field label="品目"><input value={item} onChange={(e) => setItem(e.target.value)} style={full} /></Field></div>
        <div style={{ flex: 1 }}><Field label="数量"><input value={quantity} onChange={(e) => setQuantity(e.target.value)} style={full} /></Field></div>
      </div>
      <Field label="仕入先"><input value={source} onChange={(e) => setSource(e.target.value)} style={full} /></Field>
      <Field label="メモ"><textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={3} style={{ ...full, resize: "vertical" }} /></Field>
      <div style={{ display: "flex", gap: 8 }}>
        <div style={{ flex: 1 }}><Field label="期限"><input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} style={full} /></Field></div>
        <div style={{ flex: 1 }}><Field label="訪問日"><input type="date" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} style={full} /></Field></div>
      </div>
      <Field label="エリア"><input value={area} onChange={(e) => { setArea(e.target.value); setAreaTouched(true); }} style={full} /></Field>
      {msg && <div style={{ fontSize: 12, color: COLORS.rust }}>{msg}</div>}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 4 }}>
        <Btn onClick={onClose}>キャンセル</Btn>
        <Btn variant="primary" onClick={save} disabled={busy}>{busy ? "保存中..." : "保存"}</Btn>
      </div>
    </Overlay>
  );
}

function TaskCard({ task, notes, onUpdate, onEdit, onDelete, onAddNote, onDeleteNote }) {
  const [noteText, setNoteText] = useState("");
  const stages = normalizeStages(task.stages);
  const statusColor = TASK_STATUS_COLOR[task.status] || COLORS.gray;
  const overdue = task.status !== "done" && task.due_date && task.due_date < todayStr();

  const toggleStage = (i) => {
    const next = stages.map((v, idx) => (idx === i ? !v : v));
    onUpdate(task.id, { stages: next });
  };
  const submitNote = async () => {
    const ok = await onAddNote(task.id, noteText);
    if (ok) setNoteText("");
  };
  const handleDelete = () => {
    if (!window.confirm(`「${task.title}」を削除しますか？メモも一緒に削除されます。`)) return;
    onDelete(task.id);
  };

  return (
    <div style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: "13px 14px", display: "flex", flexDirection: "column", gap: 6, opacity: task.status === "done" ? 0.75 : 1 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, color: COLORS.textDim }}>{task.customer}</div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{task.title}</div>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
          {task.kind === "delivery" && (
            <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 3, background: COLORS.steel, color: "#fff" }}>配送</span>
          )}
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 600, padding: "3px 8px", borderRadius: 3, border: `1px solid ${statusColor}`, color: statusColor, background: `${statusColor}1A` }}>
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: statusColor }} />{TASK_STATUS_LABEL[task.status] || task.status}
          </span>
        </div>
      </div>

      {task.kind === "delivery" && (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 11, color: COLORS.textDim }}>段階</span>
          {stages.map((on, i) => (
            <button key={i} onClick={() => toggleStage(i)} title={`段階${i + 1}`} aria-label={`段階${i + 1}${on ? "（完了）" : ""}`} style={{ width: 18, height: 18, borderRadius: "50%", cursor: "pointer", padding: 0, border: `2px solid ${on ? COLORS.sage : COLORS.border}`, background: on ? COLORS.sage : "transparent" }} />
          ))}
        </div>
      )}

      {(task.due_date || task.item || task.quantity || task.category || task.source) && (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 12, color: COLORS.textDim }}>
          {task.due_date && <span style={{ color: overdue ? COLORS.rust : COLORS.text, fontWeight: overdue ? 700 : 400 }}>期限 {fmtDateFull(task.due_date)}</span>}
          {task.category && <span>{task.category}</span>}
          {(task.item || task.quantity) && <span>{[task.item, task.quantity].filter(Boolean).join(" × ")}</span>}
          {task.source && <span>仕入先: {task.source}</span>}
        </div>
      )}
      {task.memo && <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{task.memo}</div>}
      {task.notion_url && (
        <a href={task.notion_url} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: COLORS.steel, display: "inline-flex", alignItems: "center", gap: 4 }}><ExternalLink size={12} /> Notionで開く</a>
      )}

      <div style={{ borderTop: `1px solid ${COLORS.border}`, paddingTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
        {notes.map((n) => (
          <div key={n.id} style={{ display: "flex", alignItems: "flex-start", gap: 6, fontSize: 12 }}>
            <span style={{ color: COLORS.textDim, fontFamily: "'IBM Plex Mono', monospace", flexShrink: 0 }}>{n.created_at ? fmtDate(n.created_at) : ""}</span>
            <span style={{ flex: 1, whiteSpace: "pre-wrap" }}>{n.text}</span>
            <button onClick={() => { if (window.confirm("このメモを削除しますか？")) onDeleteNote(n.id); }} aria-label="メモを削除" style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer", padding: 0 }}><X size={13} /></button>
          </div>
        ))}
        <div style={{ display: "flex", gap: 6 }}>
          <input value={noteText} onChange={(e) => setNoteText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) submitNote(); }} placeholder="メモを追加" style={{ ...inputStyle, flex: 1, minWidth: 0, fontSize: 12 }} />
          <Btn onClick={submitNote} style={{ fontSize: 12, padding: "5px 10px" }}><Plus size={12} /> 追加</Btn>
        </div>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {TASK_STATUS.map(([key, label]) => {
          const active = task.status === key;
          const c = TASK_STATUS_COLOR[key];
          return (
            <button key={key} onClick={() => { if (!active) onUpdate(task.id, { status: key }); }} style={{ fontSize: 12, padding: "5px 10px", borderRadius: 4, cursor: active ? "default" : "pointer", background: active ? `${c}33` : "transparent", border: `1px solid ${active ? c : COLORS.border}`, color: active ? c : COLORS.textDim, fontWeight: active ? 700 : 400 }}>{label}</button>
          );
        })}
        <span style={{ flex: 1 }} />
        <Btn onClick={() => onEdit(task)} style={{ fontSize: 12, padding: "5px 10px" }}><Pencil size={12} /> 編集</Btn>
        <Btn variant="danger" onClick={handleDelete} style={{ fontSize: 12, padding: "5px 10px" }}><Trash2 size={12} /> 削除</Btn>
      </div>
    </div>
  );
}

function FollowView({ tasks, notes, visitFarms, draft, onConsumeDraft, onAddTask, onUpdateTask, onDeleteTask, onAddNote, onDeleteNote, onAddFarm }) {
  const [taskForm, setTaskForm] = useState(null); // null | { initial }
  const [farmForm, setFarmForm] = useState(null); // null | { initial }
  const [showDone, setShowDone] = useState(false);

  // マップから「フォローを追加」で来たらタスクフォームを customer 付きで開く
  useEffect(() => {
    if (!draft) return;
    setTaskForm({ initial: { customer: draft.customer || "" } });
    onConsumeDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const notesByTask = useMemo(() => {
    const m = new Map();
    (notes || []).forEach((n) => {
      if (!m.has(n.task_id)) m.set(n.task_id, []);
      m.get(n.task_id).push(n);
    });
    return m;
  }, [notes]);

  const openTasks = useMemo(() => (tasks || []).filter(isOpenTask).sort(compareTasksByDue), [tasks]);
  const doneTasks = useMemo(() => (tasks || []).filter((t) => !isOpenTask(t)).sort(compareTasksByDue), [tasks]);

  // 未完了タスクの customer がどの牧場にも結びつかないものを customer 単位で集約
  const unlinked = useMemo(() => {
    const counts = new Map();
    openTasks.forEach((t) => {
      if ((visitFarms || []).some((vf) => taskMatchesFarm(t, vf))) return;
      const key = t.customer || "";
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return [...counts.entries()].map(([customer, count]) => ({ customer, count }));
  }, [openTasks, visitFarms]);

  const cardProps = {
    onUpdate: onUpdateTask,
    onEdit: (t) => setTaskForm({ initial: t }),
    onDelete: onDeleteTask,
    onAddNote,
    onDeleteNote,
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {unlinked.length > 0 && (
        <Panel title="未連携の訪問先">
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {unlinked.map((u) => (
              <div key={u.customer} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                  <span style={{ fontWeight: 700 }}>{u.customer || "（訪問先なし）"}</span>
                  <span style={{ color: COLORS.textDim, marginLeft: 6 }}>{u.count}件</span>
                </div>
                <Btn onClick={() => setFarmForm({ initial: { name: u.customer } })} style={{ fontSize: 12, padding: "5px 10px" }}><MapPin size={12} /> 牧場を登録</Btn>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Btn variant="primary" onClick={() => setTaskForm({ initial: null })}><Plus size={14} /> フォローを追加</Btn>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {openTasks.length === 0 && <Empty text="未完了のフォローはありません" />}
        {openTasks.map((t) => <TaskCard key={t.id} task={t} notes={notesByTask.get(t.id) || []} {...cardProps} />)}
      </div>

      {doneTasks.length > 0 && (
        <div>
          <button onClick={() => setShowDone((v) => !v)} style={{ background: "transparent", border: "none", color: COLORS.textDim, cursor: "pointer", fontSize: 13, padding: 0, display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ display: "inline-block", transform: showDone ? "rotate(90deg)" : "none", transition: "transform .15s" }}>▶</span>
            完了済み（{doneTasks.length}件）
          </button>
          {showDone && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
              {doneTasks.map((t) => <TaskCard key={t.id} task={t} notes={notesByTask.get(t.id) || []} {...cardProps} />)}
            </div>
          )}
        </div>
      )}

      {taskForm && (
        <TaskForm
          initial={taskForm.initial}
          visitFarms={visitFarms}
          onClose={() => setTaskForm(null)}
          onSave={(payload) => (taskForm.initial && taskForm.initial.id != null ? onUpdateTask(taskForm.initial.id, payload) : onAddTask(payload))}
        />
      )}
      {farmForm && (
        <FarmForm initial={farmForm.initial} onClose={() => setFarmForm(null)} onSave={onAddFarm} />
      )}
    </div>
  );
}

// ===== 優先順位マトリクス: priority_tasks を緊急度×重要度の4象限で表示・編集 =====
const PRIORITY_QUADRANTS = [
  { q: 1, name: "すぐやる", axis: "重要×緊急", color: COLORS.rust, tint: "#F7E8E2" },
  { q: 2, name: "計画してやる", axis: "重要×緊急でない", color: COLORS.sage, tint: "#E6F0E4" },
  { q: 3, name: "手早く済ませる", axis: "緊急×重要でない", color: COLORS.amber, tint: "#F6ECD4" },
  { q: 4, name: "やらない・保留", axis: "どちらでもない", color: COLORS.gray || COLORS.textDim, tint: "#ECE8DE" },
];
const QUADRANT_MARKS = ["", "①", "②", "③", "④"];
function quadrantInfo(q) { return PRIORITY_QUADRANTS.find((x) => x.q === Number(q)) || PRIORITY_QUADRANTS[1]; }

// 期限までの日数（今日=0、期限切れは負）。due_date が無ければ null
function priorityDaysLeft(dueDate) {
  if (!dueDate) return null;
  return daysBetween(todayStr(), String(dueDate).slice(0, 10));
}
function fmtDueMD(dueDate) {
  const [, m, d] = String(dueDate).slice(0, 10).split("-");
  return `${Number(m)}/${Number(d)}`;
}
// due_date の早い順（期限なしは最後）→ sort_order → id
function comparePriorityTasks(a, b) {
  const da = a.due_date ? String(a.due_date).slice(0, 10) : null;
  const db = b.due_date ? String(b.due_date).slice(0, 10) : null;
  if (da !== db) {
    if (da == null) return 1;
    if (db == null) return -1;
    return da < db ? -1 : 1;
  }
  const sa = Number(a.sort_order) || 0;
  const sb = Number(b.sort_order) || 0;
  if (sa !== sb) return sa - sb;
  return Number(a.id) - Number(b.id);
}

// 見直し対象：review_date が今日以前の未完了タスク
function isReviewDue(t) {
  return !!(t && !t.done && t.review_date && String(t.review_date).slice(0, 10) <= todayStr());
}
// 象限内の並び：見直し対象 → 期限順 → その他
function compareQuadrantTasks(a, b) {
  const ra = isReviewDue(a) ? 0 : 1;
  const rb = isReviewDue(b) ? 0 : 1;
  if (ra !== rb) return ra - rb;
  return comparePriorityTasks(a, b);
}
const WEEK_MS = 7 * 86400000;

function DueBadge({ dueDate }) {
  const days = priorityDaysLeft(dueDate);
  if (days == null) return null;
  const c = days <= 0 ? COLORS.rust : days <= 3 ? COLORS.amber : COLORS.textDim;
  return <span style={{ flexShrink: 0, fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, fontWeight: 600, padding: "1px 6px", borderRadius: 3, border: `1px solid ${c}`, color: c, background: `${c}1A` }}>{fmtDueMD(dueDate)}</span>;
}

// ホーム：優先マトリクス①の要点（タップで優先タブへ）
function HomePrioritySummary({ tasks, onOpen }) {
  const q1Open = tasks.filter((t) => !t.done && quadrantInfo(t.quadrant).q === 1).sort(comparePriorityTasks);
  const nearDueCount = q1Open.filter((t) => { const d = priorityDaysLeft(t.due_date); return d != null && d <= 3; }).length;
  const reviewCount = tasks.filter(isReviewDue).length;
  const top = q1Open.slice(0, 3);
  const mono = { fontFamily: MONO, fontWeight: 700 };
  return (
    <div onClick={onOpen} style={{ cursor: "pointer" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap", paddingBottom: 6, borderBottom: `2px solid ${COLORS.text}` }}>
        <div style={{ ...HEAD_FONT, fontSize: 14, letterSpacing: "0.35em" }}>
          今日の優先①<span style={{ fontFamily: MONO, color: COLORS.rust, marginLeft: 4, letterSpacing: 0 }}>{q1Open.length}</span><span style={{ fontSize: 11, color: COLORS.rust, letterSpacing: 0 }}>件</span>
        </div>
        <div style={{ fontSize: 11, color: COLORS.sage, fontWeight: 700 }}>優先を開く →</div>
      </div>
      <div style={{ fontSize: 11, color: COLORS.textDim, marginTop: 5, display: "flex", gap: 12, flexWrap: "wrap" }}>
        <span>期限間近 <span style={{ ...mono, color: nearDueCount > 0 ? COLORS.rust : COLORS.text }}>{nearDueCount}</span>件</span>
        <span>見直し <span style={{ ...mono, color: reviewCount > 0 ? COLORS.sage : COLORS.text }}>{reviewCount}</span>件</span>
      </div>
      {top.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", marginTop: 2 }}>
          {top.map((t) => {
            const days = priorityDaysLeft(t.due_date);
            const near = days != null && days <= 3;
            return (
              <div key={t.id} style={{ display: "flex", alignItems: "baseline", gap: 8, fontSize: 13, padding: "8px 0", borderBottom: `1px solid ${COLORS.border}` }}>
                <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{t.title}</span>
                {t.due_date && <span style={{ flexShrink: 0, fontFamily: MONO, fontSize: 12, fontWeight: near ? 800 : 500, color: near ? COLORS.rust : COLORS.textDim }}>{fmtDueMD(t.due_date)}</span>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MatrixView({ tasks, loadFailed, onAdd, onUpdate, onDelete, followTasks, onOpenFollow }) {
  const [showDone, setShowDone] = useState(false);
  const [form, setForm] = useState(null); // null | { initial }
  const [draggedId, setDraggedId] = useState(null);
  const [dragOverQuadrant, setDragOverQuadrant] = useState(null);

  const byQuadrant = useMemo(() => {
    const m = new Map(PRIORITY_QUADRANTS.map((x) => [x.q, { open: [], done: [] }]));
    (tasks || []).forEach((t) => {
      const bucket = m.get(quadrantInfo(t.quadrant).q);
      (t.done ? bucket.done : bucket.open).push(t);
    });
    m.forEach((b) => { b.open.sort(compareQuadrantTasks); b.done.sort(comparePriorityTasks); });
    return m;
  }, [tasks]);

  // ①に参照表示するフォロータスク（未完了・期限3日以内／期限切れ含む）
  const followNearDue = useMemo(() => (followTasks || [])
    .filter((t) => t.status !== "done" && t.due_date && priorityDaysLeft(t.due_date) <= 3)
    .sort(compareTasksByDue), [followTasks]);

  // 今週終わらせたこと（completed_at が直近7日以内の完了タスク）
  const doneThisWeek = useMemo(() => {
    const now = Date.now();
    return (tasks || [])
      .filter((t) => t.done && t.completed_at && now - new Date(t.completed_at).getTime() <= WEEK_MS)
      .sort((a, b) => new Date(b.completed_at) - new Date(a.completed_at));
  }, [tasks]);

  // ドラッグで象限移動（農家タブと同じ setPointerCapture + elementFromPoint 方式）
  const resetDrag = () => { setDraggedId(null); setDragOverQuadrant(null); };
  const drag = {
    draggedId,
    start: (e, t) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDraggedId(t.id); },
    move: (e, t) => {
      if (draggedId !== t.id) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const qEl = el?.closest("[data-quadrant]");
      const q = qEl ? Number(qEl.getAttribute("data-quadrant")) : null;
      setDragOverQuadrant((cur) => (cur === q ? cur : q));
    },
    end: (e, t) => {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
      const target = dragOverQuadrant;
      const wasDragging = draggedId === t.id;
      resetDrag();
      if (!wasDragging || target == null) return;
      if (target === quadrantInfo(t.quadrant).q) return;
      onUpdate(t.id, { quadrant: target });
    },
    cancel: resetDrag,
  };

  const axisLabel = { fontSize: 11, color: COLORS.textDim, textAlign: "center", letterSpacing: 0.5 };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {loadFailed && (
        <div style={{ background: `${COLORS.amber}1A`, border: `1px solid ${COLORS.amber}66`, borderRadius: 4, color: COLORS.text, fontSize: 12, padding: "6px 10px" }}>
          優先順位テーブルが未作成です（SQLの実行待ち）
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: COLORS.textDim, cursor: "pointer" }}>
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} style={{ accentColor: COLORS.sage }} />
          完了を表示
        </label>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 8 }}>
        <div style={axisLabel}>緊急</div>
        <div style={axisLabel}>緊急でない</div>
        {PRIORITY_QUADRANTS.map((qd) => (
          <QuadrantPanel
            key={qd.q}
            quadrant={qd}
            open={byQuadrant.get(qd.q).open}
            done={showDone ? byQuadrant.get(qd.q).done : []}
            followItems={qd.q === 1 ? followNearDue : []}
            onOpenFollow={onOpenFollow}
            dragOver={draggedId != null && dragOverQuadrant === qd.q}
            drag={drag}
            onToggle={(t) => onUpdate(t.id, t.done ? { done: false, completed_at: null } : { done: true, completed_at: new Date().toISOString() })}
            onPromote={(t) => onUpdate(t.id, { quadrant: 1 })}
            onEdit={(t) => setForm({ initial: t })}
            onAddHere={() => setForm({ initial: { quadrant: qd.q } })}
          />
        ))}
      </div>
      {doneThisWeek.length > 0 && (
        <div style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderTop: `3px solid ${COLORS.sage}`, borderRadius: 6, padding: "8px 12px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, marginBottom: 4 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.sage }}>今週終わらせたこと</div>
            <div style={{ fontSize: 11, color: COLORS.textDim }}>今週<span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 700, color: COLORS.text }}>{doneThisWeek.length}</span>件完了</div>
          </div>
          {doneThisWeek.map((t) => (
            <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 0", borderBottom: `1px solid ${COLORS.border}55`, fontSize: 13 }}>
              <Check size={13} color={COLORS.sage} style={{ flexShrink: 0 }} />
              <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{t.title}</span>
              <span style={{ flexShrink: 0, fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, color: COLORS.textDim }}>{fmtDate(t.completed_at)}</span>
            </div>
          ))}
        </div>
      )}
      {form && (
        <PriorityTaskForm
          initial={form.initial}
          onClose={() => setForm(null)}
          onSave={(payload) => (form.initial && form.initial.id != null ? onUpdate(form.initial.id, payload) : onAdd(payload))}
          onDelete={form.initial && form.initial.id != null ? () => onDelete(form.initial.id) : null}
        />
      )}
    </div>
  );
}

function QuadrantPanel({ quadrant, open, done, followItems, onOpenFollow, dragOver, drag, onToggle, onPromote, onEdit, onAddHere }) {
  const c = quadrant.color;
  const reviewCount = open.filter(isReviewDue).length;
  return (
    <div data-quadrant={quadrant.q} style={{ minWidth: 0, background: quadrant.tint, border: `1px solid ${c}`, borderTop: `3px solid ${c}`, outline: dragOver ? `3px dashed ${COLORS.text}` : "none", outlineOffset: 2, borderRadius: 6, display: "flex", flexDirection: "column" }}>
      <div style={{ padding: "8px 10px", borderBottom: `1px solid ${c}55`, display: "flex", alignItems: "flex-start", gap: 7 }}>
        <span style={{ flexShrink: 0, width: 20, height: 20, borderRadius: "50%", background: c, color: "#fff", fontSize: 11, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>{quadrant.q}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ ...HEAD_FONT, fontSize: 13, letterSpacing: "0.1em", color: COLORS.text, overflowWrap: "anywhere" }}>{quadrant.name}</div>
          <div style={{ fontSize: 10, color: COLORS.textDim }}>{quadrant.axis}</div>
          {reviewCount > 0 && <div style={{ fontSize: 10, color: COLORS.sage, fontWeight: 600 }}>見直し{reviewCount}件</div>}
        </div>
        <span style={{ flexShrink: 0, fontFamily: "'IBM Plex Mono', monospace", fontSize: 12, fontWeight: 600, color: open.length > 0 ? COLORS.text : COLORS.textDim }}>{open.length}</span>
      </div>
      <div style={{ flex: 1, padding: "4px 8px", display: "flex", flexDirection: "column" }}>
        {open.length === 0 && done.length === 0 && followItems.length === 0 && <div style={{ color: COLORS.textDim, fontSize: 11, padding: "8px 2px", fontStyle: "italic" }}>なし</div>}
        {open.map((t) => <PriorityTaskRow key={t.id} task={t} quadrant={quadrant} drag={drag} onToggle={onToggle} onPromote={onPromote} onEdit={onEdit} />)}
        {done.map((t) => <PriorityTaskRow key={t.id} task={t} quadrant={quadrant} drag={drag} onToggle={onToggle} onPromote={onPromote} onEdit={onEdit} />)}
        {followItems.length > 0 && (
          <div style={{ marginTop: 6, paddingTop: 4 }}>
            <div style={{ fontSize: 10, color: COLORS.textDim, marginBottom: 3 }}>フォロー期限間近</div>
            {followItems.map((f) => (
              <button
                key={`follow-${f.id}`}
                type="button"
                onClick={onOpenFollow}
                style={{ display: "block", width: "100%", textAlign: "left", background: "transparent", border: `1px dashed ${COLORS.textDim}`, borderRadius: 4, padding: "5px 7px", marginBottom: 4, cursor: "pointer", color: COLORS.text, fontFamily: "'IBM Plex Sans JP', sans-serif" }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 9, fontWeight: 700, padding: "1px 5px", borderRadius: 3, border: `1px solid ${COLORS.steel}`, color: COLORS.steel }}>フォロー</span>
                  {f.customer && <span style={{ fontSize: 11, color: COLORS.textDim, overflowWrap: "anywhere" }}>{f.customer}</span>}
                  <DueBadge dueDate={f.due_date} />
                </div>
                <div style={{ fontSize: 12, lineHeight: 1.4, marginTop: 2, overflowWrap: "anywhere" }}>{f.title}</div>
              </button>
            ))}
          </div>
        )}
      </div>
      <button onClick={onAddHere} style={{ background: "transparent", border: "none", borderTop: `1px solid ${COLORS.border}`, color: c, cursor: "pointer", fontSize: 12, padding: "7px 0", fontFamily: "'IBM Plex Sans JP', sans-serif" }}>
        ＋ 追加
      </button>
    </div>
  );
}

function PriorityTaskRow({ task, quadrant, drag, onToggle, onPromote, onEdit }) {
  const days = priorityDaysLeft(task.due_date);
  const dueColor = days == null ? null : days <= 0 ? COLORS.rust : days <= 3 ? COLORS.amber : COLORS.textDim;
  const nearDue = !task.done && days != null && days <= 3 && (quadrant.q === 2 || quadrant.q === 4);
  const review = isReviewDue(task);
  const dragging = drag.draggedId === task.id;
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 5, padding: "6px 0", borderBottom: `1px solid ${COLORS.border}55`, opacity: dragging ? 0.4 : task.done ? 0.55 : 1, transition: "opacity .1s" }}>
      <span
        onPointerDown={(e) => drag.start(e, task)}
        onPointerMove={(e) => drag.move(e, task)}
        onPointerUp={(e) => drag.end(e, task)}
        onPointerCancel={drag.cancel}
        aria-label="ドラッグして象限を移動"
        style={{ flexShrink: 0, cursor: "grab", color: COLORS.textDim, display: "flex", touchAction: "none", marginTop: 1 }}
      >
        <GripVertical size={15} />
      </span>
      <input
        type="checkbox"
        checked={!!task.done}
        onChange={() => onToggle(task)}
        aria-label="完了"
        style={{ flexShrink: 0, marginTop: 2, width: 15, height: 15, accentColor: quadrant.color, cursor: "pointer" }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <button onClick={() => onEdit(task)} style={{ display: "block", width: "100%", textAlign: "left", background: "transparent", border: "none", padding: 0, cursor: "pointer", color: COLORS.text, fontSize: 13, lineHeight: 1.4, fontFamily: "'IBM Plex Sans JP', sans-serif", overflowWrap: "anywhere", whiteSpace: "normal", textDecoration: task.done ? "line-through" : "none" }}>
          {task.title}
        </button>
        {task.note && <div style={{ fontSize: 11, color: COLORS.textDim, marginTop: 2, overflowWrap: "anywhere", whiteSpace: "pre-wrap", textDecoration: task.done ? "line-through" : "none" }}>{task.note}</div>}
        {(dueColor || nearDue || review) && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 3 }}>
            {review && (
              <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 3, background: `${COLORS.sage}22`, color: COLORS.sage, border: `1px solid ${COLORS.sage}88` }}>見直し</span>
            )}
            {dueColor && (
              <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, fontWeight: 600, padding: "1px 6px", borderRadius: 3, border: `1px solid ${dueColor}`, color: dueColor, background: `${dueColor}1A` }}>{fmtDueMD(task.due_date)}</span>
            )}
            {nearDue && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onPromote(task); }}
                title="①すぐやる へ移動"
                style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 3, background: COLORS.rust, color: "#fff", border: "none", cursor: "pointer", fontFamily: "'IBM Plex Sans JP', sans-serif" }}
              >期限間近</button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function PriorityTaskForm({ initial, onSave, onDelete, onClose }) {
  const isEdit = !!(initial && initial.id != null);
  const [title, setTitle] = useState(initial?.title || "");
  const [quadrant, setQuadrant] = useState(quadrantInfo(initial?.quadrant ?? 2).q);
  const [dueDate, setDueDate] = useState(initial?.due_date ? String(initial.due_date).slice(0, 10) : "");
  const [note, setNote] = useState(initial?.note || "");
  const [reviewDate, setReviewDate] = useState(initial?.review_date ? String(initial.review_date).slice(0, 10) : "");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!title.trim()) { setMsg("タイトルは必須です"); return; }
    setBusy(true);
    const ok = await onSave({ title: title.trim(), quadrant, due_date: dueDate || null, review_date: reviewDate || null, note: note.trim() || null });
    setBusy(false);
    if (ok) onClose();
  };
  const remove = async () => {
    if (!onDelete) return;
    if (!window.confirm(`「${initial.title}」を削除しますか？`)) return;
    setBusy(true);
    const ok = await onDelete();
    setBusy(false);
    if (ok) onClose();
  };

  const full = { ...inputStyle, width: "100%", boxSizing: "border-box" };
  return (
    <Overlay title={isEdit ? "優先タスクを編集" : "優先タスクを追加"} onClose={onClose}>
      <Field label="タイトル（必須）"><input value={title} onChange={(e) => setTitle(e.target.value)} style={full} /></Field>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: COLORS.textDim }}>
        象限
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
          {PRIORITY_QUADRANTS.map((qd) => {
            const active = quadrant === qd.q;
            return (
              <button
                key={qd.q}
                type="button"
                onClick={() => setQuadrant(qd.q)}
                style={{ textAlign: "left", padding: "7px 9px", borderRadius: 4, cursor: "pointer", fontFamily: "'IBM Plex Sans JP', sans-serif", border: `1px solid ${active ? qd.color : COLORS.border}`, background: active ? qd.tint : COLORS.panelAlt, color: COLORS.text, outline: active ? `1px solid ${qd.color}` : "none" }}
              >
                <div style={{ fontSize: 13, fontWeight: 700 }}>{QUADRANT_MARKS[qd.q]} {qd.name}</div>
                <div style={{ fontSize: 10, opacity: active ? 0.8 : 0.7 }}>{qd.axis}</div>
              </button>
            );
          })}
        </div>
      </div>
      <Field label="期限（任意）"><input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} style={full} /></Field>
      <Field label="次に触る日（任意）"><input type="date" value={reviewDate} onChange={(e) => setReviewDate(e.target.value)} style={full} /></Field>
      <Field label="メモ（任意）"><textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} style={{ ...full, resize: "vertical" }} /></Field>
      {msg && <div style={{ fontSize: 12, color: COLORS.rust }}>{msg}</div>}
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}>
        {isEdit && onDelete && <Btn variant="danger" onClick={remove} disabled={busy}><Trash2 size={13} /> 削除</Btn>}
        <div style={{ flex: 1 }} />
        <Btn onClick={onClose}>キャンセル</Btn>
        <Btn variant="primary" onClick={save} disabled={busy}>{busy ? "保存中..." : "保存"}</Btn>
      </div>
    </Overlay>
  );
}
