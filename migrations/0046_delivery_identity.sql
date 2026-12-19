-- Populate the bot's public numeric integration ID in Deploy before 0047.
-- An installation with old Telegram receipts cannot skip this binding.
CREATE TABLE delivery_integration (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  bot_id TEXT NOT NULL CHECK(length(bot_id)>0 AND bot_id NOT GLOB '*[^0-9]*')
);
-- A digest cannot identify the original integration. Allow a verified mapping
-- for rows without a pending job or turn, or let the old rows expire first.
CREATE TABLE delivery_providers (
  sequence INTEGER PRIMARY KEY,
  provider TEXT NOT NULL CHECK(provider IN ('discord','whatsapp'))
);

INSERT INTO delivery_integration SELECT singleton,bot_id FROM installation_upgrade;
