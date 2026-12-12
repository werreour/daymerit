-- Written only by the preview reset after successful smoke checks.
CREATE TABLE preview_release (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  generation TEXT NOT NULL CHECK(length(generation) > 0)
);
