-- Operational inputs are separate from the original signed digest preimage.
-- Some isolated competition databases used versions 006–010 for an older feature set.
ALTER TABLE risk_results ADD COLUMN IF NOT EXISTS issuance_evidence text;
ALTER TABLE risk_results ADD COLUMN IF NOT EXISTS issuance_metadata jsonb;
CREATE TABLE IF NOT EXISTS risk_reanalyses (
  id uuid PRIMARY KEY,
  actor_hash text NOT NULL,
  attestation_id text NOT NULL REFERENCES risk_results(id),
  snapshot_hash text NOT NULL,
  policy_version bigint NOT NULL,
  analysis_evidence text NOT NULL,
  input_metadata jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
