import { config as loadEnv } from 'dotenv';
import { Client } from 'pg';

loadEnv();

const DB_URL_VARS = [
  'AUTH_DB_URL',
  'USERS_DB_URL',
  'PROJECTS_DB_URL',
  'TASKS_DB_URL',
  'TIME_DB_URL',
  'AGENT_DB_URL',
  'SCREENSHOTS_DB_URL',
  'REPORTS_DB_URL',
  'NOTIF_DB_URL',
  'ADMIN_DB_URL',
  'COMM_DB_URL',
] as const;

const USER_A_ID_DEFAULT = '315c5739-4aa9-4d97-8bbe-1753a20181d4';
const USER_B_ID_DEFAULT = '12222e12-a188-4413-b483-746ab73bb6f3';

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return undefined;
  return process.argv[idx + 1];
}

function getIntArg(flag: string, fallback: number): number {
  const raw = getArg(flag);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function quoteSqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

async function cleanupGeneratedData(dbLabel: string, dbUrl: string, orgId: string) {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const cleanupSql = `
DO $$
DECLARE
  v_org_id text := ${quoteSqlLiteral(orgId)};
  v_tbl record;
  v_where text;
  v_sql text;
BEGIN
  FOR v_tbl IN
    SELECT
      c.table_schema,
      c.table_name,
      max(c.data_type) FILTER (WHERE c.column_name = 'org_id') AS org_id_data_type,
      max(c.data_type) FILTER (WHERE c.column_name = 'organization_id') AS organization_id_data_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
    GROUP BY c.table_schema, c.table_name
    ORDER BY c.table_name
  LOOP
    v_where := '';

    IF v_tbl.organization_id_data_type IS NOT NULL THEN
      v_where := v_where || 'organization_id = ' ||
        CASE
          WHEN v_tbl.organization_id_data_type = 'uuid' THEN '$1::uuid'
          ELSE '$1::text'
        END;
    ELSIF v_tbl.org_id_data_type IS NOT NULL THEN
      v_where := v_where || 'org_id = ' ||
        CASE
          WHEN v_tbl.org_id_data_type = 'uuid' THEN '$1::uuid'
          ELSE '$1::text'
        END;
    ELSE
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM information_schema.columns cc
      WHERE cc.table_schema = v_tbl.table_schema
        AND cc.table_name = v_tbl.table_name
        AND cc.column_name = 'email'
    ) THEN
      v_where := v_where || ' AND email LIKE ''%+demo%''';
    ELSIF EXISTS (
      SELECT 1
      FROM information_schema.columns cc
      WHERE cc.table_schema = v_tbl.table_schema
        AND cc.table_name = v_tbl.table_name
        AND cc.column_name IN ('username', 'code', 'slug', 'external_id', 'key')
    ) THEN
      v_where := v_where || ' AND (FALSE';
      IF EXISTS (SELECT 1 FROM information_schema.columns cc WHERE cc.table_schema = v_tbl.table_schema AND cc.table_name = v_tbl.table_name AND cc.column_name = 'username') THEN
        v_where := v_where || ' OR username LIKE ''%-demo-%''';
      END IF;
      IF EXISTS (SELECT 1 FROM information_schema.columns cc WHERE cc.table_schema = v_tbl.table_schema AND cc.table_name = v_tbl.table_name AND cc.column_name = 'code') THEN
        v_where := v_where || ' OR code LIKE ''%-demo-%''';
      END IF;
      IF EXISTS (SELECT 1 FROM information_schema.columns cc WHERE cc.table_schema = v_tbl.table_schema AND cc.table_name = v_tbl.table_name AND cc.column_name = 'slug') THEN
        v_where := v_where || ' OR slug LIKE ''%-demo-%''';
      END IF;
      IF EXISTS (SELECT 1 FROM information_schema.columns cc WHERE cc.table_schema = v_tbl.table_schema AND cc.table_name = v_tbl.table_name AND cc.column_name = 'external_id') THEN
        v_where := v_where || ' OR external_id LIKE ''%-demo-%''';
      END IF;
      IF EXISTS (SELECT 1 FROM information_schema.columns cc WHERE cc.table_schema = v_tbl.table_schema AND cc.table_name = v_tbl.table_name AND cc.column_name = 'key') THEN
        v_where := v_where || ' OR key LIKE ''%-demo-%''';
      END IF;
      v_where := v_where || ')';
    ELSE
      CONTINUE;
    END IF;

    v_sql := format('DELETE FROM %I.%I WHERE %s', v_tbl.table_schema, v_tbl.table_name, v_where);
    EXECUTE v_sql USING v_org_id;
  END LOOP;
END $$;
`;

    await client.query(cleanupSql);
    console.log(`🧹 Cleaned generated rows in ${dbLabel}`);
  } finally {
    await client.end();
  }
}

