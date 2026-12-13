-- NULL means no preference has been set. Choosing 'system' is explicit.
ALTER TABLE users ADD COLUMN theme TEXT CHECK (theme IN ('system', 'light', 'dark'));
