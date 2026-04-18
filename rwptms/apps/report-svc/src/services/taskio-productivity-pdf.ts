import type {
  ProductivityExportBundle,
  ProductivityExportRowJson,
} from './productivity-export.types';

const ROWS_PAGE_FIRST = 28;
const ROWS_PAGE_NEXT = 46;

function escapePdfString(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r|\n/g, ' ');
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 3)}...`;
}

function scopeLabel(bundle: ProductivityExportBundle): string {
  const { mode, teamId, employeeUserId } = bundle.scope;
  if (mode === 'employee' && employeeUserId) {
    return `Scope: one employee (${truncate(employeeUserId, 14)})`;
  }
  if (mode === 'team' && teamId) {
    return `Scope: team ${truncate(teamId, 40)}`;
  }
  return 'Scope: whole organization';
}

function formatRow(r: ProductivityExportRowJson): string {
  const name = truncate(r.displayName, 18).padEnd(18, ' ');
  const pol = String(r.policyAdjustedProductivityScore ?? r.productivityPct ?? '-').slice(0, 6);
  const ai = `${r.activeHours.slice(0, 4)}/${r.idleHours.slice(0, 4)}`;
  const top = truncate(r.topApp ?? '-', 12);
  return `${r.reportDate} ${name} ${(r.attendanceStatus ?? '-').slice(0, 4).padEnd(4)} ${pol.padStart(6)} ${String(r.tasksCompleted ?? 0).padStart(2)} ${r.totalWorkHours.padStart(5)} ${ai} ${r.netOvertimeHours.padStart(5)} ${r.isLate ? 'Y' : 'N'} ${(r.scoreConfidence ?? '-').slice(0, 4)} ${top}`;
}

/** Assemble PDF 1.4 with objects 1..n and correct xref. */
function assemblePdf(objectBodies: string[]): Buffer {
  const header = '%PDF-1.4\n';
  let doc = header;
  const offsets: number[] = [];
  offsets[0] = 0;
  for (let i = 0; i < objectBodies.length; i++) {
    const num = i + 1;
    offsets[num] = Buffer.byteLength(doc, 'binary');
    doc += objectBodies[i];
  }
  const xrefStart = Buffer.byteLength(doc, 'binary');
  const n = objectBodies.length + 1;
  doc += `xref\n0 ${n}\n`;
  doc += '0000000000 65535 f \n';
  for (let i = 1; i < n; i++) {
    doc += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  doc += `trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(doc, 'binary');
}

function buildStreamPage1(
  bundle: ProductivityExportBundle,
  rows: ProductivityExportRowJson[],
  pageIndex1: number,
  totalPages: number,
): string {
  const { startDate, endDate } = bundle.period;
  const gen = bundle.generatedAtUtc.replace('T', ' ').slice(0, 19);
  const lines: string[] = [];

  lines.push('q');
  lines.push('0.10 0.36 0.68 rg');
  lines.push('0 698 612 94 re');
  lines.push('f');
  lines.push('Q');
  lines.push('BT');
  lines.push('/F2 22 Tf');
  lines.push('1 1 1 rg');
  lines.push('52 748 Td');
  lines.push(`(${escapePdfString('Taskio')}) Tj`);
  lines.push('/F2 13 Tf');
  lines.push('0 -28 Td');
  lines.push(`(${escapePdfString('Productivity report')}) Tj`);
  lines.push('/F1 9 Tf');
  lines.push('0 -22 Td');
  lines.push(`(${escapePdfString(`Period ${startDate} → ${endDate}`)}) Tj`);
  lines.push('0 -12 Td');
  lines.push(
    `(${escapePdfString(`Generated ${gen} UTC · Page ${pageIndex1} of ${totalPages}`)}) Tj`,
  );
  lines.push('0 -12 Td');
  lines.push(`(${escapePdfString(scopeLabel(bundle))}) Tj`);
  lines.push('ET');

  lines.push('BT');
  lines.push('/F2 11 Tf');
  lines.push('0.15 0.17 0.22 rg');
  lines.push('48 600 Td');
  lines.push(`(${escapePdfString('Summary')}) Tj`);
  lines.push('/F1 9 Tf');
  lines.push('0 -16 Td');
  lines.push(
    `(${escapePdfString(`Rows: ${bundle.summary.totalDailyRows} · People: ${bundle.summary.uniqueEmployees}`)}) Tj`,
  );
  const avg =
    bundle.summary.averagePolicyScorePct != null
      ? `${bundle.summary.averagePolicyScorePct}% avg policy score`
      : 'Avg policy score: n/a';
  lines.push('0 -12 Td');
  lines.push(`(${escapePdfString(avg)}) Tj`);
  for (const note of bundle.summary.notes) {
    lines.push('0 -12 Td');
    lines.push(`(${escapePdfString(truncate(note, 88))}) Tj`);
  }
  lines.push('ET');

  lines.push('BT');
  lines.push('/F2 10 Tf');
  lines.push('0.15 0.17 0.22 rg');
  lines.push('48 430 Td');
  lines.push(`(${escapePdfString('Daily detail')}) Tj`);
  lines.push('/F3 6.5 Tf');
  lines.push('0 -13 Td');
  lines.push('0.22 0.24 0.27 rg');
  lines.push(
    `(${escapePdfString('Date Name Att Pol% Tsks Hours A/Id OT L Conf TopApp')}) Tj`,
  );
  lines.push('0 -9 Td');
  lines.push('0.35 0.37 0.40 rg');
  if (rows.length === 0) {
    lines.push(`(${escapePdfString('No productivity rows in this range.')}) Tj`);
  } else {
    for (const r of rows) {
      lines.push('0 -8 Td');
      lines.push(`(${escapePdfString(truncate(formatRow(r), 118))}) Tj`);
    }
  }
  lines.push('ET');

  return lines.join('\n') + '\n';
}