async function hardDeleteDemoSince(
  dbLabel: string,
  dbUrl: string,
  orgId: string,
  sinceIsoDate: string,
) {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const purgeSql = `
DO $$
DECLARE
  v_org_id text := ${quoteSqlLiteral(orgId)};
  v_since timestamptz := ${quoteSqlLiteral(sinceIsoDate)}::timestamptz;
  v_user_a text := ${quoteSqlLiteral(USER_A_ID_DEFAULT)};
  v_user_b text := ${quoteSqlLiteral(USER_B_ID_DEFAULT)};
  v_tbl record;
  v_where text;
  v_sql text;
BEGIN
  FOR v_tbl IN
    SELECT
      t.table_schema,
      t.table_name,
      EXISTS (
        SELECT 1 FROM information_schema.columns c
        WHERE c.table_schema = t.table_schema
          AND c.table_name = t.table_name
          AND c.column_name = 'created_at'
      ) AS has_created_at,
      max(c.data_type) FILTER (WHERE c.column_name = 'org_id') AS org_id_data_type,
      max(c.data_type) FILTER (WHERE c.column_name = 'organization_id') AS organization_id_data_type
    FROM information_schema.tables t
    LEFT JOIN information_schema.columns c
      ON c.table_schema = t.table_schema
     AND c.table_name = t.table_name
    WHERE t.table_schema = 'public'
      AND t.table_type = 'BASE TABLE'
    GROUP BY t.table_schema, t.table_name
    ORDER BY t.table_name
  LOOP
    v_where := '';

    IF v_tbl.organization_id_data_type IS NOT NULL THEN
      v_where := v_where || 'organization_id = ' ||
        CASE
          WHEN v_tbl.organization_id_data_type = 'uuid' THEN '$1::uuid'
          ELSE '$1::text'
        END;
    ELSIF v_tbl.org_id_data_type IS NOT NULL THEN
      v_where := v_where || 'org_id = ' ||
        CASE
          WHEN v_tbl.org_id_data_type = 'uuid' THEN '$1::uuid'
          ELSE '$1::text'
        END;
    END IF;

    IF v_where = '' THEN
      IF EXISTS (
        SELECT 1
        FROM information_schema.columns c
        WHERE c.table_schema = v_tbl.table_schema
          AND c.table_name = v_tbl.table_name
          AND c.column_name IN ('user_id','assignee_id','owner_id','created_by','updated_by','member_id','actor_user_id')
      ) THEN
        v_where := 'FALSE';
        IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = v_tbl.table_schema AND c.table_name = v_tbl.table_name AND c.column_name = 'user_id') THEN
          v_where := v_where || ' OR user_id::text IN ($2::text, $3::text)';
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = v_tbl.table_schema AND c.table_name = v_tbl.table_name AND c.column_name = 'assignee_id') THEN
          v_where := v_where || ' OR assignee_id::text IN ($2::text, $3::text)';
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = v_tbl.table_schema AND c.table_name = v_tbl.table_name AND c.column_name = 'owner_id') THEN
          v_where := v_where || ' OR owner_id::text IN ($2::text, $3::text)';
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = v_tbl.table_schema AND c.table_name = v_tbl.table_name AND c.column_name = 'created_by') THEN
          v_where := v_where || ' OR created_by::text IN ($2::text, $3::text)';
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = v_tbl.table_schema AND c.table_name = v_tbl.table_name AND c.column_name = 'updated_by') THEN
          v_where := v_where || ' OR updated_by::text IN ($2::text, $3::text)';
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = v_tbl.table_schema AND c.table_name = v_tbl.table_name AND c.column_name = 'member_id') THEN
          v_where := v_where || ' OR member_id::text IN ($2::text, $3::text)';
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = v_tbl.table_schema AND c.table_name = v_tbl.table_name AND c.column_name = 'actor_user_id') THEN
          v_where := v_where || ' OR actor_user_id::text IN ($2::text, $3::text)';
        END IF;
      END IF;
    END IF;

    IF v_where = '' THEN
      CONTINUE;
    END IF;

    IF v_tbl.has_created_at THEN
      v_where := '(' || v_where || ') AND created_at >= $4::timestamptz';
    END IF;

    v_sql := format('DELETE FROM %I.%I WHERE %s', v_tbl.table_schema, v_tbl.table_name, v_where);
    BEGIN
      EXECUTE v_sql USING v_org_id, v_user_a, v_user_b, v_since;
    EXCEPTION
      WHEN undefined_column THEN
        -- Skip table if dynamic condition references a missing column.
        CONTINUE;
      WHEN foreign_key_violation THEN
        -- Skip if this table must be deleted via parent cascade.
        CONTINUE;
    END;
  END LOOP;
END $$;
`;

    await client.query(purgeSql);
    console.log(`🔥 Hard-deleted demo rows in ${dbLabel} since ${sinceIsoDate}`);
  } finally {
    await client.end();
  }
}

