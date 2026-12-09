CREATE TABLE user_targets (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period TEXT NOT NULL CHECK (period IN ('day', 'week', 'month')),
  points REAL NOT NULL CHECK (points >= 0.01 AND points <= 100000)
);
