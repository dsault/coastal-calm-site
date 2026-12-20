-- Flag conversations that need staff attention (reservations, payment confirmations, complaints, handoffs, etc.).
ALTER TABLE conversations ADD COLUMN needs_attention INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversations ADD COLUMN attention_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_conversations_attention ON conversations (needs_attention, last_at DESC);
