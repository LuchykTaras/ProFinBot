CREATE TABLE IF NOT EXISTS consent_menu_refresh (
    subscriber_id TEXT NOT NULL PRIMARY KEY,
    message_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    pending_topics TEXT NOT NULL,
    next_retry_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_consent_menu_refresh_retry
ON consent_menu_refresh(next_retry_at);