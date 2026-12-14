ALTER TABLE batch_investigations DROP CONSTRAINT batch_investigations_state_check;
ALTER TABLE batch_investigations ADD CONSTRAINT batch_investigations_state_check CHECK
  (state IN ('unavailable','ready','running','failed','partial','complete','revoked','cancelled'));

CREATE TABLE batch_investigation_calls (
  task_id uuid NOT NULL REFERENCES batch_investigations(id),
  turn integer NOT NULL CHECK (turn BETWEEN 1 AND 5),
  state text NOT NULL CHECK (state IN ('dispatched','responded','selected','executing','completed','failed','stopped')),
  model text NOT NULL,
  tool text,
  evidence_ref text,
  result_count integer,
  usage jsonb,
  charged_amount numeric,
  currency text,
  failure text,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  PRIMARY KEY (task_id, turn)
);
