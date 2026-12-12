-- migrations/0044_atlas-kb-citations-chunks.sql
-- EBATT-236 Sprint 1: Atlas KB foundation tables (FK tier 0-1).
--
-- atlas_citations (PRD §6.10c) and atlas_evidence_chunks (PRD §6.10c).
-- Columns/types/PK/constraints mirror docs/atlas/SCHEMA-d1.md §2 exactly;
-- table names gain the atlas_ prefix (spec §2 rationale: a bare `citations`
-- collision is avoided, and PRD §12 L548 binds the write target to the
-- existing ebatt-users-v4 D1 with atlas_* tables).
--
-- Booleans are INTEGER NOT NULL DEFAULT 0 CHECK (col IN (0,1)).
-- atlas_evidence_chunks declares its FK -> atlas_citations at CREATE TABLE
-- time (parent created first in this same migration). No foreign-key pragma
-- toggling (D1 remote API ignores it; FK is enforced by D1 default at apply).

CREATE TABLE atlas_citations (
  citation_id CHAR(64) PRIMARY KEY,
  source_url TEXT NOT NULL,
  source_class TEXT NOT NULL CHECK (source_class IN ('manufacturer_self','marketing','certifier','news','incident_report','field_engineer','peer_reviewed','standards_body','regulator')),
  content_type TEXT NOT NULL CHECK (content_type IN ('datasheet','certificate','press_release','forum','whitepaper','incident','test_report','standards_doc','audit_report')),
  retrieved_at TEXT NOT NULL,
  issuer_verified INTEGER NOT NULL DEFAULT 0 CHECK (issuer_verified IN (0,1)),
  offset_start INTEGER,
  offset_end INTEGER,
  parent_url TEXT
);
CREATE INDEX idx_atlas_citations_source_url ON atlas_citations(source_url);
CREATE INDEX idx_atlas_citations_type_class ON atlas_citations(content_type, source_class);
CREATE INDEX idx_atlas_citations_retrieved ON atlas_citations(retrieved_at);
CREATE INDEX idx_atlas_citations_issuer ON atlas_citations(issuer_verified);

CREATE TABLE atlas_evidence_chunks (
  chunk_id CHAR(64) PRIMARY KEY,
  citation_id CHAR(64) NOT NULL REFERENCES atlas_citations(citation_id),
  chunk_text TEXT NOT NULL,
  embedding_model TEXT NOT NULL,
  embedding_dim INTEGER NOT NULL,
  indexed_at TEXT NOT NULL
);
CREATE INDEX idx_atlas_evidence_chunks_citation ON atlas_evidence_chunks(citation_id);
CREATE INDEX idx_atlas_evidence_chunks_model ON atlas_evidence_chunks(embedding_model, indexed_at);
