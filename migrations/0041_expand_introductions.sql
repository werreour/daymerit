-- During overlap both Worker versions must win the same confirmation exactly once.
CREATE TABLE messenger_introductions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('telegram','whatsapp','discord')),
  turn_id TEXT NOT NULL,
  answer_id TEXT,
  decision TEXT CHECK(decision IN ('confirm','cancel','replace','expired')),
  PRIMARY KEY(user_id,provider),
  CHECK((answer_id IS NULL) = (decision IS NULL))
) WITHOUT ROWID;

INSERT INTO messenger_introductions SELECT user_id,'telegram',turn_id,answer_id,decision FROM telegram_introductions;
CREATE TRIGGER add_from_telegram AFTER INSERT ON telegram_introductions BEGIN
  INSERT INTO messenger_introductions VALUES(NEW.user_id,'telegram',NEW.turn_id,NEW.answer_id,NEW.decision) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER change_from_telegram AFTER UPDATE ON telegram_introductions BEGIN
  UPDATE messenger_introductions SET answer_id=NEW.answer_id,decision=NEW.decision
    WHERE user_id=NEW.user_id AND provider='telegram' AND (answer_id IS NOT NEW.answer_id OR decision IS NOT NEW.decision);
END;
CREATE TRIGGER release_from_telegram AFTER DELETE ON telegram_introductions BEGIN
  DELETE FROM messenger_introductions WHERE user_id=OLD.user_id AND provider='telegram';
END;
CREATE TRIGGER add_to_telegram AFTER INSERT ON messenger_introductions WHEN NEW.provider='telegram' BEGIN
  INSERT INTO telegram_introductions VALUES(NEW.user_id,NEW.turn_id,NEW.answer_id,NEW.decision) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER change_to_telegram AFTER UPDATE ON messenger_introductions WHEN NEW.provider='telegram' BEGIN
  UPDATE telegram_introductions SET answer_id=NEW.answer_id,decision=NEW.decision
    WHERE user_id=NEW.user_id AND (answer_id IS NOT NEW.answer_id OR decision IS NOT NEW.decision);
END;
CREATE TRIGGER release_to_telegram AFTER DELETE ON messenger_introductions WHEN OLD.provider='telegram' BEGIN
  DELETE FROM telegram_introductions WHERE user_id=OLD.user_id;
END;

INSERT INTO messenger_introductions SELECT user_id,'whatsapp',turn_id,answer_id,decision FROM whatsapp_introductions;
CREATE TRIGGER add_from_whatsapp AFTER INSERT ON whatsapp_introductions BEGIN
  INSERT INTO messenger_introductions VALUES(NEW.user_id,'whatsapp',NEW.turn_id,NEW.answer_id,NEW.decision) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER change_from_whatsapp AFTER UPDATE ON whatsapp_introductions BEGIN
  UPDATE messenger_introductions SET answer_id=NEW.answer_id,decision=NEW.decision
    WHERE user_id=NEW.user_id AND provider='whatsapp' AND (answer_id IS NOT NEW.answer_id OR decision IS NOT NEW.decision);
END;
CREATE TRIGGER release_from_whatsapp AFTER DELETE ON whatsapp_introductions BEGIN
  DELETE FROM messenger_introductions WHERE user_id=OLD.user_id AND provider='whatsapp';
END;
CREATE TRIGGER add_to_whatsapp AFTER INSERT ON messenger_introductions WHEN NEW.provider='whatsapp' BEGIN
  INSERT INTO whatsapp_introductions VALUES(NEW.user_id,NEW.turn_id,NEW.answer_id,NEW.decision) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER change_to_whatsapp AFTER UPDATE ON messenger_introductions WHEN NEW.provider='whatsapp' BEGIN
  UPDATE whatsapp_introductions SET answer_id=NEW.answer_id,decision=NEW.decision
    WHERE user_id=NEW.user_id AND (answer_id IS NOT NEW.answer_id OR decision IS NOT NEW.decision);
END;
CREATE TRIGGER release_to_whatsapp AFTER DELETE ON messenger_introductions WHEN OLD.provider='whatsapp' BEGIN
  DELETE FROM whatsapp_introductions WHERE user_id=OLD.user_id;
END;

INSERT INTO messenger_introductions SELECT user_id,'discord',turn_id,answer_id,decision FROM discord_introductions;
CREATE TRIGGER add_from_discord AFTER INSERT ON discord_introductions BEGIN
  INSERT INTO messenger_introductions VALUES(NEW.user_id,'discord',NEW.turn_id,NEW.answer_id,NEW.decision) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER change_from_discord AFTER UPDATE ON discord_introductions BEGIN
  UPDATE messenger_introductions SET answer_id=NEW.answer_id,decision=NEW.decision
    WHERE user_id=NEW.user_id AND provider='discord' AND (answer_id IS NOT NEW.answer_id OR decision IS NOT NEW.decision);
END;
CREATE TRIGGER release_from_discord AFTER DELETE ON discord_introductions BEGIN
  DELETE FROM messenger_introductions WHERE user_id=OLD.user_id AND provider='discord';
END;
CREATE TRIGGER add_to_discord AFTER INSERT ON messenger_introductions WHEN NEW.provider='discord' BEGIN
  INSERT INTO discord_introductions VALUES(NEW.user_id,NEW.turn_id,NEW.answer_id,NEW.decision) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER change_to_discord AFTER UPDATE ON messenger_introductions WHEN NEW.provider='discord' BEGIN
  UPDATE discord_introductions SET answer_id=NEW.answer_id,decision=NEW.decision
    WHERE user_id=NEW.user_id AND (answer_id IS NOT NEW.answer_id OR decision IS NOT NEW.decision);
END;
CREATE TRIGGER release_to_discord AFTER DELETE ON messenger_introductions WHEN OLD.provider='discord' BEGIN
  DELETE FROM discord_introductions WHERE user_id=OLD.user_id;
END;
