-- Local offline SQLite schema for TadilBaha (version 1)
-- All identifiers and values are stored as parameterized SQLite values.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  state_json TEXT NOT NULL,
  catalog_hash TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contracts (
  id TEXT PRIMARY KEY,
  contract_no TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  employer TEXT NOT NULL DEFAULT '',
  consultant TEXT NOT NULL DEFAULT '',
  contractor TEXT NOT NULL DEFAULT '',
  tender_type TEXT NOT NULL DEFAULT '',
  tender_date TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL DEFAULT '',
  duration_months INTEGER NOT NULL DEFAULT 0,
  allowed_days INTEGER NOT NULL DEFAULT 0,
  handover_date TEXT NOT NULL DEFAULT '',
  base_year INTEGER,
  base_quarter INTEGER,
  base_source TEXT,
  base_kind TEXT,
  base_month TEXT,
  k TEXT,
  delay_mode TEXT,
  allow_suspect INTEGER NOT NULL DEFAULT 0,
  prior_amount TEXT NOT NULL DEFAULT '0',
  contractor_logo TEXT NOT NULL DEFAULT '',
  employer_logo TEXT NOT NULL DEFAULT '',
  equipment_fallback_json TEXT NOT NULL DEFAULT '{}',
  tags_json TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS contract_chapters (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  list_name TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'normal',
  material_target TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS contract_statuses (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  status_no TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT '',
  from_date TEXT NOT NULL DEFAULT '',
  to_date TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS status_lines (
  status_id TEXT NOT NULL REFERENCES contract_statuses(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  current_amount TEXT NOT NULL DEFAULT '',
  previous_amount TEXT NOT NULL DEFAULT '',
  data_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (status_id, chapter_id)
);

CREATE TABLE IF NOT EXISTS indicator_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  imported_at TEXT NOT NULL DEFAULT '',
  row_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS indicator_series (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  list_name TEXT NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  bookmarked INTEGER NOT NULL DEFAULT 0,
  flags_json TEXT NOT NULL DEFAULT '{}',
  titles_json TEXT NOT NULL DEFAULT '{}',
  notes_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS indicator_observations (
  series_key TEXT NOT NULL REFERENCES indicator_series(key) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  period TEXT NOT NULL,
  value_tenths INTEGER NOT NULL,
  source_filename TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (series_key, year, period)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

-- Purely local queue kept for future local-only workflows; it is never sent over a network.
CREATE TABLE IF NOT EXISTS local_sync_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  processed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_contracts_title ON contracts(title);
CREATE INDEX IF NOT EXISTS idx_contracts_no ON contracts(contract_no);
CREATE INDEX IF NOT EXISTS idx_contracts_updated ON contracts(updated_at);
CREATE INDEX IF NOT EXISTS idx_chapters_contract ON contract_chapters(contract_id);
CREATE INDEX IF NOT EXISTS idx_statuses_contract ON contract_statuses(contract_id);
CREATE INDEX IF NOT EXISTS idx_lines_status ON status_lines(status_id);
CREATE INDEX IF NOT EXISTS idx_series_lookup ON indicator_series(kind, list_name, code);
CREATE INDEX IF NOT EXISTS idx_series_list_name ON indicator_series(list_name);
CREATE INDEX IF NOT EXISTS idx_observations_period ON indicator_observations(year, period);
CREATE INDEX IF NOT EXISTS idx_observations_source ON indicator_observations(source_filename);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
