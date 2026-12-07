CREATE TABLE IF NOT EXISTS prf_records (
  record_key TEXT PRIMARY KEY,
  record_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS prf_records_type_created_idx
  ON prf_records (record_type, created_at DESC);
