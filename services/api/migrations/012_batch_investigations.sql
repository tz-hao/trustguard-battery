CREATE TABLE IF NOT EXISTS batch_investigations (
  id uuid PRIMARY KEY,
  session_digest text NOT NULL,
  actor_hash text NOT NULL,
  batch_id text NOT NULL,
  snapshot_hash text NOT NULL,
  state text NOT NULL CHECK (state IN ('ready','running','complete','partial')),
  steps jsonb NOT NULL DEFAULT '[]',
  report jsonb,
  failure text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_digest, actor_hash, batch_id, snapshot_hash)
);
