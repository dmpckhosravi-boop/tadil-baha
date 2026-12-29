'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const SCHEMA_VERSION = 1;
const SCHEMA_PATH = path.join(__dirname, 'database-schema.sql');

function nowIso() { return new Date().toISOString(); }
function safeJson(value, fallback) {
  try { return JSON.parse(value); } catch (e) { return fallback; }
}
function json(value) { return JSON.stringify(value == null ? null : value); }
function escapeLike(value) {
  return String(value == null ? '' : value).replace(/[\\%_]/g, function (ch) { return '\\' + ch; });
}
function hashText(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}
function catalogDataFingerprint(catalog) {
  var series = (catalog && catalog.series) || {};
  var data = {};
  Object.keys(series).sort().forEach(function (key) {
    var item = series[key] || {};
    data[key] = {
      kind: item.kind, list: item.list, code: item.code, title: item.title,
      titles: item.titles || {}, obs: item.obs || {}, obsSources: item.obsSources || {}
    };
  });
  return hashText(JSON.stringify(data));
}
function contractSummaryFields(contract) {
  return Object.keys(contract || {}).filter(function (key) {
    return key !== 'chapters' && key !== 'statuses' && key !== 'contractorLogo' && key !== 'employerLogo';
  });
}
function changedContractFields(before, after) {
  var keys = {};
  contractSummaryFields(before).concat(contractSummaryFields(after)).forEach(function (key) { keys[key] = true; });
  return Object.keys(keys).filter(function (key) {
    return JSON.stringify(before ? before[key] : undefined) !== JSON.stringify(after ? after[key] : undefined);
  });
}

class TadilDatabase {
  constructor(dbPath) {
    if (!dbPath) throw new Error('مسیر پایگاه داده مشخص نشده است.');
    this.dbPath = path.resolve(dbPath);
    this.db = null;
    this.listeners = [];
    this.open();
  }

  onChange(listener) {
    if (typeof listener !== 'function') return function () { };
    this.listeners.push(listener);
    var self = this;
    return function () { self.listeners = self.listeners.filter(function (item) { return item !== listener; }); };
  }

  emitChange(meta) {
    var payload = Object.assign({ at: nowIso(), path: this.dbPath }, meta || {});
    this.listeners.forEach(function (listener) { try { listener(payload); } catch (e) { } });
  }

