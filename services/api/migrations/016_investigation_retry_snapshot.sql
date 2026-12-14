-- snapshot_hash remains the unique attempt key. Older tasks used their evidence snapshot as that key.
ALTER TABLE batch_investigations ADD COLUMN evidence_snapshot_hash text;
CREATE INDEX batch_investigations_evidence_lookup ON batch_investigations
  (session_digest, actor_hash, batch_id, (coalesce(evidence_snapshot_hash, snapshot_hash)), created_at DESC);
