-- Existing attestations remain verifiable even when their original input is unavailable.
-- Keep this out of the overview JSON returned to other organizations.
ALTER TABLE risk_results ADD COLUMN issuance_evidence text;