async function hardDeleteAllOrgData(dbLabel: string, dbUrl: string, orgId: string) {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const purgeSql = `
DO $$
DECLARE
  v_org_id text := ${quoteSqlLiteral(orgId)};
  v_tbl record;
  v_where text;
  v_sql text;
BEGIN
  FOR v_tbl IN
    SELECT
      c.table_schema,
      c.table_name,
      max(c.data_type) FILTER (WHERE c.column_name = 'org_id') AS org_id_data_type,
      max(c.data_type) FILTER (WHERE c.column_name = 'organization_id') AS organization_id_data_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.column_name IN ('org_id', 'organization_id')
    GROUP BY c.table_schema, c.table_name
    ORDER BY c.table_name
  LOOP
    v_where := CASE
      WHEN v_tbl.organization_id_data_type IS NOT NULL THEN
        'organization_id = ' ||
        CASE
          WHEN v_tbl.organization_id_data_type = 'uuid' THEN '$1::uuid'
          ELSE '$1::text'
        END
      WHEN v_tbl.org_id_data_type IS NOT NULL THEN
        'org_id = ' ||
        CASE
          WHEN v_tbl.org_id_data_type = 'uuid' THEN '$1::uuid'
          ELSE '$1::text'
        END
      ELSE NULL
    END;

    IF v_where IS NULL THEN
      CONTINUE;
    END IF;

    v_sql := format('DELETE FROM %I.%I WHERE %s', v_tbl.table_schema, v_tbl.table_name, v_where);
    BEGIN
      EXECUTE v_sql USING v_org_id;
    EXCEPTION
      WHEN foreign_key_violation THEN
        CONTINUE;
    END;
  END LOOP;
END $$;
`;

    await client.query(purgeSql);
    console.log(`💣 Hard-purged org rows in ${dbLabel}`);
  } finally {
    await client.end();
  }
}

