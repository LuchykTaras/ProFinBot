CREATE TABLE IF NOT EXISTS consent_events (
    consent_id TEXT NOT NULL PRIMARY KEY,
    subscriber_id TEXT NOT NULL,
    topic_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    status TEXT NOT NULL
        CHECK (status IN ('granted', 'revoked')),
    source TEXT NOT NULL,
    consent_version TEXT NOT NULL,
    changed_at INTEGER NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (sync_status IN ('pending', 'synced', 'error')),
    sync_attempts INTEGER NOT NULL DEFAULT 0,
    next_retry_at INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    synced_at INTEGER,
    UNIQUE (subscriber_id, topic_id, event_id)
);

CREATE TABLE IF NOT EXISTS consent_state (
    subscriber_id TEXT NOT NULL,
    topic_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'revoked'
        CHECK (status IN ('granted', 'revoked')),
    consent_version TEXT NOT NULL,
    last_event_id TEXT NOT NULL,
    changed_at INTEGER NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (sync_status IN ('pending', 'synced', 'error')),
    PRIMARY KEY (subscriber_id, topic_id)
);

CREATE INDEX IF NOT EXISTS idx_consent_events_sync
ON consent_events(sync_status, next_retry_at);

CREATE INDEX IF NOT EXISTS idx_consent_events_subscriber
ON consent_events(subscriber_id, topic_id, changed_at);

CREATE INDEX IF NOT EXISTS idx_consent_state_topic
ON consent_state(topic_id, status, sync_status);