function buildStreamContinuation(
  bundle: ProductivityExportBundle,
  rows: ProductivityExportRowJson[],
  pageIndex1: number,
  totalPages: number,
): string {
  const lines: string[] = [];
  lines.push('q');
  lines.push('0.10 0.36 0.68 rg');
  lines.push('0 720 612 52 re');
  lines.push('f');
  lines.push('Q');
  lines.push('BT');
  lines.push('/F2 14 Tf');
  lines.push('1 1 1 rg');
  lines.push('52 758 Td');
  lines.push(`(${escapePdfString('Taskio — continued')}) Tj`);
  lines.push('/F1 9 Tf');
  lines.push('0 -20 Td');
  lines.push(
    `(${escapePdfString(`Page ${pageIndex1} of ${totalPages} · ${scopeLabel(bundle)}`)}) Tj`,
  );
  lines.push('ET');

  lines.push('BT');
  lines.push('/F3 6.5 Tf');
  lines.push('0.22 0.24 0.27 rg');
  lines.push('48 700 Td');
  lines.push(
    `(${escapePdfString('Date Name Att Pol% Tsks Hours A/Id OT L Conf TopApp')}) Tj`,
  );
  lines.push('0 -9 Td');
  lines.push('0.35 0.37 0.40 rg');
  for (const r of rows) {
    lines.push('0 -8 Td');
    lines.push(`(${escapePdfString(truncate(formatRow(r), 118))}) Tj`);
  }
  lines.push('ET');

  return lines.join('\n') + '\n';
}

export function buildTaskioProductivityPdf(
  bundle: ProductivityExportBundle,
): Buffer {
  const all = bundle.rows;
  const chunks: ProductivityExportRowJson[][] = [];
  if (all.length === 0) {
    chunks.push([]);
  } else {
    chunks.push(all.slice(0, ROWS_PAGE_FIRST));
    for (let i = ROWS_PAGE_FIRST; i < all.length; i += ROWS_PAGE_NEXT) {
      chunks.push(all.slice(i, i + ROWS_PAGE_NEXT));
    }
  }
  const totalPages = Math.max(1, chunks.length);

  const pageStreams: string[] = [];
  for (let p = 0; p < chunks.length; p++) {
    const pageNum = p + 1;
    if (p === 0) {
      pageStreams.push(
        buildStreamPage1(bundle, chunks[p], pageNum, totalPages),
      );
    } else {
      pageStreams.push(
        buildStreamContinuation(bundle, chunks[p], pageNum, totalPages),
      );
    }
  }

  const P = chunks.length;
  const fontBase = 3 + 2 * P;
  const f1 = fontBase;
  const f2 = fontBase + 1;
  const f3 = fontBase + 2;

  const objects: string[] = [];

  const kids: string[] = [];
  for (let p = 0; p < P; p++) {
    kids.push(`${3 + 2 * p} 0 R`);
  }
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${P} >>\nendobj\n`,
  );

  for (let p = 0; p < P; p++) {
    const pageId = 3 + 2 * p;
    const contentId = 4 + 2 * p;
    const streamBody = pageStreams[p];
    const streamLen = Buffer.byteLength(streamBody, 'binary');
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R >> >> >>\nendobj\n`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamBody}endstream\nendobj\n`,
    );
  }

  objects.push(
    `${f1} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
  );
  objects.push(
    `${f2} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`,
  );
  objects.push(
    `${f3} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n`,
  );

  return assemblePdf(objects);
}
