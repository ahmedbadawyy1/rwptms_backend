-- Run against the agent DB when not using TypeORM synchronize (e.g. production).
ALTER TABLE app_classifications
  ADD COLUMN IF NOT EXISTS match_pattern character varying(255);
