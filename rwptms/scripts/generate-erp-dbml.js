#!/usr/bin/env node
/**
 * Generate docs/rwptms-erp.dbml from TypeORM *.entity.ts files.
 * Usage: node scripts/generate-erp-dbml.js
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const appsRoot = path.join(root, 'apps');
const outPath = path.join(root, 'docs', 'rwptms-erp.dbml');

const schemaMap = {
  'auth-svc': { schema: 'rwptms_auth', module: 'Auth & Identity', color: '#6366F1' },
  'user-svc': { schema: 'rwptms_users', module: 'Organization & HR Directory', color: '#0EA5E9' },
  'project-svc': { schema: 'rwptms_projects', module: 'Projects & Delivery', color: '#22C55E' },
  'task-svc': { schema: 'rwptms_tasks', module: 'Work Items & Issues', color: '#84CC16' },
  'time-svc': { schema: 'rwptms_time', module: 'Time, Attendance & Leave', color: '#F59E0B' },
  'agent-svc': { schema: 'rwptms_agent', module: 'Workforce Monitoring', color: '#EF4444' },
  'screenshot-svc': { schema: 'rwptms_screenshots', module: 'Workforce Monitoring', color: '#F43F5E' },
  'report-svc': { schema: 'rwptms_reports', module: 'Analytics & KPIs', color: '#A855F7' },
  'notif-svc': { schema: 'rwptms_notif', module: 'Notifications & Integrations', color: '#EC4899' },
  'admin-svc': { schema: 'rwptms_admin', module: 'Admin & Org Policy', color: '#64748B' },
  'comm-svc': { schema: 'rwptms_comm', module: 'Chat & Voice', color: '#14B8A6' },
  'meeting-svc': { schema: 'rwptms_meeting', module: 'Meetings', color: '#06B6D4' },
  'collab-svc': { schema: 'rwptms_collab', module: 'Realtime Collaboration', color: '#2DD4BF' },
  'notion-svc': { schema: 'rwptms_notion', module: 'Knowledge Base', color: '#8B5CF6' },
  'billing-svc': { schema: 'rwptms_billing', module: 'Billing & Entitlements', color: '#EAB308' },
  'platform-svc': { schema: 'rwptms_platform', module: 'Platform Ops', color: '#78716C' },
  'support-svc': { schema: 'rwptms_support', module: 'Support', color: '#FB923C' },
  'compliance-svc': { schema: 'rwptms_compliance', module: 'Compliance / GDPR', color: '#94A3B8' },
};

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, files);
    else if (e.name.endsWith('.entity.ts')) files.push(p);
  }
  return files;
}

function camelToSnake(s) {
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}

function mapType(typeormType, length, isArray) {
  let t = (typeormType || 'varchar').toLowerCase();
  if (t === 'character varying') t = 'varchar';
  if (t === 'timestamp with time zone') t = 'timestamptz';
  if (t === 'double precision' || t === 'float8' || t === 'float4' || t === 'real') t = 'float';
  if (t === 'bool') t = 'boolean';
  if (t === 'integer') t = 'int';
  if (t === 'simple-array' || t === 'simple_array') t = 'text';
  if (t === 'simple-json') t = 'jsonb';
  if (t === 'numeric' || t === 'decimal') t = 'decimal';
  if (t === 'varchar') t = length ? `varchar(${length})` : 'varchar';
  if (isArray) t = `${t}[]`;
  return t;
}

function looksLikeUuid(colName, prop, tsType, explicitType) {
  if (explicitType && explicitType !== 'uuid') return false;
  // External provider / protocol IDs are strings, not UUIDs
  if (
    /^(stripe_|livekit_|egress_|client_secret|secret_hash|token_hash|key_prefix)/.test(
      colName,
    )
  )
    return false;
  if (/stripe_|livekit_/.test(colName)) return false;
  if (['client_id', 'entity_id', 'external_id'].includes(colName)) return false;
  if (/^(clientId|entityId|externalId)$/i.test(prop || '')) return false;
  if (/uuid/i.test(tsType || '')) return true;
  if (colName === 'id') return true;
  if (/(^|_)id$/.test(colName)) return true;
  if (/Id$/.test(prop || '')) return true;
  return false;
}

function extractBalanced(str, startIdx) {
  let depth = 0;
  for (let i = startIdx; i < str.length; i++) {
    if (str[i] === '(') depth++;
    else if (str[i] === ')') {
      depth--;
      if (depth === 0) return str.slice(startIdx + 1, i);
    }
  }
  return '';
}

function parseObjectLiteral(optsStr) {
  const opts = {};
  if (!optsStr) return opts;
  const nameM = optsStr.match(/\bname:\s*['"]([^'"]+)['"]/);
  if (nameM) opts.name = nameM[1];
  const typeM = optsStr.match(/\btype:\s*['"]([^'"]+)['"]/);
  if (typeM) opts.type = typeM[1];
  const lenM = optsStr.match(/\blength:\s*(\d+)/);
  if (lenM) opts.length = parseInt(lenM[1], 10);
  if (/\bunique:\s*true/.test(optsStr)) opts.unique = true;
  if (/\bnullable:\s*true/.test(optsStr)) opts.nullable = true;
  if (/\barray:\s*true/.test(optsStr)) opts.array = true;
  if (/\bprimary:\s*true/.test(optsStr)) opts.primary = true;

  const defM = optsStr.match(/\bdefault:\s*/);
  if (defM) {
    const rest = optsStr.slice(defM.index + defM[0].length).trim();
    if (rest.startsWith("'") || rest.startsWith('"')) {
      const q = rest[0];
      const end = rest.indexOf(q, 1);
      if (end > 0) opts.default = rest.slice(1, end);
    } else if (/^(true|false)\b/.test(rest)) {
      opts.default = rest.match(/^(true|false)/)[1];
    } else if (/^\d+(\.\d+)?\b/.test(rest)) {
      opts.default = rest.match(/^\d+(\.\d+)?/)[0];
    } else if (!rest.startsWith('()')) {
      const ident = rest.match(/^([A-Za-z_][\w.]*)/);
      if (ident) {
        const last = ident[1].split('.').pop();
        if (last && /^[A-Z0-9_]+$/.test(last)) opts.default = last.toLowerCase();
      }
    }
  }
  return opts;
}

