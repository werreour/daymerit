CREATE TABLE event_revision (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL DEFAULT 1);
INSERT INTO event_revision(id) VALUES(1);
CREATE TRIGGER events_revision_insert AFTER INSERT ON events BEGIN UPDATE event_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER events_revision_update AFTER UPDATE ON events BEGIN UPDATE event_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER events_revision_delete AFTER DELETE ON events BEGIN UPDATE event_revision SET version=version+1 WHERE id=1; END;
