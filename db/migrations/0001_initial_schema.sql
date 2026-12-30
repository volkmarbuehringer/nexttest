-- Initial schema. Every statement is idempotent so databases created by the
-- previous lazy ensureSchema() path can adopt migrations in place.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS todos (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Databases created before auth existed lack todos.user_id. Add it nullable;
-- `npm run db:seed` assigns those legacy rows to the seeded admin and then
-- restores NOT NULL.
ALTER TABLE todos ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS todos_user_created_idx ON todos (user_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS clients (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'Viewer',
  status TEXT NOT NULL DEFAULT 'Active',
  registered BIGINT NOT NULL,
  deleted_at BIGINT
);

CREATE INDEX IF NOT EXISTS clients_active_registered_idx ON clients (registered DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS clients_active_status_idx ON clients (status, registered DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS clients_active_name_idx ON clients (name) WHERE deleted_at IS NULL;
-- Trigram GIN indexes keep the ILIKE name/email search fast over 600k+ rows.
CREATE INDEX IF NOT EXISTS clients_active_name_trgm_idx ON clients USING gin (name gin_trgm_ops) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS clients_active_email_trgm_idx ON clients USING gin (email gin_trgm_ops) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS lists (
  id SERIAL PRIMARY KEY,
  list JSONB NOT NULL DEFAULT '[]',
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT
);

CREATE INDEX IF NOT EXISTS idx_lists_desc ON lists USING GIN (description gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_lists_title ON lists USING GIN (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS lists_user_id_idx ON lists (user_id);
CREATE INDEX IF NOT EXISTS lists_created_at_id_idx ON lists (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS lists_user_created_at_id_idx ON lists (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS lists_updated_at_id_idx ON lists (updated_at DESC, id DESC);
