-- Migration 0010: Datasheet extraction tracking (EBATT-038)
-- Tracks AI extraction attempts from manufacturer PDF datasheets.

CREATE TABLE datasheet_extractions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  page_count INTEGER,
  extraction_model TEXT NOT NULL,
  extraction_confidence REAL,
  batteries_extracted INTEGER DEFAULT 0,
  discharge_rates_extracted INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'extracting', 'review', 'approved', 'rejected', 'failed')),
  extracted_data_json TEXT,
  error_message TEXT,
  reviewed_by TEXT,
  reviewed_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX idx_extractions_manufacturer ON datasheet_extractions(manufacturer_id);
CREATE INDEX idx_extractions_status ON datasheet_extractions(status);

-- Add source tracking to batteries table (nullable, backward compatible)
ALTER TABLE batteries ADD COLUMN source_extraction_id INTEGER REFERENCES datasheet_extractions(id);
ALTER TABLE batteries ADD COLUMN source_page_number INTEGER;