async function ensureUsersInUsersDb(dbUrl: string, orgId: string): Promise<void> {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    await client.query(
      `
      INSERT INTO public.organizations (
        id, name, slug, logo_url, plan, max_users, timezone,
        work_start_time, work_end_time, work_days, is_active
      )
      VALUES ($1::uuid, 'Demo Organization', 'demo-org-' || left($1::text, 8), NULL, 'enterprise', 500, 'UTC', '09:00', '17:00', '1,2,3,4,5', true)
      ON CONFLICT (id) DO NOTHING
      `,
      [orgId],
    );

    await client.query(
      `
      INSERT INTO public.users (
        id, organization_id, email, first_name, last_name, avatar_url,
        role, status, department, job_title, phone, timezone
      )
      VALUES
      (
        '315c5739-4aa9-4d97-8bbe-1753a20181d4',
        $1::uuid,
        'ahmedbadwee2@gmail.com',
        'man',
        'man',
        'avatars/08d1ffc7-7bfd-48be-b0f3-602cab67cd5f/315c5739-4aa9-4d97-8bbe-1753a20181d4/avatar.webp',
        'org_admin',
        'active',
        NULL,
        NULL,
        NULL,
        'UTC'
      ),
      (
        '12222e12-a188-4413-b483-746ab73bb6f3',
        $1::uuid,
        'ahmed.badway@strategizeit.us',
        'bedo',
        'gamal',
        'avatars/08d1ffc7-7bfd-48be-b0f3-602cab67cd5f/12222e12-a188-4413-b483-746ab73bb6f3/avatar.webp',
        'employee',
        'active',
        'Engineering',
        'Backend Engineer',
        '+201234567890',
        'UTC'
      )
      ON CONFLICT (id) DO UPDATE SET
        organization_id = EXCLUDED.organization_id,
        email = EXCLUDED.email,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        avatar_url = EXCLUDED.avatar_url,
        role = EXCLUDED.role,
        status = EXCLUDED.status,
        department = EXCLUDED.department,
        job_title = EXCLUDED.job_title,
        phone = EXCLUDED.phone,
        timezone = EXCLUDED.timezone,
        updated_at = NOW()
      `,
      [orgId],
    );
  } finally {
    await client.end();
  }
}

