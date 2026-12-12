-- EBATT-040: Quote Request Engine
-- 6 new tables for RFQ lifecycle: manufacturer profiles, auth, quotes, matching, responses

PRAGMA foreign_keys = ON;

-- Extends manufacturers (0003) with procurement-specific fields
CREATE TABLE manufacturer_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    manufacturer_id INTEGER NOT NULL UNIQUE REFERENCES manufacturers(id),
    regions_served TEXT NOT NULL DEFAULT '[]',
    chemistries_offered TEXT NOT NULL DEFAULT '[]',
    min_order_value_usd INTEGER,
    typical_lead_time_days INTEGER,
    accepts_rfq INTEGER NOT NULL DEFAULT 1,
    max_capacity_ah REAL,
    min_capacity_ah REAL,
    voltage_ranges TEXT DEFAULT '[]',
    certifications TEXT DEFAULT '[]',
    profile_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (profile_status IN ('pending', 'active', 'suspended')),
    notes TEXT,
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch())
) STRICT;

CREATE INDEX idx_mfr_profiles_status ON manufacturer_profiles(profile_status);
CREATE INDEX idx_mfr_profiles_accepts ON manufacturer_profiles(accepts_rfq);

-- Separate auth pool for manufacturer portal users
CREATE TABLE manufacturer_users (
    id TEXT PRIMARY KEY,
    manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
    email TEXT NOT NULL UNIQUE,
    first_name TEXT,
    last_name TEXT,
    role TEXT NOT NULL DEFAULT 'sales_rep'
        CHECK (role IN ('sales_rep', 'admin', 'viewer')),
    email_verified INTEGER NOT NULL DEFAULT 0,
    last_login INTEGER,
    account_status TEXT NOT NULL DEFAULT 'active'
        CHECK (account_status IN ('active', 'suspended', 'deleted')),
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch())
) STRICT;

CREATE INDEX idx_mfr_users_manufacturer ON manufacturer_users(manufacturer_id);
CREATE INDEX idx_mfr_users_email ON manufacturer_users(email);

-- Session management for manufacturer portal
CREATE TABLE manufacturer_sessions (
    id TEXT PRIMARY KEY,
    manufacturer_user_id TEXT NOT NULL REFERENCES manufacturer_users(id),
    expires_at INTEGER NOT NULL,
    last_accessed INTEGER DEFAULT (unixepoch()),
    user_agent TEXT,
    ip_address TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER DEFAULT (unixepoch())
) STRICT;

CREATE INDEX idx_mfr_sessions_user ON manufacturer_sessions(manufacturer_user_id);
CREATE INDEX idx_mfr_sessions_expires ON manufacturer_sessions(expires_at);

-- Core RFQ table
CREATE TABLE quote_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    source_type TEXT NOT NULL
        CHECK (source_type IN ('ieee485_calculator', 'h2_venting_calculator', 'ai_design', 'manual')),
    source_data_json TEXT,
    chemistry TEXT CHECK (chemistry IN ('VRLA', 'LiFePO4', 'NiCd', 'VLA', 'any')),
    system_voltage INTEGER,
    min_capacity_ah REAL,
    quantity INTEGER NOT NULL DEFAULT 1,
    cells_per_string INTEGER,
    application_type TEXT,
    delivery_region TEXT
        CHECK (delivery_region IN ('north_america', 'europe', 'asia_pacific', 'middle_east', 'latin_america', 'africa')),
    delivery_country TEXT,
    delivery_city TEXT,
    required_by_date TEXT,
    urgency TEXT NOT NULL DEFAULT 'standard'
        CHECK (urgency IN ('urgent', 'standard', 'flexible')),
    requirements_text TEXT,
    design_constraints_json TEXT,
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'submitted', 'sent', 'responses_received', 'completed', 'expired', 'cancelled')),
    sent_at INTEGER,
    expires_at INTEGER,
    response_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch())
) STRICT;

CREATE INDEX idx_quotes_user ON quote_requests(user_id);
CREATE INDEX idx_quotes_status ON quote_requests(status);
CREATE INDEX idx_quotes_chemistry ON quote_requests(chemistry);
CREATE INDEX idx_quotes_created ON quote_requests(created_at);

-- Junction: which manufacturers received each RFQ
CREATE TABLE quote_request_manufacturers (
    quote_request_id TEXT NOT NULL REFERENCES quote_requests(id),
    manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
    sent_at INTEGER,
    viewed_at INTEGER,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sent', 'viewed', 'responded', 'declined', 'expired')),
    decline_reason TEXT,
    created_at INTEGER DEFAULT (unixepoch()),
    PRIMARY KEY (quote_request_id, manufacturer_id)
) STRICT;

CREATE INDEX idx_qrm_manufacturer ON quote_request_manufacturers(manufacturer_id);
CREATE INDEX idx_qrm_status ON quote_request_manufacturers(status);

-- Manufacturer responses with immutable battery snapshot
CREATE TABLE quote_responses (
    id TEXT PRIMARY KEY,
    quote_request_id TEXT NOT NULL REFERENCES quote_requests(id),
    manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
    manufacturer_user_id TEXT REFERENCES manufacturer_users(id),
    battery_id INTEGER REFERENCES batteries(id),
    battery_snapshot_json TEXT NOT NULL,
    offered_model_name TEXT NOT NULL,
    offered_chemistry TEXT NOT NULL,
    offered_capacity_ah REAL NOT NULL,
    offered_voltage REAL NOT NULL,
    unit_price_amount REAL NOT NULL,
    unit_price_currency TEXT NOT NULL DEFAULT 'USD'
        CHECK (unit_price_currency IN ('USD', 'EUR', 'GBP', 'CNY', 'AUD', 'NZD')),
    total_price_amount REAL,
    quantity_offered INTEGER NOT NULL,
    lead_time_days INTEGER NOT NULL,
    shipping_cost_amount REAL,
    shipping_cost_currency TEXT DEFAULT 'USD',
    shipping_method TEXT,
    warranty_years INTEGER,
    warranty_terms TEXT,
    payment_terms TEXT,
    valid_until INTEGER,
    conditions_text TEXT,
    meets_spec INTEGER,
    compliance_notes TEXT,
    status TEXT NOT NULL DEFAULT 'submitted'
        CHECK (status IN ('submitted', 'under_review', 'accepted', 'rejected', 'withdrawn', 'expired')),
    submitted_at INTEGER DEFAULT (unixepoch()),
    reviewed_at INTEGER,
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch())
) STRICT;

CREATE INDEX idx_responses_quote ON quote_responses(quote_request_id);
CREATE INDEX idx_responses_manufacturer ON quote_responses(manufacturer_id);
CREATE INDEX idx_responses_status ON quote_responses(status);
