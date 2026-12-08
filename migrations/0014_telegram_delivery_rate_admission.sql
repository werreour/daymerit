-- Track durable one-time rate-limit admission per Telegram webhook update.
ALTER TABLE telegram_deliveries ADD COLUMN rate_admitted INTEGER NOT NULL DEFAULT 0;
