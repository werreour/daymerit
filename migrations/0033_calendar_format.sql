-- Existing accounts take their initial display preferences from their next browser session.
ALTER TABLE users ADD COLUMN calendar_format TEXT
  CHECK (calendar_format IS NULL OR (
    json_valid(calendar_format)
    AND coalesce(json_extract(calendar_format, '$.date'), '') IN ('dmy', 'mdy', 'ymd')
    AND coalesce(json_extract(calendar_format, '$.time'), '') IN ('12h', '24h')
    AND coalesce(json_extract(calendar_format, '$.weekStart'), '') IN ('monday', 'sunday')
  ));
