-- Apply only after the combined reader has replaced all table-specific consumers.
DROP TRIGGER add_from_telegram;
DROP TRIGGER change_from_telegram;
DROP TRIGGER release_from_telegram;
DROP TRIGGER add_to_telegram;
DROP TRIGGER change_to_telegram;
DROP TRIGGER release_to_telegram;
DROP TRIGGER add_from_whatsapp;
DROP TRIGGER change_from_whatsapp;
DROP TRIGGER release_from_whatsapp;
DROP TRIGGER add_to_whatsapp;
DROP TRIGGER change_to_whatsapp;
DROP TRIGGER release_to_whatsapp;
DROP TRIGGER add_from_discord;
DROP TRIGGER change_from_discord;
DROP TRIGGER release_from_discord;
DROP TRIGGER add_to_discord;
DROP TRIGGER change_to_discord;
DROP TRIGGER release_to_discord;

DROP TRIGGER cancel_unlinked_scoring;
DROP TRIGGER cancel_moved_scoring;
DROP TRIGGER close_unlinked_introduction;
DROP TRIGGER close_moved_introduction;
DROP TRIGGER close_unlinked_discord;
DROP TRIGGER close_moved_discord;
DROP TRIGGER close_unlinked_whatsapp;
DROP TRIGGER close_moved_whatsapp;

DROP TABLE telegram_introductions;
DROP TABLE whatsapp_introductions;
DROP TABLE discord_introductions;

-- Settled work carries no personal data. Stop before replacing the old Telegram
-- trigger if a previous release left any such work unsanitized.
CREATE TABLE settlement_check (ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO settlement_check SELECT NOT EXISTS(SELECT 1 FROM scoring_work
  WHERE completed_at IS NOT NULL AND (user_id IS NOT NULL OR sender_id IS NOT NULL OR payload IS NOT NULL));
DROP TABLE settlement_check;

CREATE TRIGGER cancel_unlink AFTER DELETE ON linked_accounts
WHEN OLD.provider IN ('telegram','whatsapp','discord') BEGIN
  UPDATE scoring_work SET completed_at=unixepoch(),payload=NULL,user_id=NULL,sender_id=NULL
    WHERE sender_id=OLD.provider_id AND user_id=OLD.user_id AND completed_at IS NULL
    AND OLD.provider=CASE WHEN sender_id GLOB 'dc:*' THEN 'discord'
      WHEN sender_id GLOB 'wa:*' THEN 'whatsapp' ELSE 'telegram' END;
  UPDATE messenger_introductions SET answer_id='closed',decision='expired'
    WHERE user_id=OLD.user_id AND provider=OLD.provider AND answer_id IS NULL;
END;

CREATE TRIGGER cancel_move AFTER UPDATE OF user_id ON linked_accounts
WHEN OLD.provider IN ('telegram','whatsapp','discord') AND OLD.user_id<>NEW.user_id BEGIN
  UPDATE scoring_work SET completed_at=unixepoch(),payload=NULL,user_id=NULL,sender_id=NULL
    WHERE sender_id=OLD.provider_id AND user_id=OLD.user_id AND completed_at IS NULL
    AND OLD.provider=CASE WHEN sender_id GLOB 'dc:*' THEN 'discord'
      WHEN sender_id GLOB 'wa:*' THEN 'whatsapp' ELSE 'telegram' END;
  UPDATE messenger_introductions SET answer_id='closed',decision='expired'
    WHERE user_id=OLD.user_id AND provider=OLD.provider AND answer_id IS NULL;
END;
