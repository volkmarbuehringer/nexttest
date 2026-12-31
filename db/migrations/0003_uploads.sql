-- Uploaded files stored in PostgreSQL as BYTEA (ported from remix3test's
-- /admin/uploads route). Filename and MIME type are untrusted metadata; the
-- download handler serves every row as an attachment with nosniff.

CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size BIGINT NOT NULL CHECK (size >= 0),
  data BYTEA NOT NULL,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS uploads_created_at_idx ON uploads (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS uploads_uploaded_by_idx ON uploads (uploaded_by);
