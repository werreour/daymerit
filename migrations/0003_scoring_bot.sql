CREATE TABLE scoring_rubric (
  id INTEGER PRIMARY KEY CHECK(id=1),
  document TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO scoring_rubric(id,document) VALUES(1,'{"notes":"Норма — 20 баллов в день. Правила добавляются по просьбе владельца. Если подходящего правила нет, уточни оценку.","rules":[]}');

CREATE TABLE bot_turns (
  id TEXT PRIMARY KEY NOT NULL,
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_text TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '[]',
  reply TEXT,
  delivered INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX bot_turns_chat ON bot_turns(chat_id,created_at DESC);
CREATE TABLE bot_operations (
  id TEXT PRIMARY KEY NOT NULL,
  arguments TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