async function seedDb(dbLabel: string, dbUrl: string, orgId: string, copies: number) {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto;');

    const seedSql = `
DO $$
DECLARE
  v_org_id text := ${quoteSqlLiteral(orgId)};
  v_copies int := ${copies};
  v_user_a text := ${quoteSqlLiteral(USER_A_ID_DEFAULT)};
  v_user_b text := ${quoteSqlLiteral(USER_B_ID_DEFAULT)};
  v_tbl record;
  v_user_col record;
  v_cols text;
  v_select_cols text;
  v_match_filter text;
  v_order_clause text;
  v_sql text;
BEGIN
  FOR v_tbl IN
    SELECT
      c.table_schema,
      c.table_name,
      max(c.data_type) FILTER (WHERE c.column_name = 'org_id') AS org_id_data_type,
      max(c.data_type) FILTER (WHERE c.column_name = 'organization_id') AS organization_id_data_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.column_name IN (
        'org_id',
        'organization_id',
        'user_id',
        'assignee_id',
        'owner_id',
        'created_by',
        'updated_by',
        'member_id',
        'actor_user_id'
      )
    GROUP BY c.table_schema, c.table_name
    ORDER BY c.table_name
  LOOP
    SELECT string_agg(format('%I', col.column_name), ', ' ORDER BY col.ordinal_position)
      INTO v_cols
    FROM information_schema.columns col
    WHERE col.table_schema = v_tbl.table_schema
      AND col.table_name = v_tbl.table_name
      AND col.is_generated = 'NEVER'
      AND col.identity_generation IS NULL;

    SELECT string_agg(
      CASE
        WHEN col.column_name = 'id' AND col.data_type = 'uuid'
          THEN 'gen_random_uuid()'
        WHEN col.column_name = 'organization_id'
          THEN quote_literal(v_org_id) || '::' || CASE
            WHEN col.data_type = 'uuid' THEN 'uuid'
            ELSE 'text'
          END
        WHEN col.column_name = 'org_id'
          THEN quote_literal(v_org_id) || '::' || CASE
            WHEN col.data_type = 'uuid' THEN 'uuid'
            ELSE 'text'
          END
        WHEN col.column_name IN ('user_id','assignee_id','owner_id','created_by','updated_by','member_id','actor_user_id')
          THEN '(CASE WHEN gs.n % 2 = 0 THEN ' || quote_literal(v_user_a) || ' ELSE ' || quote_literal(v_user_b) || ' END)::' || CASE
            WHEN col.data_type = 'uuid' THEN 'uuid'
            ELSE 'text'
          END
        WHEN col.column_name = 'created_at'
          THEN 'now() - make_interval(mins => gs.n)'
        WHEN col.column_name = 'updated_at'
          THEN 'now() - make_interval(mins => gs.n)'
        WHEN col.column_name = 'deleted_at'
          THEN 'NULL'
        WHEN col.column_name = 'email'
          THEN 'concat(split_part(src.email, ''@'', 1), ''+'', substring(md5(gs.n::text || random()::text), 1, 6), ''@'', split_part(src.email, ''@'', 2))'
        WHEN col.column_name IN ('username', 'code', 'slug', 'external_id', 'key')
             AND col.data_type IN ('character varying', 'text')
          THEN format(
            'left(concat(coalesce(src.%1$I::text, ''item''), ''-'', substring(md5(gs.n::text || random()::text), 1, 6)), %2$s)',
            col.column_name,
            COALESCE(col.character_maximum_length::text, '1000')
          )
        ELSE format('src.%I', col.column_name)
      END,
      ', ' ORDER BY col.ordinal_position
    )
      INTO v_select_cols
    FROM information_schema.columns col
    WHERE col.table_schema = v_tbl.table_schema
      AND col.table_name = v_tbl.table_name
      AND col.is_generated = 'NEVER'
      AND col.identity_generation IS NULL;

    v_match_filter := 'FALSE';
    IF v_tbl.organization_id_data_type IS NOT NULL THEN
      v_match_filter := v_match_filter || ' OR organization_id = ' ||
        CASE
          WHEN v_tbl.organization_id_data_type = 'uuid' THEN '$1::uuid'
          ELSE '$1::text'
        END;
    END IF;
    IF v_tbl.org_id_data_type IS NOT NULL THEN
      v_match_filter := v_match_filter || ' OR org_id = ' ||
        CASE
          WHEN v_tbl.org_id_data_type = 'uuid' THEN '$1::uuid'
          ELSE '$1::text'
        END;
    END IF;
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns cc
      WHERE cc.table_schema = v_tbl.table_schema
        AND cc.table_name = v_tbl.table_name
        AND cc.column_name IN ('user_id','assignee_id','owner_id','created_by','updated_by','member_id','actor_user_id')
    ) THEN
      FOR v_user_col IN
        SELECT cc.column_name
        FROM information_schema.columns cc
        WHERE cc.table_schema = v_tbl.table_schema
          AND cc.table_name = v_tbl.table_name
          AND cc.column_name IN ('user_id','assignee_id','owner_id','created_by','updated_by','member_id','actor_user_id')
      LOOP
        v_match_filter := v_match_filter || format(
          ' OR %I::text IN ($2::text, $3::text)',
          v_user_col.column_name
        );
      END LOOP;
    END IF;

    v_order_clause := CASE
      WHEN EXISTS (
        SELECT 1
        FROM information_schema.columns cc
        WHERE cc.table_schema = v_tbl.table_schema
          AND cc.table_name = v_tbl.table_name
          AND cc.column_name = 'created_at'
      )
      THEN 'ORDER BY created_at DESC NULLS LAST'
      ELSE ''
    END;

    v_sql := format($fmt$
      WITH src AS (
        SELECT *
        FROM %1$I.%2$I
        WHERE %5$s
        %6$s
        LIMIT 1
      ),
      gs AS (
        SELECT generate_series(1, $4) AS n
      )
      INSERT INTO %1$I.%2$I (%3$s)
      SELECT %4$s
      FROM src
      CROSS JOIN gs
      ON CONFLICT DO NOTHING
    $fmt$, v_tbl.table_schema, v_tbl.table_name, v_cols, v_select_cols, v_match_filter, v_order_clause);

    EXECUTE v_sql USING v_org_id, v_user_a, v_user_b, v_copies;
  END LOOP;
END $$;
`;

    await client.query(seedSql);
    console.log(`✅ Seeded ${dbLabel}`);
  } finally {
    await client.end();
  }
}

