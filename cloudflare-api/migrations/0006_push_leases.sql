ALTER TABLE push_deliveries ADD COLUMN leaseId TEXT;
CREATE INDEX push_deliveries_claim_idx ON push_deliveries (status, nextAttemptAt);
