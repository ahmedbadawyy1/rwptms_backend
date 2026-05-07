import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import type {
  ProductivityExportBundle,
  ProductivityExportRowJson,
  ProductivityExportUserSummaryJson,
} from './productivity-export.types';

/**
 * Hand-rolled PDF 1.4 builder for the manager-facing productivity report.
 *
 * Layout:
 * • Page 1: branded header (logo + title), KPI strip, attendance breakdown,
 *   productivity distribution, daily-detail table.
 * • Pages 2..N: slim continuation header + daily-detail table.
 * • Footer on every page: org · brand mark · page · generated timestamp.
 *
 * No external PDF deps: we render text/graphics/images by emitting raw PDF
 * content streams. The logo is embedded as a JPEG XObject (converted from
 * WebP at build time via `sharp`).
 */

// ─────────────────────────────────────────────────────────────────────────────
// Page geometry
// ─────────────────────────────────────────────────────────────────────────────
const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN_X = 40;
const HEADER_H = 92;
const FOOTER_H = 28;
const ROWS_PAGE_FIRST = 16;
const ROWS_PAGE_NEXT = 38;

// Brand palette (match the portal "indigo" theme: 0.16,0.20,0.50 ish)
const BRAND_PRIMARY = '0.10 0.13 0.34';     // header band
const BRAND_ACCENT = '0.36 0.43 0.92';      // accent stripe
const TEXT_INK = '0.13 0.15 0.21';          // body
const TEXT_SUBTLE = '0.42 0.46 0.55';       // captions
const TEXT_MUTED = '0.62 0.65 0.71';
const ROW_ALT = '0.96 0.97 0.99';           // zebra
const KPI_BG = '0.95 0.96 1.00';            // KPI card surface
const PILL_PRESENT = '0.85 0.95 0.85';
const PILL_LATE = '1.00 0.93 0.78';
const PILL_ABSENT = '0.99 0.86 0.86';
const PILL_LEAVE = '0.86 0.91 0.99';
const PILL_HOLIDAY = '0.94 0.89 0.99';
const PILL_OFF = '0.92 0.93 0.95';

// ─────────────────────────────────────────────────────────────────────────────
// Logo (loaded once, cached for the process lifetime)
// ─────────────────────────────────────────────────────────────────────────────
const LOGO_PATH = path.join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  'uploads',
  'full_logo_Nero_AI_Background_Remover_transparent.webp',
);
type LogoCache = { jpeg: Buffer; width: number; height: number } | null;
let LOGO: LogoCache = null;

