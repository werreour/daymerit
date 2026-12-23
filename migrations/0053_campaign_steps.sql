-- NULL marks legacy or app-only receipts. Only newly instrumented landing
-- visits have a set of flags. These expire with the existing 24-hour receipt.
ALTER TABLE campaign_visits ADD COLUMN steps TEXT;

CREATE TABLE daily_campaign_steps (
  day TEXT NOT NULL,
  tag TEXT NOT NULL,
  step TEXT NOT NULL,
  visits INTEGER NOT NULL,
  PRIMARY KEY(day,tag,step),
  FOREIGN KEY(day,tag) REFERENCES daily_campaigns(day,tag) ON DELETE CASCADE
) WITHOUT ROWID;

-- The existing campaign_view trigger creates the parent in this statement.
CREATE TRIGGER campaign_landing AFTER INSERT ON campaign_visits
WHEN NEW.steps IS NOT NULL BEGIN
  INSERT INTO daily_campaign_steps(day,tag,step,visits) VALUES(NEW.day,NEW.tag,'landing',1)
  ON CONFLICT(day,tag,step) DO UPDATE SET visits=visits+1;
END;

-- A set union on the primary-keyed receipt deduplicates retries, multiple
-- tabs and concurrent / out-of-order batches without retaining an event log.
CREATE TRIGGER campaign_progress AFTER UPDATE OF steps ON campaign_visits
WHEN NEW.steps IS NOT NULL AND NEW.steps IS NOT OLD.steps BEGIN
  INSERT INTO daily_campaign_steps(day,tag,step,visits)
  SELECT NEW.day,NEW.tag,key,1 FROM json_each(NEW.steps)
  WHERE json_extract(OLD.steps,'$.' || key) IS NULL
  ON CONFLICT(day,tag,step) DO UPDATE SET visits=visits+1;
END;

-- These milestones can only come from application writes. Do not retain
-- contact details, account identifiers, auth tokens or message contents.
CREATE TRIGGER campaign_chat_start AFTER INSERT ON auth_requests
WHEN NEW.application='app' AND NEW.purpose='login' AND NEW.visit_digest IS NOT NULL BEGIN
  UPDATE campaign_visits SET steps=json_set(steps,'$.started',1,'$.' || NEW.provider,1)
  WHERE digest=NEW.visit_digest AND steps IS NOT NULL AND expires_at>unixepoch('subsec')*1000;
END;

CREATE TRIGGER campaign_chat_contact AFTER UPDATE OF sender_id ON auth_requests
WHEN OLD.sender_id IS NULL AND NEW.sender_id IS NOT NULL AND NEW.visit_digest IS NOT NULL
  AND NEW.application='app' AND NEW.purpose='login' BEGIN
  UPDATE campaign_visits SET steps=CASE WHEN NEW.provider='whatsapp'
    THEN json_set(steps,'$.contacted',1,'$.whatsappContact',1)
    ELSE json_set(steps,'$.contacted',1) END
  WHERE digest=NEW.visit_digest AND steps IS NOT NULL AND expires_at>unixepoch('subsec')*1000;
END;

CREATE TRIGGER campaign_chat_approval AFTER UPDATE OF approved_at ON auth_requests
WHEN OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL AND OLD.visit_digest IS NOT NULL
  AND NEW.application='app' AND NEW.purpose='login' BEGIN
  UPDATE campaign_visits SET steps=CASE WHEN NEW.provider='whatsapp'
    THEN json_set(steps,'$.approved',1,'$.whatsappApproval',1)
    ELSE json_set(steps,'$.approved',1) END
  WHERE digest=OLD.visit_digest AND steps IS NOT NULL AND expires_at>unixepoch('subsec')*1000;
END;

CREATE TRIGGER campaign_email_start AFTER INSERT ON mail_jobs
WHEN NEW.kind='register' AND NEW.visit_digest IS NOT NULL BEGIN
  UPDATE campaign_visits SET steps=json_set(steps,'$.started',1,'$.email',1)
  WHERE digest=NEW.visit_digest AND steps IS NOT NULL AND expires_at>unixepoch('subsec')*1000;
END;

CREATE TRIGGER campaign_signup AFTER UPDATE OF converted ON campaign_visits
WHEN NEW.converted=1 AND OLD.converted=0 AND NEW.steps IS NOT NULL BEGIN
  INSERT INTO daily_campaign_steps(day,tag,step,visits) VALUES(NEW.day,NEW.tag,'signup',1)
  ON CONFLICT(day,tag,step) DO UPDATE SET visits=visits+1;
END;
