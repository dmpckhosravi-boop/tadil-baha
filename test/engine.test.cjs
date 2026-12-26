const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const E = require('../src/renderer/engine.js');

function loadCatalog() {
  const cat = { sources: [], series: {}, lists: {} };
  const f1 = fs.readFileSync(path.join(__dirname, 'fixtures/fasli-sample.csv'), 'utf8');
  const r1 = fs.readFileSync(path.join(__dirname, 'fixtures/reshte-sample.csv'), 'utf8');
  E.addCatalog(cat, E.parseIndexCsv(f1, 'group', 'fasli-sample.csv'), 'group', { name: 'fasli-sample.csv' });
  E.addCatalog(cat, E.parseIndexCsv(r1, 'field', 'reshte-sample.csv'), 'field', { name: 'reshte-sample.csv' });
  return cat;
}

function mkContract(over) {
  return Object.assign({
    id: 'c1', title: 'پیمان نمونه', employer: 'کارفرما', consultant: 'مشاور', contractor: 'پیمانکار',
    startDate: null, durationMonths: 0, allowedDays: 0, k: '0.95',
    baseYear: 1381, baseQuarter: 4, delayMode: 'average', allowSuspect: false,
    chapters: [{ id: 'ch1', list: 'ابنیه', code: '01', mode: 'normal', title: 'عملیات تخریب' }]
  }, over || {});
}

function mkStatus(from, to, cur, prev) {
  return { id: 's1', no: '1', kind: 'موقت', from: from, to: to, lines: { ch1: { current: cur || '1000000000', prev: prev || '0' } } };
}

test('تقویم شمسی: پانویس رسمی ۱۳۸۲/۶/۶ تا ۱۳۸۲/۸/۵ = ۶۱ روز (۲۶ + ۳۵)', () => {
  const a = E.dateToJdn(E.parseDate('1382/06/06'));
  const b = E.dateToJdn(E.parseDate('1382/08/05'));
  assert.equal(b - a + 1, 61);
  assert.equal(E.j2d(1382, 6, 31) - E.j2d(1382, 6, 6) + 1, 26);
  assert.equal(E.j2d(1382, 8, 5) - E.j2d(1382, 7, 1) + 1, 35);
  assert.equal(E.isLeap(1403), true);
  assert.equal(E.isLeap(1401), false);
  assert.equal(E.monthLen(1403, 12), 30);
  assert.equal(E.monthLen(1401, 12), 29);
  assert.equal(E.fmtDate(E.addDays(E.parseDate('1401/12/29'), 1)), '1402/01/01');
});

test('گرد کردن ضریب طبق بند ۳-۵: ۰٫۰۶۴۴۹ → ۰٫۰۶۴ و ۰٫۰۶۴۶ → ۰٫۰۶۵', () => {
  assert.equal(E.coefficientThousandths('0.95', 1067884n, 100n, 10000), 64n);
  assert.equal(E.coefficientThousandths('0.95', 1068000n, 100n, 10000), 65n);
  assert.equal(E.coefficientThousandths('0.95', 900000n, 100n, 10000), -95n);
  assert.equal(E.coefficientThousandths('1', 10000n, 1n, 10000), 0n);
});

test('پایه غیر ۱۰۰ (توزیع نیروی برق ۱۳۹۷Q۴ = ۱۰۰۰): ضریب از مبنای واقعی، نه ۱۰۰', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1397, baseQuarter: 4, chapters: [{ id: 'ch1', list: 'توزیع نیروی برق', code: '01', mode: 'normal', title: 'x' }] });
  const st = mkStatus('1398/01/01', '1398/03/31', '1000000', '0');
  const res = E.computeSheet(cat, c, st);
  assert.equal(res.ok, true, JSON.stringify(res.messages));
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].baseLabel, '1000.0');
  assert.equal(res.rows[0].indexLabel, '1124.0');
  assert.equal(res.rows[0].coeff, '0.118');
});

test('بازه ۱۳۸۲/۶/۶ تا ۱۳۸۲/۸/۵: دو تکه ۲۶ و ۳۵ روز با دو شاخص', () => {
  const cat = loadCatalog();
  const res = E.computeSheet(cat, mkContract(), mkStatus('1382/06/06', '1382/08/05', '1000000000', '0'));
  assert.equal(res.ok, true, JSON.stringify(res.messages));
  assert.equal(res.totalDays, 61);
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].days, 26);
  assert.equal(res.rows[1].days, 35);
  assert.equal(res.rows[0].indexLabel, '114.0');
  assert.equal(res.rows[1].indexLabel, '116.0');
  const workSum = res.rows.reduce((a, r) => a + BigInt(r.work), 0n);
  assert.equal(workSum, 1000000000n);
  assert.equal(res.rows[0].coeff, '0.133');
});

