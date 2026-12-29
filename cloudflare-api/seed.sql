-- Idempotent local smoke fixture. No user credentials or production data.
INSERT INTO "_migration_smoke" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;
