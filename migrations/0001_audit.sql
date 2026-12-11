CREATE TABLE IF NOT EXISTS audit_dialog (
  chat_id TEXT PRIMARY KEY,
  message_id INTEGER NOT NULL,
  state TEXT NOT NULL
);