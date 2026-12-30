-- createSession() deletes expired rows on every login; index the predicate so
-- cleanup does not scan the whole sessions table.
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);
