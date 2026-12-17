\set ON_ERROR_STOP on

-- Usage:
--   psql "$YOUR_DB_URL" \
--     -v target_org_id="'00000000-0000-0000-0000-000000000000'" \
--     -v copies_per_table=50 \
--     -f scripts/seed-org-demo-data.sql
--
-- Notes:
-- - This script targets tables in schema `public` that contain `org_id`.
-- - It clones one existing row per table for the target org and creates many copies.
-- - It regenerates UUID `id` values and updates timestamps when present.
-- - It skips tables that have no source row for the org.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
DECLARE
  v_org_id text := NULLIF(:'target_org_id', '');
  v_copies int := GREATEST(COALESCE(NULLIF(:'copies_per_table', '')::int, 30), 1);
  v_tbl record;
  v_cols text;
  v_select_cols text;
  v_org_filter text;
  v_sql text;
BEGIN
  IF v_org_id IS NULL OR v_org_id = '' THEN
    RAISE EXCEPTION 'target_org_id is required (psql -v target_org_id='''<uuid>''')';
  END IF;

  RAISE NOTICE 'Seeding org_id=% with % copies per table', v_org_id, v_copies;

  FOR v_tbl IN
    SELECT
      c.table_schema,
      c.table_name,
      max(c.data_type) FILTER (WHERE c.column_name = 'org_id') AS org_id_data_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.column_name = 'org_id'
    GROUP BY c.table_schema, c.table_name
    ORDER BY c.table_name
  LOOP
    -- Build target column list (exclude generated identity columns).
    SELECT string_agg(format('%I', col.column_name), ', ' ORDER BY col.ordinal_position)
      INTO v_cols
    FROM information_schema.columns col
    WHERE col.table_schema = v_tbl.table_schema
      AND col.table_name = v_tbl.table_name
      AND col.is_generated = 'NEVER'
      AND col.identity_generation IS NULL;

    -- Build source expression list with safe overrides.
    SELECT string_agg(
      CASE
        WHEN col.column_name = 'id' AND col.data_type = 'uuid'
          THEN 'gen_random_uuid()'
        WHEN col.column_name = 'created_at'
          THEN 'now() - make_interval(mins => gs.n)'
        WHEN col.column_name = 'updated_at'
          THEN 'now() - make_interval(mins => gs.n)'
        WHEN col.column_name = 'deleted_at'
          THEN 'NULL'
        WHEN col.column_name = 'email'
          THEN 'concat(split_part(src.email, ''@'', 1), ''+demo'', gs.n, ''@'', split_part(src.email, ''@'', 2))'
        WHEN col.column_name IN ('username', 'code', 'slug', 'external_id', 'key')
             AND col.data_type IN ('character varying', 'text')
          THEN format(
            'left(concat(coalesce(src.%1$I::text, ''demo''), ''-demo-'', gs.n), %2$s)',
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

    v_org_filter := CASE
      WHEN v_tbl.org_id_data_type = 'uuid' THEN 'org_id = $1::uuid'
      ELSE 'org_id = $1::text'
    END;

    v_sql := format($fmt$
      WITH src AS (
        SELECT *
        FROM %1$I.%2$I
        WHERE %5$s
        ORDER BY created_at DESC NULLS LAST
        LIMIT 1
      ),
      gs AS (
        SELECT generate_series(1, $2) AS n
      )
      INSERT INTO %1$I.%2$I (%3$s)
      SELECT %4$s
      FROM src
      CROSS JOIN gs
      ON CONFLICT DO NOTHING
    $fmt$, v_tbl.table_schema, v_tbl.table_name, v_cols, v_select_cols, v_org_filter);

    EXECUTE v_sql USING v_org_id, v_copies;
    RAISE NOTICE 'Seeded table %.%', v_tbl.table_schema, v_tbl.table_name;
  END LOOP;

  RAISE NOTICE 'Demo data seeding complete.';
END $$;
