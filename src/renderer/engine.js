(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TadilEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var LF = String.fromCharCode(10), CR = String.fromCharCode(13), BOM = String.fromCharCode(0xFEFF);
  var MONTH_NAMES = { 1: 'فروردین', 2: 'اردیبهشت', 3: 'خرداد', 4: 'تیر', 5: 'مرداد', 6: 'شهریور', 10: 'دی', 11: 'بهمن', 12: 'اسفند' };
  var NAME_MONTH = { 'فروردین': 1, 'اردیبهشت': 2, 'خرداد': 3, 'تیر': 4, 'مرداد': 5, 'شهریور': 6, 'دی': 10, 'بهمن': 11, 'اسفند': 12 };

  function enDigits(s) {
    s = String(s == null ? '' : s);
    var out = '', i, c, code;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c >= 1776 && c <= 1785) out += String.fromCharCode(c - 1728);
      else if (c >= 1632 && c <= 1641) out += String.fromCharCode(c - 1584);
      else out += s.charAt(i);
    }
    return out;
  }

  function norm(s) {
    s = String(s == null ? '' : s);
    if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
    s = s.split('ك').join('ک').split('ي').join('ی');
    s = s.replace(/ +/g, ' ').trim();
    return s;
  }

  function parseCsv(text) {
    text = String(text);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var rows = [], row = [], field = '', inQ = false, i, ch, n = text.length;
    for (i = 0; i < n; i++) {
      ch = text.charAt(i);
      if (inQ) {
        if (ch === '"') {
          if (text.charAt(i + 1) === '"') { field += '"'; i++; } else inQ = false;
        } else field += ch;
      } else {
        if (ch === '"') inQ = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === LF) { row.push(field); rows.push(row); row = []; field = ''; }
        else if (ch === CR) { }
        else field += ch;
      }
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function parseTenths(str) {
    str = enDigits(String(str == null ? '' : str)).split(',').join('').split(' ').join('').trim();
    if (!str) return null;
    var neg = false;
    if (str.charAt(0) === '-') { neg = true; str = str.slice(1); }
    var dot = str.indexOf('.');
    var ip = dot >= 0 ? str.slice(0, dot) : str;
    var fp = dot >= 0 ? str.slice(dot + 1) : '';
    if (!ip.length && !fp.length) return null;
    var all = ip + fp;
    for (var i = 0; i < all.length; i++) { if (all.charCodeAt(i) < 48 || all.charCodeAt(i) > 57) return null; }
    var v = ip.length ? parseInt(ip, 10) * 10 : 0;
    if (fp.length) {
      v += parseInt(fp.charAt(0), 10);
      if (fp.length > 1 && parseInt(fp.charAt(1), 10) >= 5) v += 1;
    }
    return neg ? -v : v;
  }

  function parsePeriod(str) {
    str = norm(enDigits(str));
    if (str === '1' || str === '2' || str === '3' || str === '4') return str;
    if (NAME_MONTH[str]) return str;
    return null;
  }

  function headerIndex(headers, needles) {
    for (var n = 0; n < needles.length; n++) {
      for (var i = 0; i < headers.length; i++) {
        if (headers[i].indexOf(needles[n]) >= 0) return i;
      }
    }
    return -1;
  }

  function parseIndexCsv(text, kind, sourceName) {
    var rows = parseCsv(text);
    if (!rows.length) return { observations: [], errors: ['فایل خالی است.'] };
    var headers = rows[0].map(norm);
    var iYear = headerIndex(headers, ['سال']);
    var iList = headerIndex(headers, ['فهرست']);
    var iCode = headerIndex(headers, ['کد']);
    var iTitle = headerIndex(headers, ['عنوان فصل']);
    var iPeriod = headerIndex(headers, ['دوره']);
    var iVal = headerIndex(headers, ['شاخص']);
    var errors = [];
    if (iYear < 0 || iPeriod < 0 || iVal < 0) return { observations: [], errors: ['ستون‌های سال/دوره/شاخص پیدا نشد.'] };
    if (kind !== 'total' && (iList < 0)) return { observations: [], errors: ['ستون فهرست بها پیدا نشد.'] };
    if (kind === 'group' && iCode < 0) return { observations: [], errors: ['ستون کد فصل پیدا نشد.'] };
    var obs = [], i, r, year, period, value, list, code, title;
    for (i = 1; i < rows.length; i++) {
      r = rows[i];
      if (!r || r.length <= iVal) continue;
      year = parseInt(enDigits(norm(r[iYear])), 10);
      if (!year) continue;
      period = parsePeriod(r[iPeriod]);
      if (!period) continue;
      value = parseTenths(r[iVal]);
      if (kind === 'total') { list = '*'; code = '*'; title = 'شاخص کلی'; }
      else {
        list = norm(r[iList]);
        code = kind === 'group' ? norm(enDigits(r[iCode])) : '*';
        title = iTitle >= 0 ? norm(r[iTitle]) : list;
      }
      if (!list) continue;
      if (value === null) continue;
      obs.push({ kind: kind, list: list, code: code, title: title, year: year, period: period, value: value });
    }
    return { observations: obs, errors: errors };
  }

  function seriesKey(kind, list, code) { return kind + '|' + list + '|' + code; }

  function addCatalog(catalog, parsed, kind, meta) {
    meta = meta || {};
    catalog.sources = catalog.sources || [];
    catalog.sources.push({ kind: kind, name: meta.name || '', date: meta.date || '', rows: parsed.observations.length });
    catalog.series = catalog.series || {};
    catalog.lists = catalog.lists || {};
    var i, o, k, s;
    for (i = 0; i < parsed.observations.length; i++) {
      o = parsed.observations[i];
      k = seriesKey(o.kind, o.list, o.code);
      s = catalog.series[k];
      if (!s) {
        s = { key: k, kind: o.kind, list: o.list, code: o.code, title: o.title, titles: {}, obs: {}, flags: {} };
        catalog.series[k] = s;
      }
      if (!s.obs[o.year]) s.obs[o.year] = {};
      s.obs[o.year][o.period] = o.value;
      s.titles[o.year] = o.title;
      s.title = o.title;
      if (o.kind !== 'total') {
        if (!catalog.lists[o.list]) catalog.lists[o.list] = { name: o.list, codes: {} };
        if (o.code !== '*') catalog.lists[o.list].codes[o.code] = o.title;
      }
    }
    detectFlags(catalog);
    return catalog;
  }

  function sortedPeriods(obj) {
    var order = { '1': 1, 'فروردین': 1.1, 'اردیبهشت': 1.2, 'خرداد': 1.3, '2': 2, 'تیر': 2.1, 'مرداد': 2.2, 'شهریور': 2.3, '3': 3, '4': 4, 'دی': 4.1, 'بهمن': 4.2, 'اسفند': 4.3 };
    return Object.keys(obj).sort(function (a, b) { return order[a] - order[b]; });
  }

  function detectFlags(catalog) {
    var keys = Object.keys(catalog.series), i, s, years, y, ps, j, vals, onlyEsf, suspect;
    for (i = 0; i < keys.length; i++) {
      s = catalog.series[keys[i]];
      s.flags = { zero: false, suspect: false, jump: false };
      years = Object.keys(s.obs);
      for (j = 0; j < years.length; j++) {
        y = years[j];
        ps = Object.keys(s.obs[y]);
        for (var p = 0; p < ps.length; p++) { if (s.obs[y][ps[p]] <= 0) s.flags.zero = true; }
        if ((y === '1401' || y === '1403') && ps.length === 1 && ps[0] === 'اسفند') {
          vals = s.obs[y]['اسفند'];
          if (vals % 10000 === 0 && vals >= 30000) s.flags.suspect = true;
        }
      }
      if (s.code && s.code.length > 2 && s.code.slice(-2) === '-2' && s.obs['1404']) {
        var v1404 = s.obs['1404'];
        var k1404 = Object.keys(v1404);
        if (k1404.length === 2 && v1404[k1404[0]] === 110105 && v1404[k1404[1]] === 110105) s.flags.suspect = true;
      }
      var prev = null;
      for (j = 0; j < years.length; j++) {
        y = years[j];
        var ords = sortedPeriods(s.obs[y]);
        for (var q = 0; q < ords.length; q++) {
          var cur = s.obs[y][ords[q]];
          if (prev !== null && prev > 0 && cur > 0 && cur > prev * 2) s.flags.jump = true;
          prev = cur;
        }
      }
      s.flagText = [];
      if (s.flags.zero) s.flagText.push('صفر');
      if (s.flags.suspect) s.flagText.push('مشکوک/ساختگی');
      if (s.flags.jump) s.flagText.push('جهش >۲ برابر');
    }
  }

  function getObs(series, year, periodKey) {
    if (!series || !series.obs) return null;
    var y = series.obs[String(year)];
    if (!y) return null;
    var v = y[String(periodKey)];
    return (v === undefined || v === null) ? null : v;
  }

  function div(a, b) { return Math.trunc(a / b); }
  function mod(a, b) { return a - Math.trunc(a / b) * b; }

  function jalCal(jy, withoutLeap) {
    var breaks = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];
    var bl = breaks.length, gy = jy + 621, leapJ = -14, jp = breaks[0], jm, jump = 0, leap = 0, leapG, march, n, i;
    if (jy < jp || jy >= breaks[bl - 1]) throw new Error('Invalid Jalaali year ' + jy);
    for (i = 1; i < bl; i += 1) {
      jm = breaks[i];
      jump = jm - jp;
      if (jy < jm) break;
      leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
      jp = jm;
    }
    n = jy - jp;
    leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
    if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
    leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
    march = 20 + leapJ - leapG;
    if (!withoutLeap) {
      if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
      leap = mod(mod(n + 1, 33) - 1, 4);
      if (leap === -1) leap = 4;
    }
    return { leap: leap, gy: gy, march: march };
  }

  function g2d(gy, gm, gd) {
    var d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
    d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
    return d;
  }

  function d2g(jdn) {
    var j, i, gd, gm, gy;
    j = 4 * jdn + 139361631;
    j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
    i = div(mod(j, 1461), 4) * 5 + 308;
    gd = div(mod(i, 153), 5) + 1;
    gm = mod(div(i, 153), 12) + 1;
    gy = div(j, 1461) - 100100 + div(8 - gm, 6);
    return { gy: gy, gm: gm, gd: gd };
  }

  function j2d(jy, jm, jd) {
    var r = jalCal(jy, true);
    return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
  }

  function d2j(jdn) {
    var gy = d2g(jdn).gy, jy = gy - 621, r = jalCal(jy, false), jdn1f = j2d(jy, 1, 1), jd, jm, k;
    k = jdn - jdn1f;
    if (k >= 0) {
      if (k <= 185) { jm = 1 + div(k, 31); jd = mod(k, 31) + 1; return { y: jy, m: jm, d: jd }; }
      k -= 186;
    } else { jy -= 1; k += 179; if (r.leap === 1) k += 1; }
    jm = 7 + div(k, 30);
    jd = mod(k, 30) + 1;
    return { y: jy, m: jm, d: jd };
  }

  function isLeap(jy) { return jalCal(jy, false).leap === 0; }
  function monthLen(jy, jm) { if (jm <= 6) return 31; if (jm <= 11) return 30; return isLeap(jy) ? 30 : 29; }
  function dateToJdn(d) { return j2d(d.y, d.m, d.d); }
  function jdnToDate(j) { return d2j(j); }

  function parseDateObj(v) {
    if (!v) return null;
    if (typeof v === 'object' && v.y && v.m && v.d) return { y: +v.y, m: +v.m, d: +v.d };
    var s = enDigits(String(v)).replace(/[\/\-\.]/g, '/').trim();
    var parts = s.split('/');
    if (parts.length < 3) return null;
    var y = parseInt(parts[0], 10), m = parseInt(parts[1], 10), d = parseInt(parts[2], 10);
    if (!y || !m || !d) return null;
    return { y: y, m: m, d: d };
  }

  function fmtDate(d) {
    if (!d) return '';
    var m = d.m < 10 ? '0' + d.m : '' + d.m;
    var dd = d.d < 10 ? '0' + d.d : '' + d.d;
    return d.y + '/' + m + '/' + dd;
  }

  function addMonths(d, months) {
    var total = d.y * 12 + (d.m - 1) + months;
    var ny = Math.floor(total / 12);
    var nm = total - ny * 12 + 1;
    var nd = Math.min(d.d, monthLen(ny, nm));
    return { y: ny, m: nm, d: nd };
  }

  function addDays(d, days) { return jdnToDate(dateToJdn(d) + days); }

  function quarterOfMonth(m) { return m <= 3 ? 1 : (m <= 6 ? 2 : (m <= 9 ? 3 : 4)); }
  function quarterOfDate(d) { return quarterOfMonth(d.m); }
  function quarterStart(y, q) { return { y: y, m: (q - 1) * 3 + 1, d: 1 }; }
  function quarterEnd(y, q) { var m = q * 3; return { y: y, m: m, d: monthLen(y, m) }; }
  function prevQuarter(y, q) { if (q === 1) return { y: y - 1, q: 4 }; return { y: y, q: q - 1 }; }

  function isSplitPeriod(y, q) {
    return (y === 1397 && q === 2) || (y === 1399 && q === 2) || (y === 1403 && q === 4) || (y === 1405 && q === 1);
  }

  function monthList(q, y) {
    if (y === 1405 && q === 1) return [[1, 'فروردین'], [2, 'اردیبهشت'], [3, 'خرداد']];
    if (q === 2) return [[4, 'تیر'], [5, 'مرداد'], [6, 'شهریور']];
    if (q === 4) return [[10, 'دی'], [11, 'بهمن'], [12, 'اسفند']];
    return null;
  }

  function roundHalfUpDiv(n, d) {
    if (d < 0n) { n = -n; d = -d; }
    if (n >= 0n) return (2n * n + d) / (2n * d);
    return -((2n * (-n) + d) / (2n * d));
  }

  function parseMoney(v) {
    if (typeof v === 'bigint') return v;
    if (v === null || v === undefined || v === '') return 0n;
    var s = enDigits(String(v)).split(',').join('').split(' ').join('').trim();
    if (!s) return 0n;
    var neg = false;
    if (s.charAt(0) === '-') { neg = true; s = s.slice(1); }
    var dot = s.indexOf('.');
    var ip = dot >= 0 ? s.slice(0, dot) : s;
    var fp = dot >= 0 ? s.slice(dot + 1) : '';
    if (ip === '') ip = '0';
    var out = 0n;
    try { out = BigInt(ip); } catch (e) { out = 0n; }
    if (fp.length && parseInt(fp.charAt(0), 10) >= 5) out += 1n;
    return neg ? -out : out;
  }

  function fmtRial(v) {
    var s = String(v);
    var neg = s.charAt(0) === '-';
    if (neg) s = s.slice(1);
    var out = '';
    while (s.length > 3) { out = ',' + s.slice(-3) + out; s = s.slice(0, -3); }
    out = s + out;
    return neg ? '-' + out : out;
  }

  function kFrac(k) {
    var s = String(k);
    if (s === '0.95') return { n: 19n, d: 20n };
    if (s === '0.975') return { n: 39n, d: 40n };
    return { n: 1n, d: 1n };
  }

  function coefficientThousandthsRational(k, idxN, idxD, baseN, baseD) {
    var kf = kFrac(k);
    var N = kf.n * (idxN * baseD - idxD * baseN);
    var D = kf.d * idxD * baseN;
    if (D < 0n) { N = -N; D = -D; }
    var neg = N < 0n;
    var a = neg ? -N : N;
    var t = (a * 10000n) / D;
    var d4 = t % 10n;
    var c3 = t / 10n + (d4 >= 5n ? 1n : 0n);
    return neg ? -c3 : c3;
  }

  function coefficientThousandths(k, idxN, idxD, baseTenths) {
    return coefficientThousandthsRational(k, idxN, idxD, BigInt(baseTenths), 1n);
  }

  function rawCoeffStringRational(k, idxN, idxD, baseN, baseD) {
    var kf = kFrac(k);
    var N = kf.n * (idxN * baseD - idxD * baseN);
    var D = kf.d * idxD * baseN;
    var neg = N < 0n;
    if (neg) N = -N;
    var scaled = (N * 1000000n + D / 2n) / D;
    var s = scaled.toString();
    while (s.length < 7) s = '0' + s;
    var out = s.slice(0, s.length - 6) + '.' + s.slice(s.length - 6);
    return (neg ? '-' : '') + out;
  }

  function rawCoeffString(k, idxN, idxD, baseTenths) {
    return rawCoeffStringRational(k, idxN, idxD, BigInt(baseTenths), 1n);
  }

  function segmentSeries(series, from, to) {
    var segs = [], fromJ = dateToJdn(from), toJ = dateToJdn(to);
    var y = from.y, q = quarterOfMonth(from.m);
    var guard = 0;
    while (guard < 400) {
      guard++;
      var qs = quarterStart(y, q), qe = quarterEnd(y, q);
      var qsj = dateToJdn(qs), qej = dateToJdn(qe);
      if (qsj > toJ) break;
      var aJ = Math.max(fromJ, qsj), bJ = Math.min(toJ, qej);
      if (aJ <= bJ) {
        var off = getObs(series, y, String(q));
        var forceMonths = isSplitPeriod(y, q);
        if (off !== null && !forceMonths) {
          segs.push({ y: y, q: q, pkind: 'quarter', month: 0, pkey: String(q), aJ: aJ, bJ: bJ, days: bJ - aJ + 1, index: off });
        } else {
          var ms = monthList(q, y);
          if (!ms) {
            segs.push({ y: y, q: q, pkind: off !== null ? 'quarter' : 'missing', month: 0, pkey: String(q), aJ: aJ, bJ: bJ, days: bJ - aJ + 1, index: off });
          } else {
            for (var mi = 0; mi < ms.length; mi++) {
              var m = ms[mi][0], nm = ms[mi][1];
              var msj = j2d(y, m, 1), mej = j2d(y, m, monthLen(y, m));
              var a2 = Math.max(aJ, msj), b2 = Math.min(bJ, mej);
              if (a2 <= b2) {
                var mv = getObs(series, y, nm);
                segs.push({ y: y, q: q, pkind: 'month', month: m, pkey: nm, aJ: a2, bJ: b2, days: b2 - a2 + 1, index: mv });
              }
            }
          }
        }
      }
      if (q === 4) { y += 1; q = 1; } else q += 1;
    }
    return segs;
  }

  function delayAverageIndex(series, aJ, bJ) {
    var sum = 0n, cnt = 0n;
    var start = jdnToDate(aJ), end = jdnToDate(bJ);
    var y = start.y, q = quarterOfMonth(start.m), guard = 0;
    while (guard < 500) {
      guard++;
      var qsj = dateToJdn(quarterStart(y, q)), qej = dateToJdn(quarterEnd(y, q));
      if (qsj > bJ) break;
      var x1 = Math.max(aJ, qsj), x2 = Math.min(bJ, qej);
      if (x1 <= x2) {
        var off = getObs(series, y, String(q));
        var forceMonths = isSplitPeriod(y, q);
        if (off !== null && !forceMonths) { sum += BigInt(off); cnt += 1n; }
        else {
          var ms = monthList(q, y);
          if (ms) {
            for (var i = 0; i < ms.length; i++) {
              var m = ms[i][0], nm = ms[i][1];
              var msj = j2d(y, m, 1), mej = j2d(y, m, monthLen(y, m));
              if (Math.max(x1, msj) <= Math.min(x2, mej)) {
                var mv = getObs(series, y, nm);
                if (mv !== null) { sum += BigInt(mv); cnt += 1n; }
              }
            }
          } else if (off !== null) { sum += BigInt(off); cnt += 1n; }
        }
      }
      if (q === 4) { y += 1; q = 1; } else q += 1;
    }
    if (cnt === 0n) return null;
    return { n: sum, d: cnt };
  }

  function indexAtDate(series, jdn) {
    var d = jdnToDate(jdn), q = quarterOfMonth(d.m);
    var off = getObs(series, d.y, String(q));
    if (off !== null && !isSplitPeriod(d.y, q)) return { n: BigInt(off), d: 1n };
    var nm = MONTH_NAMES[d.m];
    if (nm) { var mv = getObs(series, d.y, nm); if (mv !== null) return { n: BigInt(mv), d: 1n }; }
    if (off !== null) return { n: BigInt(off), d: 1n };
    return null;
  }

  function targetFor(ch) {
    if (ch.mode === 'equip') return { kind: 'total', list: '*', code: '*', summaryList: ch.list, seriesLabel: 'شاخص کلی' };
    if (ch.mode === 'field') return { kind: 'field', list: ch.list, code: '*', summaryList: ch.list, seriesLabel: ch.list + ' (شاخص رشته‌ای)' };
    if (ch.mode === 'material') {
      if (!ch.materialTarget) return null;
      return { kind: 'group', list: ch.list, code: ch.materialTarget, summaryList: ch.list, seriesLabel: ch.list + ' / فصل ' + ch.materialTarget };
    }
    return { kind: 'group', list: ch.list, code: ch.code, summaryList: ch.list, seriesLabel: ch.list + ' / ' + ch.code };
  }

  function syncPreviousAmounts(contract) {
    if (!contract) return contract;
    var statuses = contract.statuses || [];
    var chapters = contract.chapters || [];
    for (var i = 0; i < statuses.length; i++) {
      var st = statuses[i];
      st.lines = st.lines || {};
      for (var j = 0; j < chapters.length; j++) {
        var id = chapters[j].id;
        if (!st.lines[id]) st.lines[id] = { current: '', prev: '' };
        if (i === 0) {
          st.lines[id].prev = '0';
        } else {
          var prevLines = statuses[i - 1].lines || {};
          var prevCurrent = prevLines[id] ? (prevLines[id].current || '') : '';
          st.lines[id].prev = prevCurrent === '' ? '0' : String(prevCurrent);
        }
      }
    }
    return contract;
  }

  function basePeriodFromTenderDate(dateStr) {
    var d = parseDateObj(dateStr);
    if (!d) return null;
    var j = dateToJdn(d);
    function inRange(y1, m1, d1, y2, m2, d2) {
      return j >= dateToJdn({ y: y1, m: m1, d: d1 }) && j <= dateToJdn({ y: y2, m: m2, d: d2 });
    }
    if (inRange(1397, 7, 1, 1397, 7, 7)) {
      return { kind: 'average', year: 1397, quarter: 2, months: ['تیر', 'مرداد', 'شهریور'], label: 'میانگین تیر، مرداد و شهریور ۱۳۹۷' };
    }
    if (inRange(1397, 7, 8, 1397, 9, 30)) {
      return { kind: 'month', year: 1397, quarter: 2, month: 'شهریور', label: 'شهریور ۱۳۹۷' };
    }
    if (inRange(1399, 7, 1, 1399, 9, 30)) {
      return { kind: 'average', year: 1399, quarter: 2, months: ['تیر', 'مرداد', 'شهریور'], label: 'میانگین تیر، مرداد و شهریور ۱۳۹۹' };
    }
    if (inRange(1404, 1, 1, 1404, 3, 31)) {
      return { kind: 'month', year: 1403, quarter: 4, month: 'اسفند', label: 'اسفند ۱۴۰۳' };
    }
    if (inRange(1405, 4, 1, 1405, 6, 31)) {
      return { kind: 'month', year: 1405, quarter: 1, month: 'خرداد', label: 'خرداد ۱۴۰۵' };
    }
    var pq = prevQuarter(d.y, quarterOfMonth(d.m));
    return { kind: 'quarter', year: pq.y, quarter: pq.q, label: 'سه‌ماهه ' + pq.q + ' سال ' + pq.y };
  }

  function resolveBasePeriod(contract) {
    if (!contract) return null;
    if (contract.baseSource !== 'manual' && contract.tenderDate) {
      var auto = basePeriodFromTenderDate(contract.tenderDate);
      if (auto) return auto;
    }
    var year = parseInt(contract.baseYear, 10), q = parseInt(contract.baseQuarter, 10);
    if (!year || !q) return null;
    if (contract.baseKind === 'month' && contract.baseMonth) {
      return { kind: 'month', year: year, quarter: q, month: contract.baseMonth, label: contract.baseMonth + ' ' + year };
    }
    if (contract.baseKind === 'average' && contract.baseAverageMonths && contract.baseAverageMonths.length) {
      return { kind: 'average', year: year, quarter: q, months: contract.baseAverageMonths.slice(), label: 'میانگین ' + contract.baseAverageMonths.join('، ') + ' ' + year };
    }
    return { kind: 'quarter', year: year, quarter: q, label: 'سه‌ماهه ' + q + ' سال ' + year };
  }

  function fmtIndexRational(n, d) {
    var val = Number(n) / Number(d) / 10;
    var s = val.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
    if (s.indexOf('.') < 0) s += '.0';
    return s;
  }

  function resolveBaseIndex(series, basePeriod) {
    if (!series || !basePeriod) return null;
    if (basePeriod.kind === 'average') {
      var sum = 0n, count = 0n;
      var months = basePeriod.months || [];
      for (var i = 0; i < months.length; i++) {
        var mv = getObs(series, basePeriod.year, months[i]);
        if (mv === null || mv <= 0) return null;
        sum += BigInt(mv);
        count += 1n;
      }
      if (count === 0n) return null;
      return { n: sum, d: count, label: fmtIndexRational(sum, count) };
    }
    var key = basePeriod.kind === 'month' ? basePeriod.month : String(basePeriod.quarter);
    var v = getObs(series, basePeriod.year, key);
    if (v === null || v <= 0) return null;
    return { n: BigInt(v), d: 1n, label: fmtIndexRational(BigInt(v), 1n) };
  }

  function suggestStatusFromDate(contract, index) {
    if (!contract) return '';
    if (index === 0) return contract.startDate || '';
    var statuses = contract.statuses || [];
    var prev = statuses[index - 1];
    if (!prev) return '';
    var to = parseDateObj(prev.to);
    if (!to) return '';
    return fmtDate(addDays(to, 1));
  }

  function computeSheet(catalog, contract, status) {
    var messages = [], rows = [], summaryMap = {}, total = 0n;
    function err(t) { messages.push({ level: 'error', text: t }); }
    function warn(t) { messages.push({ level: 'warn', text: t }); }
    var from = parseDateObj(status.from), to = parseDateObj(status.to);
    if (!from || !to) {
      err('تاریخ بازه صورت‌وضعیت نامعتبر است.');
      return { ok: false, messages: messages, rows: rows, summary: [], total: '0', totalDays: 0 };
    }
    var fromJ = dateToJdn(from), toJ = dateToJdn(to);
    if (toJ < fromJ) {
      err('تاریخ پایان بازه صورت‌وضعیت قبل از تاریخ شروع است.');
      return { ok: false, messages: messages, rows: rows, summary: [], total: '0', totalDays: 0 };
    }
    var totalDays = toJ - fromJ + 1;
    var startD = parseDateObj(contract.startDate);
    var initialEndJ = null, extendedEndJ = null;
    if (startD && Number(contract.durationMonths) > 0) {
      var endD = addMonths(startD, Number(contract.durationMonths));
      initialEndJ = dateToJdn(endD) - 1;
      extendedEndJ = initialEndJ + (Number(contract.allowedDays) || 0);
    } else {
      warn('تاریخ شروع یا مدت پیمان ثبت نشده؛ تفکیک تأخیر مجاز/غیرمجاز انجام نشد.');
    }
    var basePeriod = resolveBasePeriod(contract);
    if (!basePeriod) {
      err('دوره مبنای پیمان مشخص نشده است.');
      return { ok: false, messages: messages, rows: rows, summary: [], total: '0', totalDays: totalDays };
    }
    var chapters = contract.chapters || [];
    var ci, ch, line, tgt, skey, series, b, segs, i;
    for (ci = 0; ci < chapters.length; ci++) {
      ch = chapters[ci];
      line = (status.lines || {})[ch.id];
      if (!line) continue;
      var cur = parseMoney(line.current), prev = parseMoney(line.prev);
      if (cur === 0n && prev === 0n) continue;
      tgt = targetFor(ch);
      if (!tgt) { err('فصل ' + ch.code + ' (' + (ch.title || '') + '): برای ردیف مصالح پای‌کار، فصل شاخص مصالح تعیین نشده است.'); continue; }
      skey = seriesKey(tgt.kind, tgt.list, tgt.code);
      series = catalog.series[skey];
      if (!series) {
        err('سری شاخص برای ' + tgt.seriesLabel + ' در کاتالوگ نیست' + (tgt.kind === 'total' ? ' (فایل شاخص کلی بارگذاری نشده است)' : '') + '.');
        continue;
      }
      if (series.flags && series.flags.suspect && !contract.allowSuspect) {
        err('سری ' + tgt.seriesLabel + ' مشکوک/ساختگی علامت خورده و تا تأیید کارشناس مسدود است (گزینه اجازه استفاده از سری‌های مشکوک را فعال کنید).');
        continue;
      }
      b = resolveBaseIndex(series, basePeriod);
      if (!b) {
        err('شاخص مبنا برای ' + tgt.seriesLabel + ' در ' + basePeriod.label + ' موجود نیست؛ محاسبه متوقف شد.');
        continue;
      }
      segs = segmentSeries(series, from, to);
      var segErr = false;
      for (i = 0; i < segs.length; i++) { if (segs[i].index === null || segs[i].index <= 0) segErr = true; }
      if (segErr) {
        var miss = segs.filter(function (s) { return s.index === null || s.index <= 0; }).map(function (s) { return s.y + ' ' + (s.pkind === 'month' ? s.pkey : 'سه‌ماهه ' + s.q); });
        err('شاخص ناقص برای ' + tgt.seriesLabel + ' در دوره‌های: ' + miss.join('، ') + '؛ این فصل مسدود شد.');
        continue;
      }
      var delayAvg = null, onAcc = null;
      if (startD && initialEndJ !== null && toJ > extendedEndJ) {
        if (contract.delayMode === 'onaccount') {
          onAcc = indexAtDate(series, extendedEndJ);
          if (!onAcc) { err('شاخص علی‌الحساب برای پایان مدت پیمان (' + fmtDate(jdnToDate(extendedEndJ)) + ') موجود نیست.'); continue; }
        } else {
          delayAvg = delayAverageIndex(series, dateToJdn(startD), extendedEndJ);
          if (!delayAvg) { err('محاسبه متوسط شاخص دوره‌های مدت پیمان ممکن نشد.'); continue; }
        }
      }
      var diff = cur - prev;
      var cum = 0, prevAlloc = 0n;
      for (i = 0; i < segs.length; i++) {
        var s = segs[i];
        var sub = [];
        if (initialEndJ === null) {
          sub.push({ aJ: s.aJ, bJ: s.bJ, phase: 'normal', idxN: BigInt(s.index), idxD: 1n, idxLabel: (s.index / 10).toFixed(1) });
        } else {
          var a = s.aJ, b2 = Math.min(s.bJ, initialEndJ);
          if (a <= b2) sub.push({ aJ: a, bJ: b2, phase: 'initial', idxN: BigInt(s.index), idxD: 1n, idxLabel: (s.index / 10).toFixed(1) });
          var a3 = Math.max(s.aJ, initialEndJ + 1), b3 = Math.min(s.bJ, extendedEndJ);
          if (a3 <= b3) sub.push({ aJ: a3, bJ: b3, phase: 'allowed', idxN: BigInt(s.index), idxD: 1n, idxLabel: (s.index / 10).toFixed(1) });
          var a4 = Math.max(s.aJ, extendedEndJ + 1);
          if (a4 <= s.bJ) {
            if (contract.delayMode === 'onaccount' && onAcc) sub.push({ aJ: a4, bJ: s.bJ, phase: 'unauth', idxN: onAcc.n, idxD: onAcc.d, idxLabel: 'علی‌الحساب: ' + (Number(onAcc.n) / Number(onAcc.d) / 10).toFixed(1) });
            else if (delayAvg) sub.push({ aJ: a4, bJ: s.bJ, phase: 'unauth', idxN: delayAvg.n, idxD: delayAvg.d, idxLabel: 'متوسط مدت پیمان: ' + (Number(delayAvg.n) / Number(delayAvg.d) / 10).toFixed(1) });
          }
        }
        for (var si = 0; si < sub.length; si++) {
          var x = sub[si];
          var days = x.bJ - x.aJ + 1;
          cum += days;
          var allocCum = roundHalfUpDiv(diff * BigInt(cum), BigInt(totalDays));
          var work = allocCum - prevAlloc;
          prevAlloc = allocCum;
          var c3 = coefficientThousandthsRational(contract.k, x.idxN, x.idxD, b.n, b.d);
          var adj = roundHalfUpDiv(c3 * work, 1000n);
          var ratio = days / totalDays;
          var coeffStr = (Number(c3) / 1000).toFixed(3);
          var row = {
            chapterId: ch.id, list: ch.list, code: ch.code, title: ch.title || '', mode: ch.mode || 'normal',
            summaryList: tgt.summaryList, year: s.y, q: s.q, pkind: s.pkind, month: s.month, pkey: s.pkey,
            phase: x.phase, fromJ: x.aJ, toJ: x.bJ, days: days, totalDays: totalDays, ratio: ratio,
            indexLabel: x.idxLabel, baseLabel: b.label, indexValue: Number(x.idxN) / Number(x.idxD) / 10, baseValue: Number(b.n) / Number(b.d) / 10, k: String(contract.k),
            coeffRaw: rawCoeffStringRational(contract.k, x.idxN, x.idxD, b.n, b.d), coeff: coeffStr, c3: Number(c3),
            cur: cur.toString(), prev: prev.toString(), diff: diff.toString(), work: work.toString(), adj: adj.toString(),
            seriesKey: skey
          };
          rows.push(row);
          total += adj;
          summaryMap[tgt.summaryList] = (summaryMap[tgt.summaryList] || 0n) + adj;
        }
      }
    }
    var summary = Object.keys(summaryMap).map(function (k) { return { list: k, amount: summaryMap[k].toString() }; });
    return { ok: errorsFrom(messages), messages: messages, rows: rows, summary: summary, total: total.toString(), totalDays: totalDays, from: from, to: to, baseLabel: basePeriod.label };
  }

  function errorsFrom(messages) {
    for (var i = 0; i < messages.length; i++) { if (messages[i].level === 'error') return false; }
    return true;
  }

  function periodLabel(row) {
    if (row.pkind === 'month') return row.year + ' - ' + MONTH_NAMES[row.month] + ' (سه‌ماهه ' + row.q + ') - ماه مستقل';
    return row.year + ' - سه‌ماهه ' + row.q;
  }

  function phaseLabel(p) {
    if (p === 'initial') return 'مدت اولیه';
    if (p === 'allowed') return 'تأخیر مجاز';
    if (p === 'unauth') return 'تأخیر غیرمجاز';
    return 'عادی';
  }

  function suggestK(contract) {
    var s = parseDateObj(contract.startDate), h = parseDateObj(contract.handoverDate);
    if (!s || !h || !(Number(contract.durationMonths) > 0)) return null;
    var endInitial = dateToJdn(addMonths(s, Number(contract.durationMonths))) - 1;
    var endExtended = endInitial + (Number(contract.allowedDays) || 0);
    var hj = dateToJdn(h);
    if (hj <= endInitial) return '1';
    if (hj <= endExtended) return '0.975';
    return '0.95';
  }

  function baseQuarterFromTenderDate(dateStr) {
    var p = basePeriodFromTenderDate(dateStr);
    if (!p) return null;
    return { y: p.year, q: p.quarter };
  }

  return {
    enDigits: enDigits, norm: norm, parseCsv: parseCsv, parseTenths: parseTenths, parseIndexCsv: parseIndexCsv,
    seriesKey: seriesKey, addCatalog: addCatalog, detectFlags: detectFlags, getObs: getObs,
    j2d: j2d, d2j: d2j, dateToJdn: dateToJdn, jdnToDate: jdnToDate, isLeap: isLeap, monthLen: monthLen,
    parseDate: parseDateObj, fmtDate: fmtDate, addMonths: addMonths, addDays: addDays,
    quarterOfMonth: quarterOfMonth, quarterOfDate: quarterOfDate, quarterStart: quarterStart, quarterEnd: quarterEnd, prevQuarter: prevQuarter,
    roundHalfUpDiv: roundHalfUpDiv, parseMoney: parseMoney, fmtRial: fmtRial, coefficientThousandths: coefficientThousandths,
    coefficientThousandthsRational: coefficientThousandthsRational, rawCoeffString: rawCoeffString, rawCoeffStringRational: rawCoeffStringRational,
    segmentSeries: segmentSeries, delayAverageIndex: delayAverageIndex, indexAtDate: indexAtDate,
    computeSheet: computeSheet, syncPreviousAmounts: syncPreviousAmounts, periodLabel: periodLabel, phaseLabel: phaseLabel, suggestK: suggestK,
    baseQuarterFromTenderDate: baseQuarterFromTenderDate, basePeriodFromTenderDate: basePeriodFromTenderDate,
    resolveBasePeriod: resolveBasePeriod, resolveBaseIndex: resolveBaseIndex, suggestStatusFromDate: suggestStatusFromDate,
    isSplitPeriod: isSplitPeriod, monthList: monthList
  };
});
