ALTER TABLE batch_investigations ADD COLUMN objective text NOT NULL DEFAULT 'full_impact' CHECK(objective IN ('full_impact','current_installation'));
