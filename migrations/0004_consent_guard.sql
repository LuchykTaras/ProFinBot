CREATE TABLE IF NOT EXISTS consent_menu_revision (
    subscriber_id TEXT NOT NULL PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 0
);