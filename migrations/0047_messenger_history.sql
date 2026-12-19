-- Preserve signed IDs as decimal text while old wake-ups are in flight.
-- Opaque IDs for new messages live in a separate namespace.
CREATE TABLE messenger_deliveries (
  id TEXT PRIMARY KEY NOT NULL,
  provider TEXT CHECK(provider IN ('telegram','whatsapp','discord')),
  external_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','processing','done','failed','rejected')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
  lease_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  rate_admitted INTEGER NOT NULL DEFAULT 0,
  CHECK(provider IS NOT NULL OR (id GLOB '-[0-9]*' AND status IN ('done','rejected','failed') AND lease_until=0)),
  UNIQUE(provider,external_key)
);

-- Conflicting evidence fails the conversion instead of choosing one provider.
INSERT INTO delivery_providers
 SELECT -update_id,CASE WHEN sender_id GLOB 'dc:*' THEN 'discord'
                        WHEN sender_id GLOB 'wa:*' THEN 'whatsapp' END
 FROM scoring_work WHERE update_id<0 AND sender_id IS NOT NULL
 ON CONFLICT(sequence) DO UPDATE SET provider=CASE WHEN provider=excluded.provider THEN provider END;
INSERT INTO delivery_providers
 SELECT sequence,'discord' FROM whatsapp_messages WHERE EXISTS
   (SELECT 1 FROM bot_turns WHERE id='discord-'||sequence)
 ON CONFLICT(sequence) DO UPDATE SET provider=CASE WHEN provider=excluded.provider THEN provider END;
INSERT INTO delivery_providers
 SELECT sequence,'whatsapp' FROM whatsapp_messages WHERE EXISTS
   (SELECT 1 FROM bot_turns WHERE id='whatsapp-'||sequence)
 ON CONFLICT(sequence) DO UPDATE SET provider=CASE WHEN provider=excluded.provider THEN provider END;

INSERT INTO messenger_deliveries
 SELECT CAST(d.update_id AS TEXT),CASE WHEN d.update_id>=0 THEN 'telegram' ELSE p.provider END,
   CASE WHEN d.update_id>=0 THEN (SELECT bot_id FROM delivery_integration)||':'||d.update_id ELSE m.digest END,
   d.status,d.attempts,
   CASE WHEN d.update_id<0 AND p.provider IS NULL AND d.status IN ('done','rejected','failed') AND d.lease_until<=unixepoch()
        THEN 0 ELSE d.lease_until END,
   d.updated_at,d.rate_admitted
 FROM telegram_deliveries d LEFT JOIN whatsapp_messages m ON m.sequence=-d.update_id
 LEFT JOIN delivery_providers p ON p.sequence=m.sequence;
INSERT INTO messenger_deliveries(id,provider,external_key,updated_at)
 SELECT CAST(-m.sequence AS TEXT),p.provider,m.digest,unixepoch()
 FROM whatsapp_messages m LEFT JOIN delivery_providers p ON p.sequence=m.sequence
 WHERE NOT EXISTS(SELECT 1 FROM telegram_deliveries WHERE update_id=-m.sequence);
DROP TABLE delivery_providers;
DROP TABLE delivery_integration;
-- A settled legacy digest without a retained turn has no trustworthy
-- provider. Keep its original expiry. A verified redelivery can bind it
-- before the unique key check, but cannot create or reopen the old job.
CREATE UNIQUE INDEX unresolved_receipts ON messenger_deliveries(external_key) WHERE provider IS NULL;
CREATE TRIGGER resolve_receipt BEFORE INSERT ON messenger_deliveries
WHEN NEW.provider IN ('discord','whatsapp') BEGIN
  UPDATE messenger_deliveries SET provider=NEW.provider
    WHERE provider IS NULL AND external_key=NEW.external_key;
END;
CREATE INDEX messenger_deliveries_settled_expiry ON messenger_deliveries(updated_at,status)
 WHERE status IN ('done','failed','rejected');
CREATE INDEX delivery_abandoned ON messenger_deliveries(updated_at,status)
 WHERE status IN ('received','processing');

DROP TRIGGER cancel_unlink;
DROP TRIGGER cancel_move;
DROP TRIGGER abandoned_scoring;
DROP TRIGGER failed_turn_expiry;
DROP TRIGGER failed_discord_turn;
DROP TRIGGER failed_whatsapp_turn;
DROP TRIGGER prune_whatsapp_message;
DROP TABLE whatsapp_messages;
DROP TABLE telegram_deliveries;

