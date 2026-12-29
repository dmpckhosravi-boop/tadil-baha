'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../electron/database.js');

function sampleState() {
  return {
    version: 1,
    catalog: {
      sources: [{ kind: 'field', name: 'sample.csv', date: '2026-01-01T00:00:00.000Z', rows: 2 }],
      lists: { 'ابنیه': { name: 'ابنیه', codes: { '01': 'عملیات تخریب' } } },
      series: {
        'field|ابنیه|*': {
          key: 'field|ابنیه|*', kind: 'field', list: 'ابنیه', code: '*', title: 'شاخص رشته‌ای ابنیه',
          titles: { '1400': 'شاخص رشته‌ای ابنیه' }, obs: { '1400': { '4': 1000 }, '1401': { '4': 1200 } },
          obsSources: { '1400': { '4': 'sample.csv' }, '1401': { '4': 'sample.csv' } },
          flags: {}, bookmarked: false
        },
        'field|راه|*': {
          key: 'field|راه|*', kind: 'field', list: 'راه', code: '*', title: 'شاخص رشته‌ای راه',
          titles: { '1400': 'شاخص رشته‌ای راه' }, obs: { '1400': { '4': 1002 }, '1401': { '4': 1202 } },
          obsSources: { '1400': { '4': 'sample.csv' }, '1401': { '4': 'sample.csv' } },
          flags: {}, bookmarked: false
        }
      }
    },
    contracts: [
      {
        id: 'c1', contractNo: '1450', title: 'پیمان نمونه', employer: 'کارفرما', consultant: 'مشاور', contractor: 'پیمانکار',
        equipmentFallback: { required: true, civilDiscipline: 'راه', totalAmount: '100,000', estimates: [{ discipline: 'ابنیه', amount: '2000' }, { discipline: 'راه', amount: '1000' }] },
        chapters: [{ id: 'ch1', list: 'ابنیه', code: '*', title: '', mode: 'equip', materialTarget: '' }],
        statuses: [{ id: 's1', no: '1', kind: 'موقت', from: '1401/10/01', to: '1401/12/29', lines: { ch1: { current: '500000', prev: '0' } } }]
      }
    ]
  };
}

test('پایگاه داده SQLite محلی: WAL، کلید خارجی، ذخیره/بازیابی و جست‌وجو', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tadil-db-'));
  const dbPath = path.join(dir, 'tadil.sqlite');
  const db = openDatabase(dbPath);
  try {
    const info = db.info();
    assert.equal(info.journalMode, 'wal');
    assert.equal(info.foreignKeys, 1);
    assert.equal(info.busyTimeout, 5000);
    assert.equal(info.synchronous, 1);
    assert.equal(info.schemaVersion, 1);
    assert.equal(db.integrityCheck(), 'ok');

    const state = sampleState();
    const saved = db.saveState(state);
    assert.equal(saved.ok, true);
    assert.equal(saved.changed, true);
    assert.deepEqual(db.getState(), state);
    assert.equal(db.listContracts({ search: 'نمونه' }).length, 1);
    assert.equal(db.listContracts({ search: 'ناموجود' }).length, 0);
    assert.equal(db.listIndicators({ search: 'راه' }).length, 1);
    assert.equal(db.listIndicators({ kind: 'field' }).length, 2);
    assert.equal(db.listObservations('field|راه|*').length, 2);
    assert.deepEqual(db.listObservationSources('field|راه|*'), ['sample.csv']);

    const logs = db.getAuditLogs({ limit: 20 });
    assert.ok(logs.some(log => log.entityType === 'contract' && log.entityId === 'c1'));
    assert.ok(logs.some(log => log.entityType === 'indicators' && log.action === 'sync'));

    const contract = db.getContract('c1');
    assert.equal(contract.title, 'پیمان نمونه');
    contract.title = 'پیمان ویرایش‌شده';
    db.saveContract(contract);
    assert.equal(db.getContract('c1').title, 'پیمان ویرایش‌شده');
    assert.ok(db.getAuditLogs({ entityType: 'contract' }).some(log => log.action === 'update'));

    // Metadata-only change must not corrupt observations.
    state.catalog.series['field|راه|*'].bookmarked = true;
    const metadataSave = db.saveState(state);
    assert.equal(metadataSave.ok, true);
    assert.equal(metadataSave.catalogChanged, false);
    assert.equal(db.listObservations('field|راه|*').length, 2);
    assert.equal(db.getIndicatorSeries('field|راه|*').bookmarked, true);

    db.upsertIndicatorSeries({ key: 'field|تست|*', kind: 'field', list: 'تست', code: '*', title: 'تست', bookmarked: false, flags: {}, titles: {}, obsNotes: {} }, [{ year: 1402, period: '1', value: 1500, source: 't.csv' }]);
    assert.equal(db.listObservations('field|تست|*')[0].valueTenths, 1500);
    db.deleteIndicatorSeries('field|تست|*');
    assert.equal(db.getIndicatorSeries('field|تست|*'), null);

    db.deleteContract('c1');
    assert.equal(db.getContract('c1'), null);
    assert.equal(db.listContracts().length, 0);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('پشتیبان‌گیری و بازیابی پایگاه داده SQLite', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tadil-db-backup-'));
  const dbPath = path.join(dir, 'tadil.sqlite');
  const backupPath = path.join(dir, 'backup.sqlite');
  const db = openDatabase(dbPath);
  try {
    const state = sampleState();
    db.saveState(state);
    const backed = await db.backup(backupPath);
    assert.equal(backed.ok, true);
    assert.ok(fs.existsSync(backupPath));
    const changed = sampleState();
    changed.contracts[0].title = 'عنوان تغییر یافته';
    db.saveState(changed);
    assert.equal(db.getState().contracts[0].title, 'عنوان تغییر یافته');
    const restored = db.restore(backupPath);
    assert.equal(restored.ok, true);
    assert.equal(db.getState().contracts[0].title, 'پیمان نمونه');
    assert.equal(db.integrityCheck(), 'ok');
    assert.equal(db.info().journalMode, 'wal');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('اعلان تغییر لایهٔ داده پس از نوشتن ارسال می‌شود', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tadil-db-events-'));
  const db = openDatabase(path.join(dir, 'tadil.sqlite'));
  try {
    const events = [];
    db.onChange(meta => events.push(meta));
    db.saveState(sampleState());
    db.setSetting('theme', 'light');
    assert.ok(events.some(event => event.source === 'saveState'));
    assert.ok(events.some(event => event.source === 'setSetting' && event.key === 'theme'));
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ورودی جست‌وجو با wildcard به‌صورت پارامتری امن پردازش می‌شود', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tadil-db-safe-'));
  const db = openDatabase(path.join(dir, 'tadil.sqlite'));
  try {
    db.saveState(sampleState());
    assert.equal(db.listContracts({ search: '%' }).length, 0);
    assert.equal(db.listContracts({ search: "' OR 1=1 --" }).length, 0);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
