-- Inverse of cleanup-test-data.ts
-- Generated 2026-12-15T20-46-51-866Z
UPDATE projects SET status = 'active' WHERE id = 'abd2e393-e84f-42ce-94d7-6e4c9981cb5c';
UPDATE projects SET status = 'active' WHERE id = '17a5334d-26cc-452c-934c-c9cd20b6bdc0';
UPDATE projects SET status = 'active' WHERE id = 'a7d26cb4-3e0f-4f25-8eeb-079567949f70';
UPDATE projects SET status = 'active' WHERE id = 'ef76e70b-94af-41e9-bea6-67b65a002809';
UPDATE issues SET deleted_at = NULL WHERE id = '69cc38d8-4f0a-48f2-b9ec-ab98ea7eb8d7';
UPDATE issues SET deleted_at = NULL WHERE id = 'e62b378e-facf-4230-8b67-6ba547db391f';
UPDATE issues SET deleted_at = NULL WHERE id = '14c89d7c-67b1-4120-bc71-4e0402ec036e';
UPDATE app_classifications SET app_name = 'ArcGIS (match Esri)' WHERE id = '5da3457d-2eb2-4e16-af89-f4a71202581e';
