CREATE TABLE IF NOT EXISTS lifecycle_correction_evidence (
  actor_hash text NOT NULL,
  request_id text NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  evidence_ref text NOT NULL CHECK (length(evidence_ref) BETWEEN 1 AND 300),
  PRIMARY KEY (actor_hash, request_id)
);
