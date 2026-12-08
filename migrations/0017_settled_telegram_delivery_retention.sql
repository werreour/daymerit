-- Only terminal delivery receipts expire. Active/retryable work is never pruned.
-- Keep 30 days of duplicate protection without indexing each lease renewal.
CREATE INDEX telegram_deliveries_settled_expiry
  ON telegram_deliveries(updated_at, status)
  WHERE status IN ('done', 'failed');
