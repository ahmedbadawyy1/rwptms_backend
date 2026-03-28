-- Production: add column if you do not use TypeORM synchronize.
-- Database: rwptms_agent (or wherever activity_logs lives).

ALTER TABLE activity_logs
  ADD COLUMN IF NOT EXISTS active_tab_url VARCHAR(2048) NULL;