function parseEntity(filePath, service) {
  const src = fs.readFileSync(filePath, 'utf8');
  const entityIdx = src.indexOf('@Entity(');
  if (entityIdx < 0) return null;
  const entityArgs = extractBalanced(src, src.indexOf('(', entityIdx));
  let tableName = null;
  const simple = entityArgs.match(/^\s*['"]([^'"]+)['"]\s*$/);
  if (simple) tableName = simple[1];
  else {
    const named = entityArgs.match(/name:\s*['"]([^'"]+)['"]/);
    if (named) tableName = named[1];
  }
  if (!tableName) return null;

  const classM = src.match(/export class (\w+)/);
  const className = classM ? classM[1] : tableName;

  const uniques = [];
  const uniqueRe = /@Unique\(/g;
  let um;
  while ((um = uniqueRe.exec(src))) {
    const args = extractBalanced(src, um.index + '@Unique'.length);
    const arrM = args.match(/\[([^\]]+)\]/);
    if (!arrM) continue;
    const fields = arrM[1].split(',').map((s) => {
      const m = s.match(/['"]([^'"]+)['"]/);
      return m ? camelToSnake(m[1]) : null;
    }).filter(Boolean);
    if (fields.length) uniques.push(fields);
  }

  const columns = [];
  const relations = [];
  const relationProps = new Set();

  const joinRe = /@(ManyToOne|OneToOne)\(/g;
  let jm;
  while ((jm = joinRe.exec(src))) {
    const relType = jm[1];
    const relArgs = extractBalanced(src, jm.index + ('@' + relType).length);
    const targetM = relArgs.match(/\(\)\s*=>\s*(\w+)/);
    const targetClass = targetM ? targetM[1] : null;
    const onDeleteM = relArgs.match(/onDelete:\s*['"]([^'"]+)['"]/);
    const onDelete = onDeleteM ? onDeleteM[1] : null;
    const after = src.slice(jm.index, jm.index + 600);
    const jcIdx = after.indexOf('@JoinColumn(');
    if (jcIdx < 0) continue;
    const jcArgs = extractBalanced(after, jcIdx + '@JoinColumn'.length);
    const jcOpts = parseObjectLiteral(jcArgs);
    const propM = after.slice(jcIdx).match(/@JoinColumn\([\s\S]*?\)\s*(\w+)!/);
    if (propM) relationProps.add(propM[1]);
    const fkCol = jcOpts.name;
    if (!fkCol || !targetClass) continue;
    relations.push({
      column: fkCol,
      targetClass,
      relType,
      onDelete,
      unique: relType === 'OneToOne',
    });
  }

  // OneToMany props are not columns
  const otmRe = /@OneToMany\([\s\S]*?\)\s*(\w+)!/g;
  let otm;
  while ((otm = otmRe.exec(src))) relationProps.add(otm[1]);

  function addColumn(col) {
    const existing = columns.find((c) => c.name === col.name);
    if (existing) {
      Object.assign(existing, { ...existing, ...col, pk: existing.pk || col.pk });
      return;
    }
    columns.push(col);
  }

  let re = /@PrimaryGeneratedColumn\(/g;
  let m;
  while ((m = re.exec(src))) {
    const args = extractBalanced(src, m.index + '@PrimaryGeneratedColumn'.length);
    const after = src.slice(m.index + m[0].length + args.length + 1);
    const propM = after.match(/^\s*(\w+)!/);
    if (!propM) continue;
    const isUuid = !args.trim() || args.includes('uuid');
    addColumn({
      name: camelToSnake(propM[1]),
      prop: propM[1],
      type: isUuid ? 'uuid' : 'int',
      pk: true,
      note: 'auto-generated',
    });
  }

  re = /@PrimaryColumn\(/g;
  while ((m = re.exec(src))) {
    const args = extractBalanced(src, m.index + '@PrimaryColumn'.length);
    const after = src.slice(m.index + m[0].length + args.length + 1);
    const propM = after.match(/^\s*(\w+)!/);
    if (!propM) continue;
    const opts = parseObjectLiteral(args);
    let type = opts.type || (args.includes('uuid') ? 'uuid' : 'uuid');
    if (args.trim() === "'uuid'" || args.trim() === '"uuid"') type = 'uuid';
    addColumn({
      name: opts.name || camelToSnake(propM[1]),
      prop: propM[1],
      type: mapType(type, opts.length, opts.array),
      pk: true,
    });
  }

  for (const [dec, typ, note] of [
    ['CreateDateColumn', 'timestamptz', 'created'],
    ['UpdateDateColumn', 'timestamptz', 'updated'],
    ['DeleteDateColumn', 'timestamptz', 'soft-delete'],
  ]) {
    re = new RegExp(`@${dec}\\(`, 'g');
    while ((m = re.exec(src))) {
      const args = extractBalanced(src, m.index + (`@${dec}`).length);
      const after = src.slice(m.index + m[0].length + args.length + 1);
      const propM = after.match(/^\s*(\w+)!/);
      if (!propM) continue;
      const opts = parseObjectLiteral(args);
      addColumn({
        name: opts.name || camelToSnake(propM[1]),
        prop: propM[1],
        type: typ,
        note,
      });
    }
  }

  re = /@Column\(/g;
  while ((m = re.exec(src))) {
    const args = extractBalanced(src, m.index + '@Column'.length);
    let after = src.slice(m.index + m[0].length + args.length + 1);
    // Skip intermediate decorators (e.g. @Index()) between @Column and the property
    after = after.replace(/^(?:\s*@[A-Za-z]+(?:\([^)]*\))?)+\s*/, '\n');
    const propM = after.match(/^\s*(\w+)!\s*:\s*([^;\n]+)/);
    if (!propM) continue;
    const prop = propM[1];
    const tsType = propM[2].trim();
    if (relationProps.has(prop)) continue;

    const opts = parseObjectLiteral(args);
    const colName = opts.name || camelToSnake(prop);
    let typeormType = opts.type;

    if (!typeormType) {
      if (looksLikeUuid(colName, prop, tsType, null)) typeormType = 'uuid';
      else if (/^string(\s*\|\s*null)?$/.test(tsType) || /\bstring\b/.test(tsType)) typeormType = 'varchar';
      else if (/^number(\s*\|\s*null)?$/.test(tsType)) typeormType = 'int';
      else if (/^boolean(\s*\|\s*null)?$/.test(tsType)) typeormType = 'boolean';
      else if (/^Date(\s*\|\s*null)?$/.test(tsType)) typeormType = 'timestamptz';
      else if (/Record<|object|unknown/.test(tsType)) typeormType = 'jsonb';
      else if (/string\[\]/.test(tsType)) {
        typeormType = 'text';
        opts.array = true;
      } else if (/uuid\[\]/.test(tsType)) {
        typeormType = 'uuid';
        opts.array = true;
      } else {
        // Enum / branded types → varchar
        typeormType = opts.length ? 'varchar' : 'varchar';
      }
    }

    if (
      !opts.type &&
      looksLikeUuid(colName, prop, tsType, typeormType) &&
      typeormType === 'varchar'
    ) {
      typeormType = 'uuid';
    }

    // Never coerce known string provider ids to uuid when explicit varchar
    if (opts.type === 'varchar' || opts.type === 'text') {
      typeormType = opts.type;
    }

    addColumn({
      name: colName,
      prop,
      type: mapType(typeormType, opts.length, opts.array || /\[\]/.test(tsType)),
      unique: !!opts.unique,
      nullable: !!opts.nullable || /\|\s*null/.test(tsType),
      pk: !!opts.primary,
      default: opts.default,
    });
  }

  for (const r of relations) {
    if (!columns.some((c) => c.name === r.column)) {
      addColumn({
        name: r.column,
        prop: r.column,
        type: 'uuid',
        unique: !!r.unique,
        nullable: false,
        fk: true,
      });
    } else {
      const c = columns.find((c) => c.name === r.column);
      if (!c.type || c.type.startsWith('varchar')) c.type = 'uuid';
      if (r.unique) c.unique = true;
      c.fk = true;
    }
  }

  for (const c of columns) {
    if (
      c.type.startsWith('varchar') &&
      looksLikeUuid(c.name, c.prop || '', '', null)
    ) {
      c.type = 'uuid';
    }
  }

  return { service, tableName, className, columns, relations, uniques };
}

const allEntities = [];
for (const svc of Object.keys(schemaMap)) {
  for (const f of walk(path.join(appsRoot, svc, 'src', 'entities'))) {
    const ent = parseEntity(f, svc);
    if (ent) allEntities.push(ent);
  }
}

const classToTableByService = {};
for (const e of allEntities) {
  (classToTableByService[e.service] ||= {})[e.className] = e.tableName;
}

function escNote(s) {
  return String(s).replace(/'/g, "\\'");
}

const out = [];
out.push('// =============================================================================');
out.push('// RWPTMS / Taskio — ERP Database Schema (DBML)');
out.push('// Source of truth: TypeORM entities in apps/*/src/entities');
out.push('// Engine: PostgreSQL 16 | ORM: TypeORM');
out.push('// Architecture: one database per microservice (no cross-DB foreign keys)');
out.push('// Cross-service identity: logical UUID references (documented as comments)');
out.push('// Regenerate: node scripts/generate-erp-dbml.js');
out.push('// Visualize: https://dbdiagram.io  |  https://dbdocs.io');
out.push('// =============================================================================');
out.push('');
out.push('Project RWPTMS_ERP {');
out.push("  database_type: 'PostgreSQL'");
out.push("  Note: '''");
out.push('    Workforce productivity ERP (Auth, HR directory, Projects, Issues,');
out.push('    Time/Attendance, Monitoring, Billing, Meetings, Knowledge base).');
out.push('    Classic inventory / GL / procurement modules are not part of this system.');
out.push("  '''");
out.push('}');
out.push('');

const enums = [
  ['user_role', ['org_admin', 'manager', 'employee']],
  ['user_status', ['active', 'inactive', 'invited', 'suspended']],
  ['auth_user_status', ['active', 'invited', 'suspended', 'inactive', 'locked_temp']],
  ['issue_type', ['epic', 'story', 'task', 'bug', 'subtask']],
  ['issue_priority', ['Critical', 'High', 'Medium', 'Low', 'Trivial']],
  ['leave_type', ['vacation', 'sick', 'personal', 'unpaid', 'other']],
  ['leave_status', ['pending', 'approved', 'rejected']],
  ['work_session_status', ['active', 'on_break', 'completed']],
  ['subscription_status', ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused']],
  ['deployment_type', ['cloud_shared', 'cloud_dedicated', 'on_prem']],
  ['app_category', ['uncategorized', 'productive', 'unproductive', 'neutral']],
  ['support_ticket_status', ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed']],
];
out.push('// Application-level enums (stored as varchar in PostgreSQL)');
for (const [name, vals] of enums) {
  out.push(`Enum ${name} {`);
  for (const v of vals) out.push(`  ${v}`);
  out.push('}');
  out.push('');
}

const refs = [];
const logical = [];

for (const svc of Object.keys(schemaMap)) {
  const meta = schemaMap[svc];
  const ents = allEntities.filter((e) => e.service === svc);
  if (!ents.length) continue;

  out.push('// =============================================================================');
  out.push(`// ERP Module: ${meta.module}`);
  out.push(`// Service: ${svc}  |  Database: ${meta.schema}`);
  out.push('// =============================================================================');
  out.push('');
  out.push(`TableGroup ${meta.schema} [color: ${meta.color}] {`);
  for (const e of ents) out.push(`  ${e.tableName}`);
  out.push('}');
  out.push('');

  for (const e of ents) {
    out.push(`Table ${e.tableName} {`);
    const cols = [];
    const seen = new Set();
    for (const c of e.columns) {
      if (seen.has(c.name)) continue;
      seen.add(c.name);
      cols.push(c);
    }
    cols.sort((a, b) => (b.pk ? 1 : 0) - (a.pk ? 1 : 0));

    for (const c of cols) {
      const settings = [];
      if (c.pk) settings.push('pk');
      if (c.unique && !c.pk) settings.push('unique');
      if (c.nullable) settings.push('null');
      else if (!c.pk) settings.push('not null');
      if (c.default !== undefined && c.default !== null && c.default !== '') {
        const d = String(c.default);
        if (d === 'true' || d === 'false' || /^\d+(\.\d+)?$/.test(d)) settings.push(`default: ${d}`);
        else if (!/[{\\[()]/.test(d) && d.length < 80) settings.push(`default: '${d}'`);
      }
      if (e.tableName === 'users' && c.name === 'role') settings.push("note: 'enum user_role'");
      if (e.tableName === 'users' && c.name === 'status') settings.push("note: 'enum user_status'");
      if (e.tableName === 'auth_users' && c.name === 'status') settings.push("note: 'enum auth_user_status'");
      if (c.name === 'issue_type') settings.push("note: 'enum issue_type'");
      if (e.tableName === 'issues' && c.name === 'priority') settings.push("note: 'enum issue_priority'");
      if (c.note && !settings.some((s) => s.startsWith('note:'))) settings.push(`note: '${escNote(c.note)}'`);
      out.push(`  ${c.name} ${c.type}${settings.length ? ` [${settings.join(', ')}]` : ''}`);
    }

    const idx = [];
    for (const u of e.uniques) {
      const mapped = u.map((f) => {
        const hit = cols.find(
          (c) => c.name === f || camelToSnake(c.prop || '') === f || c.prop === f,
        );
        return hit ? hit.name : f;
      });
      idx.push(`    (${mapped.join(', ')}) [unique]`);
    }
    if (idx.length) {
      out.push('');
      out.push('  indexes {');
      out.push(...idx);
      out.push('  }');
    }

    out.push(`  Note: '${escNote(meta.module)} — ${svc}'`);
    out.push('}');
    out.push('');

    for (const r of e.relations) {
      const targetTable = classToTableByService[svc][r.targetClass];
      if (!targetTable) continue;
      const del = r.onDelete ? ` [delete: ${r.onDelete.toLowerCase()}]` : '';
      refs.push(`Ref: ${e.tableName}.${r.column} > ${targetTable}.id${del}`);
    }

    for (const c of cols) {
      const n = c.name;
      if (e.relations.some((r) => r.column === n)) continue;
      if (['organization_id', 'org_id'].includes(n) && svc !== 'user-svc')
        logical.push(`// Ref (logical): ${e.tableName}.${n} > organizations.id   // ${svc} → user-svc`);
      if (
        ['user_id', 'assignee_id', 'reporter_id', 'created_by', 'host_user_id', 'manager_id', 'actor_user_id', 'changed_by', 'lead_id', 'owner_id'].includes(n) &&
        svc !== 'user-svc'
      )
        logical.push(`// Ref (logical): ${e.tableName}.${n} > users.id   // ${svc} → user-svc`);
      if (n === 'auth_user_id')
        logical.push(`// Ref (logical): ${e.tableName}.${n} > auth_users.id   // ${svc} → auth-svc`);
      if (n === 'project_id' && svc !== 'project-svc')
        logical.push(`// Ref (logical): ${e.tableName}.${n} > projects.id   // ${svc} → project-svc`);
      if ((n === 'task_id' || n === 'issue_id') && svc !== 'task-svc')
        logical.push(`// Ref (logical): ${e.tableName}.${n} > issues.id   // ${svc} → task-svc`);
      if (n === 'work_session_id' && svc !== 'time-svc')
        logical.push(`// Ref (logical): ${e.tableName}.${n} > work_sessions.id   // ${svc} → time-svc`);
      if (n === 'meeting_id' && svc !== 'meeting-svc')
        logical.push(`// Ref (logical): ${e.tableName}.${n} > meetings.id   // ${svc} → meeting-svc`);
      if (n === 'sprint_id' && svc === 'task-svc')
        logical.push(`// Ref (logical): ${e.tableName}.${n} > sprints.id   // task-svc → project-svc`);
      if (n === 'version_id' && svc === 'task-svc')
        logical.push(`// Ref (logical): ${e.tableName}.${n} > project_versions.id   // task-svc → project-svc`);
      if (n === 'team_id' && svc !== 'user-svc')
        logical.push(`// Ref (logical): ${e.tableName}.${n} > teams.id   // ${svc} → user-svc`);
      if (n === 'whiteboard_id' && svc === 'meeting-svc')
        logical.push(`// Ref (logical): ${e.tableName}.${n} > whiteboards.id   // meeting-svc → collab-svc`);
    }
  }
}

out.push('// =============================================================================');
out.push('// Same-database foreign keys');
out.push('// =============================================================================');
out.push('');
for (const r of [...new Set(refs)].sort()) out.push(r);
out.push('');
out.push('// =============================================================================');
out.push('// Cross-service logical references (UUID matching only — not enforced by PostgreSQL)');
out.push('// =============================================================================');
out.push('');
for (const l of [...new Set(logical)].sort()) out.push(l);
out.push('');
out.push('// =============================================================================');
out.push('// ERP module → database map');
out.push('// =============================================================================');
out.push('// Auth & Identity           → rwptms_auth');
out.push('// Organization & HR         → rwptms_users');
out.push('// Projects & Delivery       → rwptms_projects');
out.push('// Work Items & Issues       → rwptms_tasks');
out.push('// Time / Attendance / Leave → rwptms_time');
out.push('// Workforce Monitoring      → rwptms_agent + rwptms_screenshots');
out.push('// Analytics & KPIs          → rwptms_reports');
out.push('// Notifications             → rwptms_notif');
out.push('// Admin & Policy            → rwptms_admin');
out.push('// Chat & Voice              → rwptms_comm');
out.push('// Meetings                  → rwptms_meeting');
out.push('// Realtime Collab           → rwptms_collab');
out.push('// Knowledge Base            → rwptms_notion');
out.push('// Billing & Entitlements    → rwptms_billing');
out.push('// Platform Ops              → rwptms_platform');
out.push('// Support                   → rwptms_support');
out.push('// Compliance / GDPR         → rwptms_compliance');
out.push('');

fs.writeFileSync(outPath, out.join('\n'));
console.log(`Wrote ${outPath}`);
console.log(`Tables: ${allEntities.length} | Same-DB refs: ${new Set(refs).size} | Logical refs: ${new Set(logical).size}`);
