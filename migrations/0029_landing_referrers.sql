-- Only a registrable domain or a fixed label, never a URL or visitor identifier.
CREATE TABLE daily_referrers (
  day TEXT NOT NULL DEFAULT CURRENT_DATE,
  source TEXT NOT NULL CHECK(length(source) BETWEEN 1 AND 253),
  hits INTEGER NOT NULL CHECK(hits > 0),
  PRIMARY KEY(day, source)
) WITHOUT ROWID;
