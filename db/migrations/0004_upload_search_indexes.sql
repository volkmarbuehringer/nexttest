-- Trigram GIN indexes for the uploads grid's ILIKE filename/mime_type search.
-- pg_trgm is already installed by migration 0001.
CREATE INDEX IF NOT EXISTS uploads_filename_trgm_idx ON uploads USING gin (filename gin_trgm_ops);
CREATE INDEX IF NOT EXISTS uploads_mime_type_trgm_idx ON uploads USING gin (mime_type gin_trgm_ops);
