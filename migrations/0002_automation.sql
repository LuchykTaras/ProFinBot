CREATE TABLE IF NOT EXISTS subscriber_sync (
    telegram_user_id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    last_synced_at INTEGER NOT NULL DEFAULT 0,
    last_seen_at INTEGER NOT NULL DEFAULT 0,
    sync_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (sync_status IN ('pending', 'synced', 'error'))
);

CREATE INDEX IF NOT EXISTS idx_subscriber_sync_status
ON subscriber_sync(sync_status);