test('سه‌ماهه بدون شاخص سه‌ماهه: ۱۴۰۳Q۴ ابنیه ۰۱ سه ماه مستقل با سه شاخص (بدون میانگین)', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1400, baseQuarter: 4 });
  const res = E.computeSheet(cat, c, mkStatus('1403/10/01', '1403/12/30', '890000000', '0'));
  assert.equal(res.ok, true, JSON.stringify(res.messages));
  assert.equal(res.rows.length, 3);
  assert.deepEqual(res.rows.map(r => r.pkind), ['month', 'month', 'month']);
  assert.deepEqual(res.rows.map(r => r.indexLabel), ['9541.6', '9620.8', '9714.8']);
  assert.equal(res.rows.reduce((a, r) => a + r.days, 0), 90);
  assert.equal(res.rows.reduce((a, r) => a + BigInt(r.work), 0n), 890000000n);
});

test('۱۳۹۷Q۲ ابنیه ۰۱: سه ماه مستقل تیر/مرداد/شهریور', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1397, baseQuarter: 1 });
  const res = E.computeSheet(cat, c, mkStatus('1397/04/01', '1397/06/31', '1000000', '0'));
  assert.equal(res.ok, true, JSON.stringify(res.messages));
  assert.equal(res.rows.length, 3);
  assert.deepEqual(res.rows.map(r => r.indexLabel), ['1157.5', '1159.5', '1161.4']);
});

test('۱۳۹۹Q۲ ابنیه ۰۱: ماه‌های مستقل', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1399, baseQuarter: 1 });
  const res = E.computeSheet(cat, c, mkStatus('1399/04/01', '1399/06/31', '1000000', '0'));
  assert.equal(res.ok, true);
  assert.deepEqual(res.rows.map(r => r.indexLabel), ['2241.8', '2245.4', '2253.1']);
});

test('اولویت ردیف سه‌ماهه رسمی: تاسیسات برقی ۰۸-۱ ۱۳۹۹Q۲ با ۲۶۰۹٫۷ نه سه ماه', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1399, baseQuarter: 1, chapters: [{ id: 'ch1', list: 'تاسیسات برقی', code: '08-1', mode: 'normal', title: 'کابلشوها' }] });
  const res = E.computeSheet(cat, c, mkStatus('1399/04/01', '1399/06/31', '1000000', '0'));
  assert.equal(res.ok, true, JSON.stringify(res.messages));
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].pkind, 'quarter');
  assert.equal(res.rows[0].indexLabel, '2609.7');
  assert.equal(res.rows[0].days, 93);
});

test('شاخص رشته‌ای (تبصره ۲): ابنیه ۱۳۹۷Q۲ رشته‌ای = سه ماه مستقل', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1397, baseQuarter: 1, chapters: [{ id: 'ch1', list: 'ابنیه', code: '*', mode: 'field', title: 'رشته‌ای ابنیه' }] });
  const res = E.computeSheet(cat, c, mkStatus('1397/04/01', '1397/06/31', '1000000', '0'));
  assert.equal(res.ok, true, JSON.stringify(res.messages));
  assert.deepEqual(res.rows.map(r => r.indexLabel), ['918.5', '1054.8', '1088.3']);
});

test('مقدار صفر = ناموجود: راهداری ۰۹ سال ۱۳۸۸Q۳ مسدود', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1387, baseQuarter: 4, chapters: [{ id: 'ch1', list: 'راهداری', code: '09', mode: 'normal', title: 'x' }] });
  const res = E.computeSheet(cat, c, mkStatus('1388/07/01', '1388/08/31', '1000000', '0'));
  assert.equal(res.ok, false);
  assert.ok(res.messages.some(m => m.text.indexOf('شاخص ناقص') >= 0));
});

test('نبود شاخص مبنا: توقف (۱۴۰۲Q۱ در داده نیست)', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1402, baseQuarter: 1 });
  const res = E.computeSheet(cat, c, mkStatus('1403/10/01', '1403/12/30', '1000000', '0'));
  assert.equal(res.ok, false);
  assert.ok(res.messages.some(m => m.text.indexOf('شاخص مبنا') >= 0));
});

test('سری ساختگی فقط-اسفند مسدود است تا تأیید کارشناس', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1401, baseQuarter: 1, chapters: [{ id: 'ch1', list: 'پسماند', code: '01', mode: 'normal', title: 'x' }] });
  const res = E.computeSheet(cat, c, mkStatus('1401/12/01', '1401/12/29', '1000000', '0'));
  assert.equal(res.ok, false);
  assert.ok(res.messages.some(m => m.text.indexOf('مشکوک') >= 0));
});