CREATE TABLE pending_work (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_id TEXT NOT NULL UNIQUE REFERENCES messenger_deliveries(id),
  provider TEXT NOT NULL CHECK(provider IN ('telegram','discord','whatsapp')),
  generation TEXT NOT NULL,
  user_id TEXT,
  sender_id TEXT,
  payload TEXT,
  wake_after INTEGER NOT NULL,
  recoveries INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  CHECK((completed_at IS NULL AND user_id IS NOT NULL AND sender_id IS NOT NULL AND payload IS NOT NULL)
     OR (completed_at IS NOT NULL AND user_id IS NULL AND sender_id IS NULL AND payload IS NULL))
);
INSERT INTO pending_work
 SELECT w.sequence,CAST(w.update_id AS TEXT),d.provider,w.generation,w.user_id,w.sender_id,
   w.payload,w.wake_after,w.recoveries,w.created_at,w.completed_at
 FROM scoring_work w LEFT JOIN messenger_deliveries d ON d.id=CAST(w.update_id AS TEXT);
-- Preserve high water even if the last rows have been pruned.
UPDATE sqlite_sequence SET seq=max(seq,coalesce((SELECT seq FROM sqlite_sequence WHERE name='scoring_work'),0))
 WHERE name='pending_work';
DROP TABLE scoring_work;
ALTER TABLE pending_work RENAME TO scoring_work;
CREATE INDEX scoring_pending ON scoring_work(user_id,sequence) WHERE completed_at IS NULL;
CREATE INDEX scoring_expiry ON scoring_work(completed_at,created_at);
CREATE INDEX scoring_recovery ON scoring_work(generation,wake_after) WHERE completed_at IS NULL AND recoveries<3;
CREATE INDEX scoring_sender ON scoring_work(sender_id) WHERE completed_at IS NULL;
CREATE TRIGGER abandoned_scoring AFTER UPDATE OF completed_at ON scoring_work
WHEN NEW.completed_at IS NOT NULL AND OLD.completed_at IS NULL BEGIN
  UPDATE messenger_deliveries SET status='failed',lease_until=0,updated_at=NEW.completed_at
    WHERE id=NEW.delivery_id AND status='processing';
END;