async function loadLogo(): Promise<LogoCache> {
  if (LOGO !== null) return LOGO;
  try {
    if (!fs.existsSync(LOGO_PATH)) return null;
    const raw = fs.readFileSync(LOGO_PATH);
    // Flatten transparency onto the brand band color so the logo blends in.
    const r = Math.round(0.10 * 255);
    const g = Math.round(0.13 * 255);
    const b = Math.round(0.34 * 255);
    const img = sharp(raw)
      .flatten({ background: { r, g, b } })
      .resize({ height: 64, withoutEnlargement: true })
      .jpeg({ quality: 92 });
    const { data, info } = await img.toBuffer({ resolveWithObject: true });
    LOGO = { jpeg: data, width: info.width, height: info.height };
    return LOGO;
  } catch {
    LOGO = null;
    return LOGO;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Low-level PDF helpers
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Convert a string to a PDF-safe representation for Helvetica + WinAnsi.
 * - Replaces Unicode characters that are not in WinAnsi with ASCII equivalents
 *   so glyphs don't fall back to "missing glyph" / random chars.
 * - Escapes `\`, `(`, `)` and strips newlines.
 */
function escapePdfString(s: string): string {
  return s
    .replace(/\u2192|\u2794|\u279C|\u21D2|\u21A6/g, '->') // arrows
    .replace(/\u2014|\u2013/g, '-')                          // em / en dash
    .replace(/\u2026/g, '...')                                // ellipsis
    .replace(/\u2022/g, '*')                                  // bullet
    .replace(/[\u2018\u2019]/g, "'")                          // smart single quotes
    .replace(/[\u201C\u201D]/g, '"')                          // smart double quotes
    .replace(/\u00A0/g, ' ')                                  // nbsp
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[\r\n]/g, ' ');
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(1, max - 3))}...`;
}

function fmtPct(v: number | null | undefined, dp = 0): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v.toFixed(dp)}%`;
}

function fmtNum(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return String(v);
}

function fmtScore(label: string | null | undefined): string {
  if (!label) return '—';
  const trimmed = label.trim();
  return trimmed.length === 0 ? '—' : trimmed;
}

// ─────────────────────────────────────────────────────────────────────────────
// Drawing primitives (all return PDF content-stream lines)
// ─────────────────────────────────────────────────────────────────────────────
type Cmds = string[];

function fillRect(cmds: Cmds, x: number, y: number, w: number, h: number, color: string) {
  cmds.push('q', `${color} rg`, `${x} ${y} ${w} ${h} re`, 'f', 'Q');
}

function strokeRect(
  cmds: Cmds,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  lineWidth = 0.5,
) {
  cmds.push('q', `${color} RG`, `${lineWidth} w`, `${x} ${y} ${w} ${h} re`, 'S', 'Q');
}

function text(
  cmds: Cmds,
  x: number,
  y: number,
  font: 'F1' | 'F2' | 'F3',
  size: number,
  color: string,
  str: string,
) {
  cmds.push(
    'BT',
    `/${font} ${size} Tf`,
    `${color} rg`,
    `${x} ${y} Td`,
    `(${escapePdfString(str)}) Tj`,
    'ET',
  );
}

/** Right-aligned text — caller passes the right edge `xRight`; we approximate width with mono width. */
function textRight(
  cmds: Cmds,
  xRight: number,
  y: number,
  font: 'F1' | 'F2' | 'F3',
  size: number,
  color: string,
  str: string,
) {
  // Approximate Helvetica/Courier average char width: 0.5 em for sans, 0.6 em for mono.
  const k = font === 'F3' ? 0.6 : 0.52;
  const w = str.length * size * k;
  text(cmds, Math.max(MARGIN_X, xRight - w), y, font, size, color, str);
}

function pill(
  cmds: Cmds,
  x: number,
  y: number,
  label: string,
  value: string,
  bg: string,
  font: 'F1' | 'F2',
  size: number,
) {
  const txt = `${label} ${value}`;
  const w = Math.max(58, txt.length * size * 0.55 + 14);
  fillRect(cmds, x, y, w, 16, bg);
  text(cmds, x + 7, y + 5, font, size, TEXT_INK, txt);
  return w;
}

// ─────────────────────────────────────────────────────────────────────────────
// PDF object assembly
// ─────────────────────────────────────────────────────────────────────────────
type PdfObject = { id: number; body: string | Buffer };

function joinObjects(objects: PdfObject[]): Buffer {
  const header = Buffer.from('%PDF-1.4\n%\xff\xff\xff\xff\n', 'binary');
  const parts: Buffer[] = [header];
  const offsets: number[] = [0];
  let cursor = header.length;
  for (const obj of objects) {
    const buf = typeof obj.body === 'string' ? Buffer.from(obj.body, 'binary') : obj.body;
    offsets[obj.id] = cursor;
    parts.push(buf);
    cursor += buf.length;
  }
  const xrefStart = cursor;
  const total = objects.length + 1;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) {
    xref += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'binary'));
  return Buffer.concat(parts);
}

function makeContentStreamObject(id: number, lines: Cmds): PdfObject {
  const body = `${lines.join('\n')}\n`;
  const len = Buffer.byteLength(body, 'binary');
  return {
    id,
    body: `${id} 0 obj\n<< /Length ${len} >>\nstream\n${body}endstream\nendobj\n`,
  };
}

function makeImageObject(
  id: number,
  jpeg: Buffer,
  width: number,
  height: number,
): PdfObject {
  const dict = `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`;
  const head = Buffer.from(`${id} 0 obj\n${dict}\nstream\n`, 'binary');
  const tail = Buffer.from('\nendstream\nendobj\n', 'binary');
  return { id, body: Buffer.concat([head, jpeg, tail]) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Domain helpers
// ─────────────────────────────────────────────────────────────────────────────
function scopeLabel(bundle: ProductivityExportBundle): string {
  const { mode, teamId, employeeUserId } = bundle.scope;
  if (mode === 'employee' && employeeUserId)
    return `Employee: ${truncate(employeeUserId, 12)}`;
  if (mode === 'team' && teamId) return `Team: ${truncate(teamId, 12)}`;
  return 'Whole organization';
}

function statusPillColor(status: string | null | undefined): string {
  switch ((status ?? '').toLowerCase()) {
    case 'present':
      return PILL_PRESENT;
    case 'late':
      return PILL_LATE;
    case 'absent':
      return PILL_ABSENT;
    case 'leave':
    case 'on_leave':
      return PILL_LEAVE;
    case 'holiday':
      return PILL_HOLIDAY;
    case 'off_day':
    case 'off':
      return PILL_OFF;
    default:
      return ROW_ALT;
  }
}

function shortStatus(status: string | null | undefined): string {
  const s = (status ?? '').toLowerCase();
  if (s === 'present') return 'Present';
  if (s === 'late') return 'Late';
  if (s === 'absent') return 'Absent';
  if (s === 'leave' || s === 'on_leave') return 'Leave';
  if (s === 'holiday') return 'Holiday';
  if (s === 'off_day' || s === 'off') return 'Off';
  return '—';
}

// ─────────────────────────────────────────────────────────────────────────────
// Header / Footer / Sections
// ─────────────────────────────────────────────────────────────────────────────
function drawHeader(
  cmds: Cmds,
  bundle: ProductivityExportBundle,
  pageIndex1: number,
  totalPages: number,
  hasLogo: boolean,
  logoNaturalW: number,
  logoNaturalH: number,
  isContinuation: boolean,
) {
  const top = PAGE_H;
  const bandH = isContinuation ? 56 : HEADER_H;
  fillRect(cmds, 0, top - bandH, PAGE_W, bandH, BRAND_PRIMARY);
  fillRect(cmds, 0, top - bandH - 3, PAGE_W, 3, BRAND_ACCENT);

  // Logo (left)
  let titleX = MARGIN_X;
  if (hasLogo) {
    const renderH = isContinuation ? 32 : 48;
    const renderW = Math.max(
      40,
      Math.round((logoNaturalW / Math.max(1, logoNaturalH)) * renderH),
    );
    const logoX = MARGIN_X;
    const logoY = top - bandH + (bandH - renderH) / 2;
    cmds.push(
      'q',
      `${renderW} 0 0 ${renderH} ${logoX} ${logoY} cm`,
      '/Im0 Do',
      'Q',
    );
    titleX = MARGIN_X + renderW + 16;
  }

  // Title + subtitle
  const titleY = top - (isContinuation ? 28 : 42);
  text(
    cmds,
    titleX,
    titleY,
    'F2',
    isContinuation ? 14 : 22,
    '1 1 1',
    isContinuation ? 'Productivity report — continued' : 'Productivity report',
  );
  if (!isContinuation) {
    text(
      cmds,
      titleX,
      titleY - 18,
      'F1',
      9.5,
      '0.85 0.88 1.00',
      `Period ${bundle.period.startDate} to ${bundle.period.endDate}   |   ${scopeLabel(bundle)}`,
    );
    text(
      cmds,
      titleX,
      titleY - 31,
      'F1',
      8.5,
      '0.78 0.83 0.96',
      `Generated ${bundle.generatedAtUtc.replace('T', ' ').slice(0, 19)} UTC`,
    );
  }

  // Page indicator (right)
  textRight(
    cmds,
    PAGE_W - MARGIN_X,
    top - (isContinuation ? 34 : 30),
    'F2',
    11,
    '1 1 1',
    `Page ${pageIndex1} / ${totalPages}`,
  );
}

function drawFooter(cmds: Cmds, bundle: ProductivityExportBundle, pageIndex1: number, totalPages: number) {
  const y = 18;
  fillRect(cmds, 0, FOOTER_H - 2, PAGE_W, 0.6, BRAND_ACCENT);
  text(
    cmds,
    MARGIN_X,
    y,
    'F1',
    8,
    TEXT_SUBTLE,
    `Org ${truncate(bundle.organizationId, 14)}   |   Confidential - for management use`,
  );
  textRight(
    cmds,
    PAGE_W - MARGIN_X,
    y,
    'F1',
    8,
    TEXT_SUBTLE,
    `Page ${pageIndex1} / ${totalPages}`,
  );
}

function drawKpiStrip(cmds: Cmds, bundle: ProductivityExportBundle, yTop: number): number {
  const att = bundle.summary.attendanceSummary;
  const prod = bundle.summary.productivitySummary;
  const expected = att?.expectedWorkdays ?? 0;
  const total = att?.totalDays ?? bundle.summary.totalDailyRows ?? 0;
  const workdayComp = att?.workdayComplianceAvgPct ?? null;
  const cards: { label: string; value: string; sub?: string }[] = [
    {
      label: 'Workday compliance',
      value: expected > 0 ? fmtPct(workdayComp, 0) : 'N/A',
      sub:
        expected > 0
          ? `${expected} expected / ${total} total`
          : `0 expected workdays`,
    },
    {
      label: 'Productivity avg',
      value: fmtPct(prod?.avgScorePct ?? bundle.summary.averagePolicyScorePct ?? null, 1),
      sub: prod?.avgScorePct == null ? 'no measurable workdays' : undefined,
    },
    {
      label: 'Low confidence',
      value: fmtPct(prod?.lowConfidenceRatePct ?? null, 0),
      sub: 'of measured workdays',
    },
    {
      label: 'Exempt days',
      value: fmtNum(prod?.excludedExemptDays ?? null),
      sub: 'leave / holiday / off',
    },
  ];
  const gutter = 12;
  const totalW = PAGE_W - 2 * MARGIN_X;
  const cardW = (totalW - gutter * (cards.length - 1)) / cards.length;
  const cardH = 64;
  cards.forEach((c, i) => {
    const x = MARGIN_X + i * (cardW + gutter);
    fillRect(cmds, x, yTop - cardH, cardW, cardH, KPI_BG);
    fillRect(cmds, x, yTop - 4, cardW, 4, BRAND_ACCENT);
    text(cmds, x + 12, yTop - 22, 'F1', 8.5, TEXT_SUBTLE, c.label.toUpperCase());
    text(cmds, x + 12, yTop - 44, 'F2', 18, TEXT_INK, c.value);
    if (c.sub) {
      text(cmds, x + 12, yTop - 56, 'F1', 7.5, TEXT_SUBTLE, c.sub);
    }
  });
  return yTop - cardH - 14;
}

function drawAttendancePills(
  cmds: Cmds,
  bundle: ProductivityExportBundle,
  yTop: number,
): number {
  const att = bundle.summary.attendanceSummary;
  if (!att) return yTop;
  text(cmds, MARGIN_X, yTop, 'F2', 10, TEXT_INK, 'Attendance breakdown');
  const totalDays = att.totalDays ?? bundle.summary.totalDailyRows ?? 0;
  const expected = att.expectedWorkdays ?? 0;
  textRight(
    cmds,
    PAGE_W - MARGIN_X,
    yTop,
    'F1',
    8.5,
    TEXT_SUBTLE,
    `Expected workdays: ${expected} of ${totalDays} total`,
  );
  let x = MARGIN_X;
  const y = yTop - 18;
  const items: { label: string; n: number; bg: string }[] = [
    { label: 'Present', n: att.present, bg: PILL_PRESENT },
    { label: 'Late', n: att.late, bg: PILL_LATE },
    { label: 'Absent', n: att.absent, bg: PILL_ABSENT },
    { label: 'Leave', n: att.leave, bg: PILL_LEAVE },
    { label: 'Holiday', n: att.holiday, bg: PILL_HOLIDAY },
    { label: 'Off', n: att.offDay, bg: PILL_OFF },
  ];
  for (const it of items) {
    const w = pill(cmds, x, y, it.label, String(it.n), it.bg, 'F2', 8.5);
    x += w + 8;
  }
  return y - 14;
}

function drawDistribution(
  cmds: Cmds,
  bundle: ProductivityExportBundle,
  yTop: number,
): number {
  const prod = bundle.summary.productivitySummary;
  if (!prod) return yTop;
  text(cmds, MARGIN_X, yTop, 'F2', 10, TEXT_INK, 'Productivity distribution (excludes exempt days)');
  const trackY = yTop - 22;
  const trackX = MARGIN_X;
  const trackW = PAGE_W - 2 * MARGIN_X;
  const trackH = 6;
  fillRect(cmds, trackX, trackY, trackW, trackH, '0.90 0.92 0.96');
  // Mark p10, p50, p90
  const max = 100;
  const drawMark = (val: number | null, color: string) => {
    if (val == null || !Number.isFinite(val)) return;
    const x = trackX + (Math.max(0, Math.min(max, val)) / max) * trackW;
    fillRect(cmds, x - 0.6, trackY - 4, 1.2, trackH + 8, color);
  };
  drawMark(prod.p10, '0.95 0.55 0.20');
  drawMark(prod.p50, BRAND_ACCENT);
  drawMark(prod.p90, '0.18 0.66 0.40');
  // Labels under track
  const yLabel = trackY - 14;
  text(cmds, trackX, yLabel, 'F1', 8, TEXT_SUBTLE, `p10  ${fmtPct(prod.p10)}`);
  text(cmds, trackX + trackW / 2 - 30, yLabel, 'F1', 8, TEXT_SUBTLE, `p50  ${fmtPct(prod.p50)}`);
  textRight(cmds, trackX + trackW, yLabel, 'F1', 8, TEXT_SUBTLE, `p90  ${fmtPct(prod.p90)}`);
  return yLabel - 14;
}

// Daily detail table — fixed column geometry. All x are page-relative; widths
// chosen so the rightmost edge stays inside `PAGE_W - MARGIN_X` (= 572pt) with
// breathing room between columns so labels don't visually collide.
const COL = {
  date:   { x: MARGIN_X + 0,   w: 56, label: 'Date',     align: 'l' as const },
  user:   { x: MARGIN_X + 60,  w: 118, label: 'Employee', align: 'l' as const },
  status: { x: MARGIN_X + 184, w: 58,  label: 'Status',   align: 'l' as const },
  comp:   { x: MARGIN_X + 246, w: 44,  label: 'Comp%',    align: 'r' as const },
  prod:   { x: MARGIN_X + 294, w: 44,  label: 'Prod',     align: 'r' as const },
  tasks:  { x: MARGIN_X + 342, w: 30,  label: 'Tasks',    align: 'r' as const },
  active: { x: MARGIN_X + 376, w: 40,  label: 'Active',   align: 'r' as const },
  idle:   { x: MARGIN_X + 420, w: 36,  label: 'Idle',     align: 'r' as const },
  ot:     { x: MARGIN_X + 460, w: 30,  label: 'OT',       align: 'r' as const },
  conf:   { x: MARGIN_X + 498, w: 34,  label: 'Conf',     align: 'l' as const },
};

function drawTableHeader(cmds: Cmds, yTop: number): number {
  const headerH = 18;
  fillRect(cmds, MARGIN_X, yTop - headerH, PAGE_W - 2 * MARGIN_X, headerH, BRAND_PRIMARY);
  const yText = yTop - 12;
  for (const c of Object.values(COL)) {
    if (c.align === 'r') {
      textRight(cmds, c.x + c.w, yText, 'F2', 8.5, '1 1 1', c.label);
    } else {
      text(cmds, c.x, yText, 'F2', 8.5, '1 1 1', c.label);
    }
  }
  return yTop - headerH;
}

function drawTableRow(
  cmds: Cmds,
  yTop: number,
  r: ProductivityExportRowJson,
  zebra: boolean,
): number {
  const rowH = 14;
  if (zebra) {
    fillRect(cmds, MARGIN_X, yTop - rowH, PAGE_W - 2 * MARGIN_X, rowH, ROW_ALT);
  }
  const yText = yTop - 10;
  const muted = r.attendanceExempt ? TEXT_MUTED : TEXT_INK;

  text(cmds, COL.date.x, yText, 'F1', 8, TEXT_INK, r.reportDate);
  text(
    cmds,
    COL.user.x,
    yText,
    'F1',
    8,
    TEXT_INK,
    truncate(r.displayName ?? '—', 22),
  );

  // Status pill (small)
  const pillW = Math.min(COL.status.w - 2, 50);
  fillRect(
    cmds,
    COL.status.x,
    yTop - rowH + 2,
    pillW,
    rowH - 4,
    statusPillColor(r.attendanceStatus),
  );
  text(
    cmds,
    COL.status.x + 4,
    yText,
    'F2',
    7.5,
    TEXT_INK,
    shortStatus(r.attendanceStatus),
  );

  textRight(cmds, COL.comp.x + COL.comp.w, yText, 'F1', 8, TEXT_INK, fmtPct(r.attendanceCompliancePct, 0));
  textRight(cmds, COL.prod.x + COL.prod.w, yText, 'F2', 8, muted, fmtScore(r.productivityScoreLabel));
  textRight(cmds, COL.tasks.x + COL.tasks.w, yText, 'F1', 8, muted, fmtNum(r.tasksCompleted));
  textRight(cmds, COL.active.x + COL.active.w, yText, 'F3', 8, muted, r.activeHours);
  textRight(cmds, COL.idle.x + COL.idle.w, yText, 'F3', 8, muted, r.idleHours);
  textRight(cmds, COL.ot.x + COL.ot.w, yText, 'F3', 8, muted, r.netOvertimeHours);
  text(cmds, COL.conf.x, yText, 'F1', 8, TEXT_SUBTLE, (r.scoreConfidence ?? '—').slice(0, 6));

  return yTop - rowH;
}

function drawUserGroupBanner(
  cmds: Cmds,
  yTop: number,
  displayName: string,
  email: string | null,
  rowsCount: number,
): number {
  const h = 16;
  fillRect(cmds, MARGIN_X, yTop - h, PAGE_W - 2 * MARGIN_X, h, '0.92 0.93 0.99');
  fillRect(cmds, MARGIN_X, yTop - h, 3, h, BRAND_ACCENT);
  text(
    cmds,
    MARGIN_X + 10,
    yTop - 11,
    'F2',
    9,
    TEXT_INK,
    truncate(displayName, 36),
  );
  if (email) {
    text(
      cmds,
      MARGIN_X + 10 + 200,
      yTop - 11,
      'F1',
      8,
      TEXT_SUBTLE,
      truncate(email, 40),
    );
  }
  textRight(
    cmds,
    PAGE_W - MARGIN_X - 6,
    yTop - 11,
    'F1',
    8.5,
    TEXT_SUBTLE,
    `${rowsCount} day${rowsCount === 1 ? '' : 's'}`,
  );
  return yTop - h;
}

function drawTableEmpty(cmds: Cmds, yTop: number): number {
  const h = 60;
  fillRect(cmds, MARGIN_X, yTop - h, PAGE_W - 2 * MARGIN_X, h, '0.98 0.98 1.00');
  text(
    cmds,
    MARGIN_X + 14,
    yTop - 28,
    'F2',
    11,
    TEXT_INK,
    'No productivity rows in this range.',
  );
  text(
    cmds,
    MARGIN_X + 14,
    yTop - 44,
    'F1',
    9,
    TEXT_SUBTLE,
    'Try a wider date range, change scope, or wait for the daily aggregation cron (23:50 server time).',
  );
  return yTop - h;
}

function fmtPctOrDash(v: number | null, decimals: number): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return fmtPct(v, decimals);
}

// Per-user summary geometry: 7 generously sized columns instead of 10 cramped ones.
// Total content width = PAGE_W - 2 * MARGIN_X = 532pt. Sum below = 532.
const SUMMARY_COL = {
  employee: { x: MARGIN_X + 0,   w: 156, label: 'Employee',     align: 'l' as const },
  workdays: { x: MARGIN_X + 156, w: 56,  label: 'Workdays',     align: 'r' as const },
  comp:     { x: MARGIN_X + 212, w: 78,  label: 'Compliance',   align: 'r' as const },
  prod:     { x: MARGIN_X + 290, w: 70,  label: 'Productivity', align: 'r' as const },
  tasks:    { x: MARGIN_X + 360, w: 50,  label: 'Tasks',        align: 'r' as const },
  active:   { x: MARGIN_X + 410, w: 64,  label: 'Active h/day', align: 'r' as const },
  conf:     { x: MARGIN_X + 474, w: 58,  label: 'Low conf',     align: 'r' as const },
};

function drawUserSummaryTableHeader(cmds: Cmds, yTop: number): number {
  const headerH = 22;
  fillRect(cmds, MARGIN_X, yTop - headerH, PAGE_W - 2 * MARGIN_X, headerH, BRAND_PRIMARY);
  fillRect(cmds, MARGIN_X, yTop - headerH - 2, PAGE_W - 2 * MARGIN_X, 2, BRAND_ACCENT);
  const yText = yTop - 14;
  const fs = 9;
  for (const c of Object.values(SUMMARY_COL)) {
    if (c.align === 'r') {
      textRight(cmds, c.x + c.w - 4, yText, 'F2', fs, '1 1 1', c.label);
    } else {
      text(cmds, c.x + 6, yText, 'F2', fs, '1 1 1', c.label);
    }
  }
  return yTop - headerH;
}

function drawUserSummaryTableRow(
  cmds: Cmds,
  yTop: number,
  u: ProductivityExportUserSummaryJson,
  zebra: boolean,
): number {
  const rowH = 22;
  if (zebra) {
    fillRect(cmds, MARGIN_X, yTop - rowH, PAGE_W - 2 * MARGIN_X, rowH, ROW_ALT);
  }
  const yMain = yTop - 9;
  const ySub = yTop - 18;

  text(
    cmds,
    SUMMARY_COL.employee.x + 6,
    yMain,
    'F2',
    9,
    TEXT_INK,
    truncate(u.displayName ?? u.userId, 28),
  );
  if (u.email) {
    text(
      cmds,
      SUMMARY_COL.employee.x + 6,
      ySub,
      'F1',
      7.5,
      TEXT_SUBTLE,
      truncate(u.email, 32),
    );
  }

  // Workdays = "expected / total"
  textRight(
    cmds,
    SUMMARY_COL.workdays.x + SUMMARY_COL.workdays.w - 4,
    yMain,
    'F3',
    9.5,
    TEXT_INK,
    `${u.expectedWorkdays} / ${u.dayCount}`,
  );
  if (u.exemptDays > 0) {
    textRight(
      cmds,
      SUMMARY_COL.workdays.x + SUMMARY_COL.workdays.w - 4,
      ySub,
      'F1',
      7.5,
      TEXT_SUBTLE,
      `${u.exemptDays} exempt`,
    );
  }

  // Compliance — main number is the workday-only one (the "honest" KPI)
  const compMain =
    u.expectedWorkdays > 0 ? fmtPctOrDash(u.workdayComplianceAvgPct, 0) : 'N/A';
  const compSub = u.expectedWorkdays > 0 ? 'workdays' : 'no workdays';
  textRight(
    cmds,
    SUMMARY_COL.comp.x + SUMMARY_COL.comp.w - 4,
    yMain,
    'F2',
    11,
    TEXT_INK,
    compMain,
  );
  textRight(
    cmds,
    SUMMARY_COL.comp.x + SUMMARY_COL.comp.w - 4,
    ySub,
    'F1',
    7.5,
    TEXT_SUBTLE,
    compSub,
  );

  // Productivity avg
  const prodValue =
    u.productivityAvgPct == null
      ? 'N/A'
      : `${(Math.round(u.productivityAvgPct * 100) / 100).toFixed(1)}%`;
  textRight(
    cmds,
    SUMMARY_COL.prod.x + SUMMARY_COL.prod.w - 4,
    yMain,
    'F2',
    11,
    u.productivityAvgPct == null ? TEXT_MUTED : TEXT_INK,
    prodValue,
  );
  textRight(
    cmds,
    SUMMARY_COL.prod.x + SUMMARY_COL.prod.w - 4,
    ySub,
    'F1',
    7.5,
    TEXT_SUBTLE,
    u.productivityAvgPct == null ? 'no data' : 'avg',
  );

  // Tasks done
  textRight(
    cmds,
    SUMMARY_COL.tasks.x + SUMMARY_COL.tasks.w - 4,
    yMain,
    'F3',
    10,
    TEXT_INK,
    String(u.tasksCompletedSum),
  );
  textRight(
    cmds,
    SUMMARY_COL.tasks.x + SUMMARY_COL.tasks.w - 4,
    ySub,
    'F1',
    7.5,
    TEXT_SUBTLE,
    'done',
  );

  // Active h / day
  const activeText =
    u.avgActiveHoursPerDay == null || !Number.isFinite(u.avgActiveHoursPerDay)
      ? '—'
      : u.avgActiveHoursPerDay.toFixed(2);
  textRight(
    cmds,
    SUMMARY_COL.active.x + SUMMARY_COL.active.w - 4,
    yMain,
    'F3',
    10,
    TEXT_INK,
    activeText,
  );
  textRight(
    cmds,
    SUMMARY_COL.active.x + SUMMARY_COL.active.w - 4,
    ySub,
    'F1',
    7.5,
    TEXT_SUBTLE,
    'per day',
  );

  // Low confidence rate
  const confValue = fmtPctOrDash(u.lowConfidenceWorkdayPct, 0);
  textRight(
    cmds,
    SUMMARY_COL.conf.x + SUMMARY_COL.conf.w - 4,
    yMain,
    'F1',
    10,
    TEXT_INK,
    confValue,
  );
  textRight(
    cmds,
    SUMMARY_COL.conf.x + SUMMARY_COL.conf.w - 4,
    ySub,
    'F1',
    7.5,
    TEXT_SUBTLE,
    'of meas.',
  );

  return yTop - rowH;
}

function buildUserSummaryPage(
  bundle: ProductivityExportBundle,
  users: ProductivityExportUserSummaryJson[],
  pageIndex1: number,
  totalPages: number,
  logo: LogoCache,
  isFirstSummaryPage: boolean,
): Cmds {
  const cmds: Cmds = [];
  drawHeader(
    cmds,
    bundle,
    pageIndex1,
    totalPages,
    logo !== null,
    logo?.width ?? 0,
    logo?.height ?? 0,
    true,
  );
  // After the slim continuation header (56pt) leave room for an eyebrow + title.
  let y = PAGE_H - 56 - 24;
  if (isFirstSummaryPage) {
    text(cmds, MARGIN_X, y, 'F1', 8.5, TEXT_SUBTLE, 'PERIOD ROLL-UP');
    y -= 16;
    text(cmds, MARGIN_X, y, 'F2', 16, TEXT_INK, 'Per-user period summary');
    y -= 16;
    text(
      cmds,
      MARGIN_X,
      y,
      'F1',
      8.5,
      TEXT_SUBTLE,
      'One row per employee for the selected period. Compliance shows the workday-only average; Productivity excludes N/A days.',
    );
    y -= 18;
  } else {
    text(cmds, MARGIN_X, y, 'F2', 13, TEXT_INK, 'Per-user period summary (cont.)');
    y -= 18;
  }
  y = drawUserSummaryTableHeader(cmds, y);
  users.forEach((u, i) => {
    y = drawUserSummaryTableRow(cmds, y, u, i % 2 === 1);
  });
  drawFooter(cmds, bundle, pageIndex1, totalPages);
  return cmds;
}

function drawNotes(cmds: Cmds, bundle: ProductivityExportBundle, yTop: number): number {
  if (bundle.summary.notes.length === 0) return yTop;
  text(cmds, MARGIN_X, yTop, 'F2', 9, TEXT_INK, 'Notes');
  let y = yTop - 14;
  for (const note of bundle.summary.notes.slice(0, 6)) {
    text(cmds, MARGIN_X, y, 'F1', 8, TEXT_SUBTLE, `- ${truncate(note, 165)}`);
    y -= 11;
  }
  return y - 6;
}

// ─────────────────────────────────────────────────────────────────────────────
// Page composition
// ─────────────────────────────────────────────────────────────────────────────
function drawDailyRowsGrouped(
  cmds: Cmds,
  yTop: number,
  rows: ProductivityExportRowJson[],
  multiUser: boolean,
  totalUsersInBundle: number,
): number {
  let y = yTop;
  if (rows.length === 0) return y;

  if (!multiUser) {
    rows.forEach((r, i) => {
      y = drawTableRow(cmds, y, r, i % 2 === 1);
    });
    return y;
  }

  // Group consecutive rows by userId (rows are pre-sorted in the public entry).
  let i = 0;
  while (i < rows.length) {
    const current = rows[i];
    let j = i;
    while (j < rows.length && rows[j].userId === current.userId) j += 1;
    const groupRows = rows.slice(i, j);
    // Only show the banner if there are 2+ users in the whole bundle (avoid noise
    // when a chunk happens to contain only one user but the bundle has many).
    if (totalUsersInBundle > 1) {
      y = drawUserGroupBanner(
        cmds,
        y,
        current.displayName ?? current.userId,
        current.email ?? null,
        groupRows.length,
      );
    }
    groupRows.forEach((r, k) => {
      y = drawTableRow(cmds, y, r, k % 2 === 1);
    });
    i = j;
  }
  return y;
}

function buildPage1(
  bundle: ProductivityExportBundle,
  rows: ProductivityExportRowJson[],
  pageIndex1: number,
  totalPages: number,
  logo: LogoCache,
): Cmds {
  const cmds: Cmds = [];
  drawHeader(
    cmds,
    bundle,
    pageIndex1,
    totalPages,
    logo !== null,
    logo?.width ?? 0,
    logo?.height ?? 0,
    false,
  );

  // Body cursor starts under the header
  let y = PAGE_H - HEADER_H - 24;
  y = drawKpiStrip(cmds, bundle, y);
  y = drawAttendancePills(cmds, bundle, y);
  y = drawDistribution(cmds, bundle, y);

  const totalUsers = (bundle.userSummaries ?? []).length;
  const multiUser = totalUsers > 1;

  // Section title
  text(
    cmds,
    MARGIN_X,
    y,
    'F2',
    11,
    TEXT_INK,
    multiUser ? 'Daily detail (grouped by employee)' : 'Daily detail',
  );
  y -= 14;
  y = drawTableHeader(cmds, y);

  if (rows.length === 0) {
    y = drawTableEmpty(cmds, y);
  } else {
    y = drawDailyRowsGrouped(cmds, y, rows, multiUser, totalUsers);
  }

  drawNotes(cmds, bundle, y - 6);
  drawFooter(cmds, bundle, pageIndex1, totalPages);
  return cmds;
}

function buildContinuationPage(
  bundle: ProductivityExportBundle,
  rows: ProductivityExportRowJson[],
  pageIndex1: number,
  totalPages: number,
  logo: LogoCache,
): Cmds {
  const cmds: Cmds = [];
  drawHeader(
    cmds,
    bundle,
    pageIndex1,
    totalPages,
    logo !== null,
    logo?.width ?? 0,
    logo?.height ?? 0,
    true,
  );

  const totalUsers = (bundle.userSummaries ?? []).length;
  const multiUser = totalUsers > 1;

  let y = PAGE_H - 60 - 18;
  y = drawTableHeader(cmds, y);
  y = drawDailyRowsGrouped(cmds, y, rows, multiUser, totalUsers);
  drawFooter(cmds, bundle, pageIndex1, totalPages);
  return cmds;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API (async — needs to load the logo)
// ─────────────────────────────────────────────────────────────────────────────
export async function buildTaskioProductivityPdf(
  bundle: ProductivityExportBundle,
): Promise<Buffer> {
  const logo = await loadLogo();
  // For multi-user reports, group daily rows by employee so each person's days
  // sit together (much easier to scan than alternating rows by date).
  const uniqueEmployees = new Set(bundle.rows.map((r) => r.userId)).size;
  const groupedRows =
    uniqueEmployees > 1
      ? [...bundle.rows].sort((a, b) => {
          const an = (a.displayName ?? a.userId).toLowerCase();
          const bn = (b.displayName ?? b.userId).toLowerCase();
          if (an < bn) return -1;
          if (an > bn) return 1;
          return a.reportDate.localeCompare(b.reportDate);
        })
      : bundle.rows;
  const all = groupedRows;
  const dailyChunks: ProductivityExportRowJson[][] = [];
  if (all.length === 0) {
    dailyChunks.push([]);
  } else {
    dailyChunks.push(all.slice(0, ROWS_PAGE_FIRST));
    for (let i = ROWS_PAGE_FIRST; i < all.length; i += ROWS_PAGE_NEXT) {
      dailyChunks.push(all.slice(i, i + ROWS_PAGE_NEXT));
    }
  }
  const userSummaries = bundle.userSummaries ?? [];
  // Each summary row is now ~22pt (two-line) plus 24pt header, so 22 fits comfortably.
  const USERS_PER_PAGE = 22;
  const userChunks: ProductivityExportUserSummaryJson[][] = [];
  for (let i = 0; i < userSummaries.length; i += USERS_PER_PAGE) {
    userChunks.push(userSummaries.slice(i, i + USERS_PER_PAGE));
  }
  const dailyPageCount = Math.max(1, dailyChunks.length);
  const totalPages = dailyPageCount + userChunks.length;

  // Object id allocation:
  //   1: Catalog
  //   2: Pages
  //   3..(3+P-1): Page objects
  //   (3+P)..(3+2P-1): Content streams
  //   3+2P: Image (optional)
  //   3+2P (or +1): F1, F2, F3
  const P = totalPages;
  const objects: PdfObject[] = [];
  const kidIds: number[] = [];
  const contentIds: number[] = [];
  for (let i = 0; i < P; i++) {
    kidIds.push(3 + i);
    contentIds.push(3 + P + i);
  }
  let nextId = 3 + 2 * P;
  let imageId: number | null = null;
  if (logo) {
    imageId = nextId++;
  }
  const f1Id = nextId++;
  const f2Id = nextId++;
  const f3Id = nextId++;

  // 1: Catalog
  objects.push({
    id: 1,
    body: `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
  });
  // 2: Pages
  objects.push({
    id: 2,
    body: `2 0 obj\n<< /Type /Pages /Kids [${kidIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${P} >>\nendobj\n`,
  });

  // 3..(3+P-1): Page objects
  for (let i = 0; i < P; i++) {
    const pageId = kidIds[i];
    const contentId = contentIds[i];
    const xobj = imageId ? `/XObject << /Im0 ${imageId} 0 R >>` : '';
    objects.push({
      id: pageId,
      body:
        `${pageId} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R ` +
        `/MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
        `/Contents ${contentId} 0 R ` +
        `/Resources << /Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R >> ${xobj} >> >>\n` +
        `endobj\n`,
    });
  }

  // Content streams
  for (let i = 0; i < P; i++) {
    let cmds: Cmds;
    if (i < dailyChunks.length) {
      cmds =
        i === 0
          ? buildPage1(bundle, dailyChunks[i], i + 1, P, logo)
          : buildContinuationPage(bundle, dailyChunks[i], i + 1, P, logo);
    } else {
      const summaryIndex = i - dailyChunks.length;
      cmds = buildUserSummaryPage(
        bundle,
        userChunks[summaryIndex],
        i + 1,
        P,
        logo,
        summaryIndex === 0,
      );
    }
    objects.push(makeContentStreamObject(contentIds[i], cmds));
  }

  // Optional image XObject
  if (logo && imageId !== null) {
    objects.push(makeImageObject(imageId, logo.jpeg, logo.width, logo.height));
  }

  // Fonts
  objects.push({
    id: f1Id,
    body: `${f1Id} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`,
  });
  objects.push({
    id: f2Id,
    body: `${f2Id} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`,
  });
  objects.push({
    id: f3Id,
    body: `${f3Id} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj\n`,
  });

  // Sort objects by id for predictable byte layout (joinObjects expects in-order ids).
  objects.sort((a, b) => a.id - b.id);
  return joinObjects(objects);
}