test('تجهیز و برچیدن بدون فایل شاخص کلی مسدود؛ با شاخص کلی محاسبه می‌شود', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1400, baseQuarter: 4, chapters: [{ id: 'ch1', list: 'ابنیه', code: '*', mode: 'equip', title: 'تجهیز و برچیدن کارگاه' }] });
  const st = mkStatus('1401/10/01', '1401/12/29', '500000', '0');
  let res = E.computeSheet(cat, c, st);
  assert.equal(res.ok, false);
  assert.ok(res.messages.some(m => m.text.indexOf('شاخص کلی') >= 0));
  const totalCsv = 'سال,دوره زمانی,شاخص\n1400,4,100\n1401,4,120\n';
  E.addCatalog(cat, E.parseIndexCsv(totalCsv, 'total', 'kolli.csv'), 'total', { name: 'kolli.csv' });
  res = E.computeSheet(cat, c, st);
  assert.equal(res.ok, true, JSON.stringify(res.messages));
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].indexLabel, '120.0');
  assert.equal(res.rows[0].coeff, '0.190');
});

test('تأخیر غیرمجاز: کارکرد پس از پایان مدت پیمان با متوسط شاخص‌های مدت پیمان', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1400, baseQuarter: 4, startDate: '1400/01/01', durationMonths: 12, allowedDays: 0 });
  const res = E.computeSheet(cat, c, mkStatus('1400/10/01', '1401/03/31', '1000000', '0'));
  assert.equal(res.ok, true, JSON.stringify(res.messages));
  const unauth = res.rows.filter(r => r.phase === 'unauth');
  assert.ok(unauth.length > 0);
  assert.ok(unauth[0].indexLabel.indexOf('متوسط') >= 0);
  const normalRows = res.rows.filter(r => r.phase === 'initial');
  assert.equal(normalRows[0].indexLabel, '3550.5');
});

test('پیشنهاد k از تاریخ تحویل طبق بند ۸', () => {
  assert.equal(E.suggestK({ startDate: '1400/01/01', durationMonths: 12, allowedDays: 0, handoverDate: '1400/12/01' }), '1');
  assert.equal(E.suggestK({ startDate: '1400/01/01', durationMonths: 12, allowedDays: 0, handoverDate: '1401/01/15' }), '0.95');
  assert.equal(E.suggestK({ startDate: '1400/01/01', durationMonths: 12, allowedDays: 60, handoverDate: '1401/02/01' }), '0.975');
});

test('شاخص مبنای پیمان از تاریخ مناقصه: یک سه‌ماهه قبل', () => {
  assert.deepEqual(E.baseQuarterFromTenderDate('1403/11/20'), { y: 1403, q: 3 });
  assert.deepEqual(E.baseQuarterFromTenderDate('1403/02/10'), { y: 1402, q: 4 });
});

test('مبلغ صورت‌وضعیت قبلی خودکار: صورت‌وضعیت ۱ صفر، بقیه مبلغ فعلی صورت‌وضعیت پیشین', () => {
  const c = {
    chapters: [{ id: 'ch1' }],
    statuses: [
      { lines: { ch1: { current: '1000', prev: '999' } } },
      { lines: { ch1: { current: '2500', prev: '123' } } },
      { lines: { ch1: { current: '4000', prev: '' } } }
    ]
  };
  E.syncPreviousAmounts(c);
  assert.equal(c.statuses[0].lines.ch1.prev, '0');
  assert.equal(c.statuses[1].lines.ch1.prev, '1000');
  assert.equal(c.statuses[2].lines.ch1.prev, '2500');
  c.statuses[0].lines.ch1.current = '1500';
  E.syncPreviousAmounts(c);
  assert.equal(c.statuses[0].lines.ch1.prev, '0');
  assert.equal(c.statuses[1].lines.ch1.prev, '1500');
  assert.equal(c.statuses[2].lines.ch1.prev, '2500');
  c.statuses[1].lines.ch1.current = '3200';
  E.syncPreviousAmounts(c);
  assert.equal(c.statuses[1].lines.ch1.prev, '1500');
  assert.equal(c.statuses[2].lines.ch1.prev, '3200');
});

test('مابه‌التفاوت = مبلغ فعلی (کل کارکرد تاکنون) منهای مبلغ قبلی؛ نه جمع دو ستون', () => {
  const cat = loadCatalog();
  const c = mkContract({ baseYear: 1381, baseQuarter: 4 });
  const st2 = mkStatus('1382/06/06', '1382/08/05', '3000000000', '1000000000');
  const res = E.computeSheet(cat, c, st2);
  assert.equal(res.ok, true, JSON.stringify(res.messages));
  assert.equal(res.rows[0].diff, '2000000000');
  assert.equal(res.rows[0].prev, '1000000000');
  assert.equal(res.rows.reduce((a, r) => a + BigInt(r.work), 0n), 2000000000n);
});

// ENDTESTS