  open() {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new Database(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.db.pragma('synchronous = NORMAL');
    this.migrate();
  }

  migrate() {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
    var current = this.db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations').get().version;
    if (current < 1) {
      var schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
      var applyInitial = this.db.transaction(function () {
        this.db.exec(schemaSql);
        this.db.prepare('INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)').run(SCHEMA_VERSION, 'initial_schema', nowIso());
      }.bind(this));
      applyInitial();
    }
  }

  close() {
    if (!this.db) return;
    try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch (e) { }
    try { this.db.close(); } catch (e) { }
    this.db = null;
  }

  reopen() {
    if (this.db) this.close();
    this.open();
  }

  info(options) {
    if (!this.db) return { ok: false, error: 'پایگاه داده بسته است.' };
    if (options && options.checkIntegrity) this.integrityCheck();
    var count = this.db.prepare('SELECT COUNT(*) AS n FROM contracts WHERE deleted_at IS NULL').get().n;
    var seriesCount = this.db.prepare('SELECT COUNT(*) AS n FROM indicator_series WHERE deleted_at IS NULL').get().n;
    var observationCount = this.db.prepare('SELECT COUNT(*) AS n FROM indicator_observations').get().n;
    return {
      ok: true, path: this.dbPath, exists: fs.existsSync(this.dbPath),
      size: fs.existsSync(this.dbPath) ? fs.statSync(this.dbPath).size : 0,
      journalMode: this.db.pragma('journal_mode', { simple: true }),
      foreignKeys: this.db.pragma('foreign_keys', { simple: true }),
      busyTimeout: this.db.pragma('busy_timeout', { simple: true }),
      synchronous: this.db.pragma('synchronous', { simple: true }),
      sqliteVersion: this.db.prepare('SELECT sqlite_version() AS version').get().version,
      schemaVersion: this.db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get().v,
      contracts: count, series: seriesCount, observations: observationCount,
      integrity: this.lastIntegrity || 'بررسی نشده'
    };
  }

  integrityCheck() {
    var result = this.db.pragma('integrity_check', { simple: true });
    this.lastIntegrity = result;
    return result;
  }

  getSetting(key, fallback) {
    var row = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(String(key));
    return row ? row.value : fallback;
  }

  setSetting(key, value) {
    var now = nowIso();
    this.db.prepare('INSERT INTO app_settings(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .run(String(key), String(value), now);
    this.emitChange({ source: 'setSetting', key: String(key) });
    return { ok: true };
  }

  getState() {
    var row = this.db.prepare('SELECT state_json FROM app_state WHERE id = 1').get();
    if (!row) return null;
    return safeJson(row.state_json, null);
  }

  addAudit(entityType, entityId, action, details) {
    this.db.prepare('INSERT INTO audit_logs(entity_type, entity_id, action, details_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(String(entityType || ''), String(entityId || ''), String(action || ''), json(details || {}), nowIso());
  }

  getAuditLogs(options) {
    options = options || {};
    var limit = Math.max(1, Math.min(500, Number(options.limit) || 50));
    var rows;
    if (options.entityType) {
      rows = this.db.prepare('SELECT id, entity_type, entity_id, action, details_json, created_at FROM audit_logs WHERE entity_type = ? ORDER BY id DESC LIMIT ?')
        .all(String(options.entityType), limit);
    } else {
      rows = this.db.prepare('SELECT id, entity_type, entity_id, action, details_json, created_at FROM audit_logs ORDER BY id DESC LIMIT ?').all(limit);
    }
    return rows.map(function (row) {
      return {
        id: row.id, entityType: row.entity_type, entityId: row.entity_id, action: row.action,
        details: safeJson(row.details_json, {}), createdAt: row.created_at
      };
    });
  }

  upsertContractRow(contract, timestamp, actionOverride) {
    var now = timestamp || nowIso();
    var id = String(contract && contract.id || '');
    if (!id) throw new Error('شناسه قرارداد برای ذخیره در پایگاه داده الزامی است.');
    var existing = this.db.prepare('SELECT id, data_json, deleted_at FROM contracts WHERE id = ?').get(id);
    var before = existing ? safeJson(existing.data_json, null) : null;
    var equipmentFallback = contract.equipmentFallback || {};
    this.db.prepare(`
      INSERT INTO contracts (
        id, contract_no, title, employer, consultant, contractor, tender_type, tender_date,
        start_date, duration_months, allowed_days, handover_date, base_year, base_quarter,
        base_source, base_kind, base_month, k, delay_mode, allow_suspect, prior_amount,
        contractor_logo, employer_logo, equipment_fallback_json, tags_json, version,
        data_json, created_at, updated_at, deleted_at
      ) VALUES (
        @id, @contract_no, @title, @employer, @consultant, @contractor, @tender_type, @tender_date,
        @start_date, @duration_months, @allowed_days, @handover_date, @base_year, @base_quarter,
        @base_source, @base_kind, @base_month, @k, @delay_mode, @allow_suspect, @prior_amount,
        @contractor_logo, @employer_logo, @equipment_fallback_json, @tags_json, @version,
        @data_json, @created_at, @updated_at, NULL
      ) ON CONFLICT(id) DO UPDATE SET
        contract_no = excluded.contract_no, title = excluded.title, employer = excluded.employer,
        consultant = excluded.consultant, contractor = excluded.contractor, tender_type = excluded.tender_type,
        tender_date = excluded.tender_date, start_date = excluded.start_date, duration_months = excluded.duration_months,
        allowed_days = excluded.allowed_days, handover_date = excluded.handover_date, base_year = excluded.base_year,
        base_quarter = excluded.base_quarter, base_source = excluded.base_source, base_kind = excluded.base_kind,
        base_month = excluded.base_month, k = excluded.k, delay_mode = excluded.delay_mode,
        allow_suspect = excluded.allow_suspect, prior_amount = excluded.prior_amount,
        contractor_logo = excluded.contractor_logo, employer_logo = excluded.employer_logo,
        equipment_fallback_json = excluded.equipment_fallback_json, tags_json = excluded.tags_json,
        version = excluded.version, data_json = excluded.data_json, updated_at = excluded.updated_at, deleted_at = NULL
    `).run({
      id: id,
      contract_no: String(contract.contractNo || ''), title: String(contract.title || ''),
      employer: String(contract.employer || ''), consultant: String(contract.consultant || ''),
      contractor: String(contract.contractor || ''), tender_type: String(contract.tenderType || ''),
      tender_date: String(contract.tenderDate || ''), start_date: String(contract.startDate || ''),
      duration_months: Number(contract.durationMonths) || 0, allowed_days: Number(contract.allowedDays) || 0,
      handover_date: String(contract.handoverDate || ''), base_year: Number(contract.baseYear) || null,
      base_quarter: Number(contract.baseQuarter) || null, base_source: String(contract.baseSource || ''),
      base_kind: String(contract.baseKind || ''), base_month: String(contract.baseMonth || ''),
      k: String(contract.k == null ? '' : contract.k), delay_mode: String(contract.delayMode || ''),
      allow_suspect: contract.allowSuspect ? 1 : 0, prior_amount: String(contract.prior == null ? '0' : contract.prior),
      contractor_logo: String(contract.contractorLogo || ''), employer_logo: String(contract.employerLogo || ''),
      equipment_fallback_json: json(equipmentFallback), tags_json: json(Array.isArray(contract.tags) ? contract.tags : []),
      version: Number(contract.version) || 1, data_json: json(contract),
      created_at: existing ? (this.db.prepare('SELECT created_at FROM contracts WHERE id = ?').get(id).created_at || now) : now,
      updated_at: now
    });
    var action = actionOverride || (!existing || existing.deleted_at ? 'create' : (existing.data_json === json(contract) ? null : 'update'));
    if (action) {
      this.addAudit('contract', id, action, {
        title: contract.title || '', contractNo: contract.contractNo || '',
        changedFields: action === 'update' && before ? changedContractFields(before, contract) : []
      });
    }
    this.syncContractChildren(contract, now);
  }

  syncContractChildren(contract, now) {
    var contractId = String(contract.id);
    var chapters = Array.isArray(contract.chapters) ? contract.chapters : [];
    var statuses = Array.isArray(contract.statuses) ? contract.statuses : [];
    var existingChapters = this.db.prepare('SELECT id FROM contract_chapters WHERE contract_id = ?').all(contractId);
    var existingStatuses = this.db.prepare('SELECT id FROM contract_statuses WHERE contract_id = ?').all(contractId);
    var chapterIds = {}, statusIds = {};
    var upsertChapter = this.db.prepare(`
      INSERT INTO contract_chapters(id, contract_id, list_name, code, title, mode, material_target, sort_order, data_json, created_at, updated_at, deleted_at)
      VALUES (@id, @contract_id, @list_name, @code, @title, @mode, @material_target, @sort_order, @data_json, @created_at, @updated_at, NULL)
      ON CONFLICT(id) DO UPDATE SET list_name = excluded.list_name, code = excluded.code, title = excluded.title,
        mode = excluded.mode, material_target = excluded.material_target, sort_order = excluded.sort_order,
        data_json = excluded.data_json, updated_at = excluded.updated_at, deleted_at = NULL
    `);
    for (var i = 0; i < chapters.length; i++) {
      var ch = chapters[i] || {};
      var chId = String(ch.id || '');
      if (!chId) continue;
      chapterIds[chId] = true;
      var existingCh = this.db.prepare('SELECT created_at FROM contract_chapters WHERE id = ?').get(chId);
      upsertChapter.run({
        id: chId, contract_id: contractId, list_name: String(ch.list || ''), code: String(ch.code || ''),
        title: String(ch.title || ''), mode: String(ch.mode || 'normal'), material_target: String(ch.materialTarget || ''),
        sort_order: i, data_json: json(ch), created_at: existingCh ? existingCh.created_at : now, updated_at: now
      });
    }
    existingChapters.forEach(function (row) {
      if (!chapterIds[row.id]) this.db.prepare('UPDATE contract_chapters SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);
    }, this);
    var upsertStatus = this.db.prepare(`
      INSERT INTO contract_statuses(id, contract_id, status_no, kind, from_date, to_date, note, sort_order, data_json, created_at, updated_at, deleted_at)
      VALUES (@id, @contract_id, @status_no, @kind, @from_date, @to_date, @note, @sort_order, @data_json, @created_at, @updated_at, NULL)
      ON CONFLICT(id) DO UPDATE SET status_no = excluded.status_no, kind = excluded.kind,
        from_date = excluded.from_date, to_date = excluded.to_date, note = excluded.note,
        sort_order = excluded.sort_order, data_json = excluded.data_json, updated_at = excluded.updated_at, deleted_at = NULL
    `);
    var deleteLines = this.db.prepare('DELETE FROM status_lines WHERE status_id = ?');
    var insertLine = this.db.prepare('INSERT INTO status_lines(status_id, chapter_id, current_amount, previous_amount, data_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (var j = 0; j < statuses.length; j++) {
      var st = statuses[j] || {};
      var stId = String(st.id || '');
      if (!stId) continue;
      statusIds[stId] = true;
      var existingSt = this.db.prepare('SELECT created_at FROM contract_statuses WHERE id = ?').get(stId);
      upsertStatus.run({
        id: stId, contract_id: contractId, status_no: String(st.no || ''), kind: String(st.kind || ''),
        from_date: String(st.from || ''), to_date: String(st.to || ''), note: String(st.note || ''),
        sort_order: j, data_json: json(st), created_at: existingSt ? existingSt.created_at : now, updated_at: now
      });
      deleteLines.run(stId);
      var lines = st.lines || {};
      Object.keys(lines).forEach(function (chapterId) {
        var line = lines[chapterId] || {};
        insertLine.run(stId, String(chapterId), String(line.current == null ? '' : line.current), String(line.prev == null ? '' : line.prev), json(line), now);
      });
    }
    existingStatuses.forEach(function (row) {
      if (!statusIds[row.id]) {
        this.db.prepare('UPDATE contract_statuses SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);
        deleteLines.run(row.id);
      }
    }, this);
  }

  softDeleteContractRow(id, timestamp) {
    var now = timestamp || nowIso();
    var existing = this.db.prepare('SELECT id, deleted_at FROM contracts WHERE id = ?').get(String(id));
    if (!existing || existing.deleted_at) return false;
    this.db.prepare('UPDATE contracts SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, String(id));
    this.db.prepare('UPDATE contract_chapters SET deleted_at = ?, updated_at = ? WHERE contract_id = ?').run(now, now, String(id));
    this.db.prepare('UPDATE contract_statuses SET deleted_at = ?, updated_at = ? WHERE contract_id = ?').run(now, now, String(id));
    this.db.prepare('DELETE FROM status_lines WHERE status_id IN (SELECT id FROM contract_statuses WHERE contract_id = ?)').run(String(id));
    this.addAudit('contract', String(id), 'delete', {});
    return true;
  }

  syncContracts(contracts) {
    var incoming = Array.isArray(contracts) ? contracts : [];
    var now = nowIso();
    var incomingIds = {};
    var existing = this.db.prepare('SELECT id, data_json, deleted_at FROM contracts').all();
    incoming.forEach(function (contract) {
      if (!contract || !contract.id) return;
      incomingIds[contract.id] = true;
      var existingRow = existing.filter(function (row) { return row.id === contract.id; })[0];
      var dataJson = json(contract);
      var action = !existingRow || existingRow.deleted_at ? 'create' : (existingRow.data_json === dataJson ? null : 'update');
      this.upsertContractRow(contract, now, action);
    }, this);
    existing.forEach(function (row) {
      if (incomingIds[row.id] || row.deleted_at) return;
      this.softDeleteContractRow(row.id, now);
    }, this);
  }

  clearIndicators() {
    this.db.prepare('DELETE FROM indicator_observations').run();
    this.db.prepare('DELETE FROM indicator_series').run();
    this.db.prepare('DELETE FROM indicator_sources').run();
  }

  replaceIndicators(catalog) {
    var now = nowIso();
    var seriesMap = (catalog && catalog.series) || {};
    var sources = Array.isArray(catalog && catalog.sources) ? catalog.sources : [];
    this.clearIndicators();
    var insertSeries = this.db.prepare(`
      INSERT INTO indicator_series(key, kind, list_name, code, title, bookmarked, flags_json, titles_json, notes_json, created_at, updated_at, deleted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
    `);
    var insertObs = this.db.prepare('INSERT INTO indicator_observations(series_key, year, period, value_tenths, source_filename, note, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    var insertSource = this.db.prepare('INSERT INTO indicator_sources(kind, name, imported_at, row_count) VALUES (?, ?, ?, ?)');
    var seriesCount = 0, observationCount = 0;
    Object.keys(seriesMap).forEach(function (key) {
      var item = seriesMap[key] || {};
      insertSeries.run(
        key, String(item.kind || ''), String(item.list || ''), String(item.code || ''), String(item.title || ''),
        item.bookmarked === true ? 1 : 0, json(item.flags || {}), json(item.titles || {}), json(item.obsNotes || {}), now, now
      );
      seriesCount++;
      var obs = item.obs || {};
      var obsSources = item.obsSources || {};
      Object.keys(obs).forEach(function (year) {
        var byPeriod = obs[year] || {};
        var sourcesByPeriod = obsSources[year] || {};
        Object.keys(byPeriod).forEach(function (period) {
          var numericYear = parseInt(String(year).replace(/[۰-۹]/g, function (d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); }), 10);
          if (!isFinite(numericYear)) return;
          var value = Math.round(Number(byPeriod[period]));
          if (!isFinite(value)) return;
          insertObs.run(key, numericYear, String(period), value, String(sourcesByPeriod[period] || ''), '', now);
          observationCount++;
        });
      });
    });
    sources.forEach(function (source) {
      insertSource.run(String(source.kind || ''), String(source.name || ''), String(source.date || ''), Number(source.rows) || 0);
    });
    this.addAudit('indicators', 'catalog', 'sync', { series: seriesCount, observations: observationCount, sources: sources.length });
  }

  syncSeriesMetadataOnly(catalog) {
    var now = nowIso();
    var seriesMap = (catalog && catalog.series) || {};
    var existingKeys = this.db.prepare('SELECT key FROM indicator_series').all().map(function (row) { return row.key; });
    var incomingKeys = {};
    var upsert = this.db.prepare(`
      INSERT INTO indicator_series(key, kind, list_name, code, title, bookmarked, flags_json, titles_json, notes_json, created_at, updated_at, deleted_at)
      VALUES (@key, @kind, @list_name, @code, @title, @bookmarked, @flags_json, @titles_json, @notes_json, @created_at, @updated_at, NULL)
      ON CONFLICT(key) DO UPDATE SET title = excluded.title, bookmarked = excluded.bookmarked,
        flags_json = excluded.flags_json, titles_json = excluded.titles_json, notes_json = excluded.notes_json,
        updated_at = excluded.updated_at, deleted_at = NULL
    `);
    Object.keys(seriesMap).forEach(function (key) {
      var item = seriesMap[key] || {};
      incomingKeys[key] = true;
      var existing = this.db.prepare('SELECT created_at FROM indicator_series WHERE key = ?').get(key);
      upsert.run({
        key: key, kind: String(item.kind || ''), list_name: String(item.list || ''), code: String(item.code || ''),
        title: String(item.title || ''), bookmarked: item.bookmarked === true ? 1 : 0,
        flags_json: json(item.flags || {}), titles_json: json(item.titles || {}), notes_json: json(item.obsNotes || {}),
        created_at: existing ? existing.created_at : now, updated_at: now
      });
    }, this);
    existingKeys.forEach(function (key) {
      if (!incomingKeys[key]) this.db.prepare('UPDATE indicator_series SET deleted_at = ?, updated_at = ? WHERE key = ?').run(now, now, key);
    }, this);
    var sources = Array.isArray(catalog && catalog.sources) ? catalog.sources : [];
    this.db.prepare('DELETE FROM indicator_sources').run();
    var insertSource = this.db.prepare('INSERT INTO indicator_sources(kind, name, imported_at, row_count) VALUES (?, ?, ?, ?)');
    sources.forEach(function (source) {
      insertSource.run(String(source.kind || ''), String(source.name || ''), String(source.date || ''), Number(source.rows) || 0);
    });
  }

  saveState(state) {
    if (!state || typeof state !== 'object') throw new Error('وضعیت برنامه برای ذخیره معتبر نیست.');
    var serialized = JSON.stringify(state);
    var catalogHash = catalogDataFingerprint(state.catalog || {});
    var previous = this.db.prepare('SELECT state_json, catalog_hash FROM app_state WHERE id = 1').get();
    if (previous && previous.state_json === serialized) {
      return { ok: true, changed: false, catalogChanged: false, info: this.info() };
    }
    var self = this;
    var catalogChanged = !previous || previous.catalog_hash !== catalogHash;
    var run = this.db.transaction(function () {
      self.syncContracts(state.contracts || []);
      if (catalogChanged) self.replaceIndicators(state.catalog || {});
      else if (state.catalog) self.syncSeriesMetadataOnly(state.catalog);
      var now = nowIso();
      self.db.prepare('INSERT INTO app_state(id, state_json, catalog_hash, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json, catalog_hash = excluded.catalog_hash, updated_at = excluded.updated_at')
        .run(serialized, catalogHash, now);
      self.db.prepare('INSERT INTO local_sync_queue(entity_type, entity_id, action, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('state', '1', 'save', json({ contracts: (state.contracts || []).length, catalogChanged: catalogChanged }), now);
      if (self.db.prepare('SELECT COUNT(*) AS n FROM local_sync_queue').get().n > 200) {
        self.db.prepare('DELETE FROM local_sync_queue WHERE id NOT IN (SELECT id FROM local_sync_queue ORDER BY id DESC LIMIT 200)').run();
      }
    });
    run();
    if (!previous || previous.state_json !== serialized) this.emitChange({ source: 'saveState', changed: true, catalogChanged: catalogChanged });
    return { ok: true, changed: true, catalogChanged: catalogChanged, info: this.info() };
  }

  listContracts(options) {
    options = options || {};
    var limit = Math.max(1, Math.min(500, Number(options.limit) || 100));
    var clauses = ['deleted_at IS NULL'], params = [];
    if (options.search) {
      var needle = '%' + escapeLike(options.search) + '%';
      clauses.push("(title LIKE ? ESCAPE '\\' OR contract_no LIKE ? ESCAPE '\\' OR employer LIKE ? ESCAPE '\\' OR contractor LIKE ? ESCAPE '\\')");
      params.push(needle, needle, needle, needle);
    }
    var sql = 'SELECT id, contract_no, title, employer, contractor, data_json, updated_at FROM contracts WHERE ' + clauses.join(' AND ') + ' ORDER BY updated_at DESC LIMIT ?';
    params.push(limit);
    var statement = this.db.prepare(sql);
    return statement.all.apply(statement, params).map(function (row) {
      return { id: row.id, contractNo: row.contract_no, title: row.title, employer: row.employer, contractor: row.contractor, updatedAt: row.updated_at, data: safeJson(row.data_json, null) };
    });
  }

  getContract(id) {
    var row = this.db.prepare('SELECT data_json FROM contracts WHERE id = ? AND deleted_at IS NULL').get(String(id));
    return row ? safeJson(row.data_json, null) : null;
  }

  saveContract(contract) {
    var run = this.db.transaction(function () {
      this.upsertContractRow(contract);
    }.bind(this));
    run();
    this.emitChange({ source: 'saveContract', entityId: contract && contract.id });
    return this.getContract(contract.id);
  }

  deleteContract(id) {
    var run = this.db.transaction(function () { this.softDeleteContractRow(id); }.bind(this));
    run();
    this.emitChange({ source: 'deleteContract', entityId: String(id) });
    return { ok: true };
  }

  listIndicators(options) {
    options = options || {};
    var limit = Math.max(1, Math.min(1000, Number(options.limit) || 200));
    var clauses = ['deleted_at IS NULL'], params = [];
    if (options.kind) { clauses.push('kind = ?'); params.push(String(options.kind)); }
    if (options.list) { clauses.push('list_name = ?'); params.push(String(options.list)); }
    if (options.search) {
      var needle = '%' + escapeLike(options.search) + '%';
      clauses.push("(title LIKE ? ESCAPE '\\' OR list_name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\')");
      params.push(needle, needle, needle);
    }
    var sql = 'SELECT key, kind, list_name, code, title, bookmarked, flags_json, updated_at FROM indicator_series WHERE ' + clauses.join(' AND ') + ' ORDER BY kind, list_name, code LIMIT ?';
    params.push(limit);
    var statement = this.db.prepare(sql);
    return statement.all.apply(statement, params).map(function (row) {
      return { key: row.key, kind: row.kind, list: row.list_name, code: row.code, title: row.title, bookmarked: !!row.bookmarked, flags: safeJson(row.flags_json, {}), updatedAt: row.updated_at };
    });
  }

  getIndicatorSeries(key) {
    var row = this.db.prepare('SELECT * FROM indicator_series WHERE key = ? AND deleted_at IS NULL').get(String(key));
    if (!row) return null;
    var observations = this.db.prepare('SELECT year, period, value_tenths, source_filename, note, updated_at FROM indicator_observations WHERE series_key = ? ORDER BY year, period').all(String(key));
    return { key: row.key, kind: row.kind, list: row.list_name, code: row.code, title: row.title, bookmarked: !!row.bookmarked, flags: safeJson(row.flags_json, {}), observations: observations };
  }

  upsertIndicatorSeries(series, observations) {
    var now = nowIso();
    var run = this.db.transaction(function () {
      var existing = this.db.prepare('SELECT created_at FROM indicator_series WHERE key = ?').get(series.key);
      this.db.prepare(`
        INSERT INTO indicator_series(key, kind, list_name, code, title, bookmarked, flags_json, titles_json, notes_json, created_at, updated_at, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, list_name = excluded.list_name, code = excluded.code,
          title = excluded.title, bookmarked = excluded.bookmarked, flags_json = excluded.flags_json,
          titles_json = excluded.titles_json, notes_json = excluded.notes_json, updated_at = excluded.updated_at, deleted_at = NULL
      `).run(String(series.key), String(series.kind || ''), String(series.list || ''), String(series.code || ''), String(series.title || ''),
        series.bookmarked ? 1 : 0, json(series.flags || {}), json(series.titles || {}), json(series.obsNotes || {}),
        existing ? existing.created_at : now, now);
      if (Array.isArray(observations)) {
        this.db.prepare('DELETE FROM indicator_observations WHERE series_key = ?').run(String(series.key));
        var ins = this.db.prepare('INSERT INTO indicator_observations(series_key, year, period, value_tenths, source_filename, note, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        observations.forEach(function (obs) {
          ins.run(String(series.key), Number(obs.year), String(obs.period), Math.round(Number(obs.value)), String(obs.source || ''), String(obs.note || ''), now);
        });
      }
      this.addAudit('indicator', String(series.key), existing ? 'update' : 'create', { title: series.title || '', observations: Array.isArray(observations) ? observations.length : undefined });
    }.bind(this));
    run();
    this.emitChange({ source: 'upsertIndicator', entityId: String(series.key) });
    return this.getIndicatorSeries(series.key);
  }

  deleteIndicatorSeries(key) {
    var now = nowIso();
    var run = this.db.transaction(function () {
      this.db.prepare('UPDATE indicator_series SET deleted_at = ?, updated_at = ? WHERE key = ?').run(now, now, String(key));
      this.db.prepare('DELETE FROM indicator_observations WHERE series_key = ?').run(String(key));
      this.addAudit('indicator', String(key), 'delete', {});
    }.bind(this));
    run();
    this.emitChange({ source: 'deleteIndicator', entityId: String(key) });
    return { ok: true };
  }

  listObservations(seriesKey, options) {
    options = options || {};
    var clauses = ['series_key = ?'], params = [String(seriesKey)];
    if (options.yearFrom != null) { clauses.push('year >= ?'); params.push(Number(options.yearFrom)); }
    if (options.yearTo != null) { clauses.push('year <= ?'); params.push(Number(options.yearTo)); }
    if (options.source) { clauses.push('source_filename = ?'); params.push(String(options.source)); }
    var sql = 'SELECT year, period, value_tenths, source_filename, note FROM indicator_observations WHERE ' + clauses.join(' AND ') + ' ORDER BY year, period LIMIT ?';
    params.push(Math.max(1, Math.min(5000, Number(options.limit) || 1000)));
    var statement = this.db.prepare(sql);
    return statement.all.apply(statement, params).map(function (row) {
      return { year: row.year, period: row.period, valueTenths: row.value_tenths, source: row.source_filename, note: row.note };
    });
  }

  listObservationSources(seriesKey) {
    return this.db.prepare('SELECT DISTINCT source_filename FROM indicator_observations WHERE series_key = ? AND source_filename <> \'\' ORDER BY source_filename').all(String(seriesKey)).map(function (row) { return row.source_filename; });
  }

  async backup(destinationPath) {
    if (!destinationPath) throw new Error('مسیر فایل پشتیبان مشخص نشده است.');
    fs.mkdirSync(path.dirname(path.resolve(destinationPath)), { recursive: true });
    await this.db.backup(path.resolve(destinationPath));
    this.addAudit('database', 'backup', 'backup', { destination: path.resolve(destinationPath) });
    return { ok: true, path: path.resolve(destinationPath), size: fs.statSync(path.resolve(destinationPath)).size };
  }

  restore(sourcePath) {
    var resolved = path.resolve(String(sourcePath || ''));
    if (!fs.existsSync(resolved)) throw new Error('فایل پشتیبان پیدا نشد.');
    var testDb = null;
    try {
      testDb = new Database(resolved, { readonly: true, fileMustExist: true });
      var check = testDb.pragma('integrity_check', { simple: true });
      if (check !== 'ok') throw new Error('بررسی یکپارچگی فایل پشتیبان ناموفق است: ' + check);
      var tables = testDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(function (r) { return r.name; });
      if (tables.indexOf('app_state') < 0 || tables.indexOf('contracts') < 0) throw new Error('فایل انتخاب‌شده پایگاه داده TadilBaha نیست.');
      testDb.close(); testDb = null;
    } catch (e) {
      if (testDb) { try { testDb.close(); } catch (closeError) { } }
      throw e;
    }
    this.close();
    [this.dbPath, this.dbPath + '-wal', this.dbPath + '-shm'].forEach(function (file) {
      try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) { }
    });
    fs.copyFileSync(resolved, this.dbPath);
    this.open();
    this.addAudit('database', 'restore', 'restore', { source: resolved });
    this.emitChange({ source: 'restore', path: this.dbPath });
    return { ok: true, path: this.dbPath, state: this.getState(), info: this.info() };
  }
}

function openDatabase(dbPath) {
  return new TadilDatabase(dbPath);
}

module.exports = {
  TadilDatabase,
  openDatabase,
  catalogDataFingerprint
};