-- Copy parents before children, drop old children before parents. No FK toggle.
CREATE TABLE conversations (
 id TEXT PRIMARY KEY NOT NULL,
 chat_id TEXT NOT NULL,
 language TEXT NOT NULL,
 summary TEXT NOT NULL DEFAULT '',
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 is_empty INTEGER NOT NULL DEFAULT 1 CHECK(is_empty IN (0,1))
);
INSERT INTO conversations SELECT id,chat_id,language,summary,updated_at,user_id,is_empty FROM bot_threads;
CREATE TABLE turns (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT,
 id TEXT NOT NULL UNIQUE,
 chat_id TEXT NOT NULL,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 user_text TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT '[]',
 reply TEXT,
 delivered INTEGER NOT NULL DEFAULT 0 CHECK(delivered IN (0,1)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 thread_id TEXT,
 routing TEXT,
 memory_saved INTEGER NOT NULL DEFAULT 0 CHECK(memory_saved IN (0,1)),
 completed_at INTEGER,
 channel TEXT NOT NULL CHECK(channel IN ('telegram','whatsapp','discord','shortcuts')),
 delivery_id TEXT UNIQUE REFERENCES messenger_deliveries(id),
 keyed_shortcut INTEGER NOT NULL DEFAULT 0 CHECK(keyed_shortcut IN (0,1)),
 CHECK((channel='shortcuts' AND delivery_id IS NULL) OR (channel<>'shortcuts' AND keyed_shortcut=0))
);
CREATE UNIQUE INDEX turns_owner ON turns(user_id,id);
WITH history AS (
 SELECT rowid AS original,*,
 CASE WHEN id GLOB 'telegram-*' THEN 'telegram'
      WHEN id GLOB 'whatsapp-*' THEN 'whatsapp'
      WHEN id GLOB 'discord-*' THEN 'discord'
      WHEN id GLOB 'shortcut-*' THEN 'shortcuts' END AS channel
 FROM bot_turns
)
INSERT INTO turns
 SELECT original,h.id,chat_id,user_id,user_text,state,reply,delivered,created_at,thread_id,routing,
 memory_saved,completed_at,h.channel,d.id,(h.channel='shortcuts' AND length(h.id)=41)
 FROM history h LEFT JOIN messenger_deliveries d
 ON d.id=CASE h.channel WHEN 'telegram' THEN substr(h.id,10)
    WHEN 'whatsapp' THEN '-'||substr(h.id,10) WHEN 'discord' THEN '-'||substr(h.id,9) END
 AND d.provider=h.channel;
CREATE TABLE receipts (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(length(operation)>0),
  arguments TEXT NOT NULL CHECK(json_valid(arguments)
    AND json_extract(arguments,'$.userId') IS user_id
    AND json_extract(arguments,'$.name') IS operation),
  result TEXT NOT NULL CHECK(json_valid(result)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id,turn_id) REFERENCES turns(user_id,id) ON DELETE CASCADE
);
INSERT INTO receipts SELECT id,user_id,turn_id,operation,arguments,result,created_at FROM bot_operations;
DROP TABLE bot_operations;
DROP TRIGGER clear_orphaned_threads;
DROP TABLE bot_turns;
DROP TABLE bot_threads;
ALTER TABLE conversations RENAME TO bot_threads;
ALTER TABLE turns RENAME TO bot_turns;
ALTER TABLE receipts RENAME TO bot_operations;
CREATE INDEX bot_operations_user ON bot_operations(user_id,turn_id);
CREATE INDEX bot_threads_user_chat_order ON bot_threads(user_id,chat_id,updated_at DESC,id DESC);
CREATE INDEX bot_turns_user_thread ON bot_turns(user_id,thread_id,sequence DESC);
CREATE INDEX bot_turns_expiry ON bot_turns(completed_at);
CREATE TRIGGER delivered_turn_expiry AFTER UPDATE OF delivered ON bot_turns
WHEN NEW.delivered=1 AND NEW.completed_at IS NULL BEGIN
  UPDATE bot_turns SET completed_at=unixepoch() WHERE id=NEW.id;
END;
CREATE TRIGGER failed_turn_expiry AFTER UPDATE OF status ON messenger_deliveries
WHEN NEW.status='failed' BEGIN
  UPDATE bot_turns SET completed_at=unixepoch() WHERE delivery_id=NEW.id AND completed_at IS NULL;
END;
CREATE TRIGGER expire_turn_receipts AFTER DELETE ON bot_turns WHEN OLD.keyed_shortcut=1 BEGIN
  INSERT OR IGNORE INTO expired_shortcut_keys(id,user_id)
    SELECT OLD.id,OLD.user_id WHERE EXISTS (SELECT 1 FROM users WHERE id=OLD.user_id);
END;
CREATE INDEX empty_threads ON bot_threads(updated_at,id) WHERE is_empty=1;
CREATE INDEX unlinked_age ON bot_turns(thread_id,coalesce(completed_at,unixepoch(created_at)),id)
  WHERE thread_id IS NULL;

CREATE TRIGGER mark_thread_insert AFTER INSERT ON bot_turns WHEN NEW.thread_id IS NOT NULL BEGIN
  UPDATE bot_threads SET is_empty=0 WHERE id=NEW.thread_id AND user_id=NEW.user_id AND is_empty=1;
END;
CREATE TRIGGER mark_thread_change AFTER UPDATE OF thread_id ON bot_turns WHEN OLD.thread_id IS NOT NEW.thread_id BEGIN
  UPDATE bot_threads SET is_empty=0 WHERE id=NEW.thread_id AND user_id=NEW.user_id AND is_empty=1;
  UPDATE bot_threads SET is_empty=1 WHERE id=OLD.thread_id AND user_id=OLD.user_id
    AND NOT EXISTS(SELECT 1 FROM bot_turns WHERE thread_id=OLD.thread_id AND user_id=OLD.user_id);
END;
CREATE TRIGGER mark_thread_delete AFTER DELETE ON bot_turns WHEN OLD.thread_id IS NOT NULL BEGIN
  UPDATE bot_threads SET is_empty=1 WHERE id=OLD.thread_id AND user_id=OLD.user_id
    AND NOT EXISTS(SELECT 1 FROM bot_turns WHERE thread_id=OLD.thread_id AND user_id=OLD.user_id);
END;
CREATE TRIGGER clear_orphaned_threads BEFORE DELETE ON bot_threads BEGIN
  UPDATE bot_turns SET thread_id=NULL,routing=NULL WHERE thread_id=OLD.id AND user_id=OLD.user_id;
END;
CREATE TRIGGER cancel_unlink AFTER DELETE ON linked_accounts
WHEN OLD.provider IN ('telegram','whatsapp','discord') BEGIN
  UPDATE scoring_work SET completed_at=unixepoch(),payload=NULL,user_id=NULL,sender_id=NULL
    WHERE sender_id=OLD.provider_id AND user_id=OLD.user_id AND completed_at IS NULL
    AND provider=OLD.provider;
  UPDATE messenger_introductions SET answer_id='closed',decision='expired'
    WHERE user_id=OLD.user_id AND provider=OLD.provider AND answer_id IS NULL;
END;

CREATE TRIGGER cancel_move AFTER UPDATE OF user_id ON linked_accounts
WHEN OLD.provider IN ('telegram','whatsapp','discord') AND OLD.user_id<>NEW.user_id BEGIN
  UPDATE scoring_work SET completed_at=unixepoch(),payload=NULL,user_id=NULL,sender_id=NULL
    WHERE sender_id=OLD.provider_id AND user_id=OLD.user_id AND completed_at IS NULL
    AND provider=OLD.provider;
  UPDATE messenger_introductions SET answer_id='closed',decision='expired'
    WHERE user_id=OLD.user_id AND provider=OLD.provider AND answer_id IS NULL;
END;
