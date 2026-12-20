-- Tracks attention alert emails so one conversation does not send repeated emails.
ALTER TABLE conversations ADD COLUMN attention_alert_at TEXT;
ALTER TABLE conversations ADD COLUMN attention_alert_reasons TEXT;