async function reportDb(dbLabel: string, dbUrl: string, orgId: string) {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const tables = await client.query<{
      table_name: string;
      org_data_type: string | null;
      organization_data_type: string | null;
    }>(
      `
      SELECT
        c.table_name,
        max(c.data_type) FILTER (WHERE c.column_name = 'org_id') AS org_data_type,
        max(c.data_type) FILTER (WHERE c.column_name = 'organization_id') AS organization_data_type
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.column_name IN ('org_id', 'organization_id')
      GROUP BY c.table_name
      ORDER BY c.table_name
      `,
    );

    console.log(`\n📊 ${dbLabel} (${tables.rowCount} org tables)`);
    for (const row of tables.rows) {
      const orgCol = row.organization_data_type ? 'organization_id' : 'org_id';
      const orgType = row.organization_data_type ?? row.org_data_type;
      const orgFilter =
        orgType === 'uuid' ? `${orgCol} = $1::uuid` : `${orgCol} = $1::text`;
      const sql = `SELECT count(*)::int AS cnt FROM public."${row.table_name}" WHERE ${orgFilter}`;
      const result = await client.query<{ cnt: number }>(sql, [orgId]);
      if (result.rows[0].cnt > 0) {
        console.log(`- ${row.table_name}: ${result.rows[0].cnt}`);
      }
    }
  } finally {
    await client.end();
  }
}

async function main() {
  const orgId = getArg('--org-id') ?? '08d1ffc7-7bfd-48be-b0f3-602cab67cd5f';
  const copies = getIntArg('--copies', 80);
  const reportOnly = hasFlag('--report-only');
  const cleanupOnly = hasFlag('--cleanup-generated');
  const hardDelete = hasFlag('--hard-delete-since');
  const hardDeleteAll = hasFlag('--hard-delete-all-org');
  const hardDeleteSince =
    getArg('--hard-delete-since') ?? `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;

  console.log(`Target org: ${orgId}`);
  if (reportOnly) {
    console.log('Mode: report-only');
  } else if (cleanupOnly) {
    console.log('Mode: cleanup-generated');
  } else if (hardDeleteAll) {
    console.log('Mode: hard-delete-all-org');
  } else if (hardDelete) {
    console.log(`Mode: hard-delete-since (${hardDeleteSince})`);
  } else {
    console.log(`Copies per table: ${copies}`);
  }

  for (const dbVar of DB_URL_VARS) {
    const url = process.env[dbVar];
    if (!url) {
      console.log(`⚠️ Skipping ${dbVar} (not set).`);
      continue;
    }
    if (reportOnly) {
      await reportDb(dbVar, url, orgId);
    } else if (cleanupOnly) {
      await cleanupGeneratedData(dbVar, url, orgId);
    } else if (hardDeleteAll) {
      await hardDeleteAllOrgData(dbVar, url, orgId);
    } else if (hardDelete) {
      await hardDeleteDemoSince(dbVar, url, orgId, hardDeleteSince);
    } else {
      if (dbVar === 'USERS_DB_URL') {
        await ensureUsersInUsersDb(url, orgId);
      }
      await seedDb(dbVar, url, orgId, copies);
    }
  }

  if (reportOnly) {
    console.log('✅ Report complete.');
  } else if (cleanupOnly) {
    console.log('✅ Cleanup complete.');
  } else if (hardDeleteAll) {
    console.log('✅ Full org hard delete complete.');
  } else if (hardDelete) {
    console.log('✅ Hard delete complete.');
  } else {
    console.log('🎉 Demo data seeding finished.');
  }
}

main().catch((err: unknown) => {
  console.error('❌ Seeding failed:', err);
  process.exit(1);
});
