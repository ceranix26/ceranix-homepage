CREATE TABLE IF NOT EXISTS pdc_unsubscribe (
    recipient_key TEXT PRIMARY KEY CHECK (length(recipient_key) = 64),
    token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
    opted_out_at TEXT
);
