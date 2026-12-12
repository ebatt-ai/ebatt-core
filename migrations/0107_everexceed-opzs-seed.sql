-- Data withheld from the public repository: third-party catalogue rows that eBatt Limited
-- does not have the right to republish. The file is kept so migration numbering holds, and any
-- table change it made is kept below, because later code reads those columns.
ALTER TABLE batteries ADD COLUMN product_designation TEXT;
ALTER TABLE batteries ADD COLUMN capacity_tolerance_pct REAL;
INSERT OR IGNORE INTO manufacturers (name) VALUES ('EverExceed');
