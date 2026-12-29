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
      if (!s.obsSources) s.obsSources = {};
      if (!s.obsSources[o.year]) s.obsSources[o.year] = {};
      s.obsSources[o.year][o.period] = meta.name || '';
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

  function detectCatalogConflicts(catalog, parsed, kind, sourceName) {
    catalog = catalog || {};
    var observations = parsed && Array.isArray(parsed.observations) ? parsed.observations : [];
    var byKey = Object.create(null), rows = [];
    function addValue(row, value, source) {
      var valueKey = String(value);
      var item = row.valueMap[valueKey];
      if (!item) {
        item = { value: Number(value), sources: [] };
        row.valueMap[valueKey] = item;
      }
      if (source && item.sources.indexOf(source) < 0) item.sources.push(source);
      else if (!source) item.sourceUnknown = true;
    }
    for (var i = 0; i < observations.length; i++) {
      var observation = observations[i];
      var observationKind = observation.kind || kind;
      var key = JSON.stringify([observationKind, observation.list, observation.code, String(observation.year), String(observation.period)]);
      var row = byKey[key];
      if (!row) {
        row = {
          kind: observationKind, list: observation.list, code: observation.code,
          title: observation.title || '', year: String(observation.year), period: String(observation.period),
          valueMap: Object.create(null)
        };
        byKey[key] = row;
        rows.push(row);
        var series = catalog.series && catalog.series[seriesKey(observationKind, observation.list, observation.code)];
        var yearObs = series && series.obs && series.obs[row.year];
        if (yearObs && Object.prototype.hasOwnProperty.call(yearObs, row.period)) {
          var sourceByYear = series.obsSources && series.obsSources[row.year];
          addValue(row, yearObs[row.period], sourceByYear && sourceByYear[row.period] || '');
        }
      }
      addValue(row, observation.value, sourceName || '');
    }
    return rows.filter(function (row) {
      var values = Object.keys(row.valueMap).map(function (value) { return row.valueMap[value]; });
      if (values.length < 2) return false;
      row.values = values;
      delete row.valueMap;
      return true;
    });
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

  function seriesCoverage(series) {
    var obs = series && series.obs ? series.obs : {};
    var years = Object.keys(obs).map(function (year) { return Number(year); }).filter(function (year) { return isFinite(year); });
    if (!years.length) return [];
    years.sort(function (a, b) { return a - b; });
    var rows = [];
    for (var year = years[0]; year <= years[years.length - 1]; year++) {
      var yearObs = obs[String(year)] || {};
      var row = { year: year, quarterlyAvailable: [], quarterlyMissing: [], monthlyAvailable: [], monthlyMissing: [] };
      for (var q = 1; q <= 4; q++) {
        var quarterKey = String(q);
        var hasQuarter = Object.prototype.hasOwnProperty.call(yearObs, quarterKey);
        if (hasQuarter) row.quarterlyAvailable.push(quarterKey);
        if (isSplitPeriod(year, q)) {
          var months = monthList(q, year) || [];
          for (var mi = 0; mi < months.length; mi++) {
            var monthName = months[mi][1];
            if (Object.prototype.hasOwnProperty.call(yearObs, monthName)) row.monthlyAvailable.push(monthName);
            else row.monthlyMissing.push(monthName);
          }
        } else if (!hasQuarter) row.quarterlyMissing.push(quarterKey);
      }
      Object.keys(yearObs).forEach(function (period) {
        if (NAME_MONTH[period] && row.monthlyAvailable.indexOf(period) < 0) row.monthlyAvailable.push(period);
      });
      row.monthlyAvailable.sort(function (a, b) { return NAME_MONTH[a] - NAME_MONTH[b]; });
      rows.push(row);
    }
    return rows;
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

  function pushIndexPeriod(periods, year, period) {
    if (periods) periods.push({ year: String(year), period: String(period) });
  }

  function delayAverageIndex(series, aJ, bJ, usedPeriods) {
    var sum = { n: 0n, d: 1n }, cnt = 0n;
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
        if (off !== null && !forceMonths) {
          sum = addIndexRational(sum, off); cnt += 1n;
          pushIndexPeriod(usedPeriods, y, String(q));
        } else {
          var ms = monthList(q, y);
          if (ms) {
            for (var i = 0; i < ms.length; i++) {
              var m = ms[i][0], nm = ms[i][1];
              var msj = j2d(y, m, 1), mej = j2d(y, m, monthLen(y, m));
              if (Math.max(x1, msj) <= Math.min(x2, mej)) {
                var mv = getObs(series, y, nm);
                if (mv !== null) {
                  sum = addIndexRational(sum, mv); cnt += 1n;
                  pushIndexPeriod(usedPeriods, y, nm);
                }
              }
            }
          } else if (off !== null) {
            sum = addIndexRational(sum, off); cnt += 1n;
            pushIndexPeriod(usedPeriods, y, String(q));
          }
        }
      }
      if (q === 4) { y += 1; q = 1; } else q += 1;
    }
    if (cnt === 0n) return null;
    return { n: sum.n, d: sum.d * cnt };
  }

  function indexAtDate(series, jdn) {
    var d = jdnToDate(jdn), q = quarterOfMonth(d.m);
    var off = getObs(series, d.y, String(q));
    if (off !== null && !isSplitPeriod(d.y, q)) return indexRational(off);
    var nm = MONTH_NAMES[d.m];
    if (nm) { var mv = getObs(series, d.y, nm); if (mv !== null) return indexRational(mv); }
    if (off !== null) return indexRational(off);
    return null;
  }

  function indexPeriodAtDate(series, jdn) {
    var d = jdnToDate(jdn), q = quarterOfMonth(d.m), quarterKey = String(q);
    var off = getObs(series, d.y, quarterKey);
    if (off !== null && !isSplitPeriod(d.y, q)) return { year: String(d.y), period: quarterKey };
    var monthKey = MONTH_NAMES[d.m];
    if (monthKey && getObs(series, d.y, monthKey) !== null) return { year: String(d.y), period: monthKey };
    if (off !== null) return { year: String(d.y), period: quarterKey };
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

  function indexRational(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'object' && value.n !== undefined && value.d !== undefined) return { n: BigInt(value.n), d: BigInt(value.d) };
    return { n: BigInt(value), d: 1n };
  }

  function addIndexRational(total, value) {
    var r = indexRational(value);
    return { n: total.n * r.d + r.n * total.d, d: total.d * r.d };
  }

  function indexValueLabel(value) {
    var r = indexRational(value);
    return r ? fmtIndexRational(r.n, r.d) : 'ناموجود';
  }

  function equipmentFallbackAttempt(catalog, contract, options) {
    var settings = contract.equipmentFallback || {};
    var preview = !!(options && options.preview);
    var enabled = settings.required === true || preview;
    var audit = {
      status: preview ? 'preview' : (enabled ? 'blocked' : 'not_enabled'),
      reason: preview ? '' : (enabled ? '' : 'شاخص کلی بارگذاری نشده و جانشین فقط در صورت الزام قرارداد/مقرره و تأیید کارشناس قابل استفاده است.'),
      selectedDiscipline: '', civilDiscipline: norm(settings.civilDiscipline || ''), selectedEstimate: '', selectedReference: '',
      totalEquipmentAmount: settings.totalAmount == null ? '' : String(settings.totalAmount),
      selectedSourceFiles: [], civilSourceFiles: [], formula: '(شاخص رشتهٔ برتر برآورد + شاخص رشتهٔ عمرانی) ÷ ۲', periods: []
    };
    function fail(message) { audit.status = preview ? 'preview_blocked' : (enabled ? 'blocked' : 'not_enabled'); audit.reason = message; return { ok: false, error: message, audit: audit }; }
    if (!enabled) return fail(audit.reason);
    var estimates = settings.estimates || [], seen = {}, highest = null, highestDiscipline = '', ties = 0;
    if (!estimates.length) return fail('برای محاسبهٔ جانشین، برآورد اولیهٔ همهٔ رشته‌ها (بدون تجهیز و برچیدن) را وارد کنید.');
    for (var i = 0; i < estimates.length; i++) {
      var item = estimates[i] || {}, discipline = norm(item.discipline || '');
      var amountText = enDigits(String(item.amount == null ? '' : item.amount)).replace(/[,،٬\s]/g, '');
      if (!discipline || !/^\d+$/.test(amountText)) return fail('همهٔ ردیف‌های برآورد باید رشته و مبلغ ریالی معتبر داشته باشند؛ مبلغ‌ها را از برآورد اولیه وارد کنید، نه از سهم کارکرد صورت‌وضعیت.');
      if (discipline.indexOf('تجهیز') >= 0 || discipline.indexOf('برچیدن') >= 0) return fail('برآورد تجهیز و برچیدن نباید در فهرست رشته‌های برآورد وارد شود.');
      if (seen[discipline]) return fail('رشتهٔ «' + discipline + '» بیش از یک بار در برآورد وارد شده است.');
      seen[discipline] = true;
      var amount;
      try { amount = BigInt(amountText); } catch (e) { return fail('مبلغ برآورد رشتهٔ «' + discipline + '» معتبر نیست.'); }
      if (amount <= 0n) return fail('مبلغ برآورد رشتهٔ «' + discipline + '» باید بزرگ‌تر از صفر باشد.');
      if (highest === null || amount > highest) { highest = amount; highestDiscipline = discipline; ties = 1; }
      else if (amount === highest) ties++;
    }
    if (ties > 1) return fail('بیشترین برآورد بین چند رشته مساوی است؛ انتخاب رشتهٔ حاکم قطعی نیست و محاسبه متوقف شد.');
    audit.selectedDiscipline = highestDiscipline;
    audit.selectedEstimate = highest.toString();
    for (var ri = 0; ri < estimates.length; ri++) {
      var selectedItem = estimates[ri] || {};
      if (norm(selectedItem.discipline || '') === highestDiscipline) {
        audit.selectedReference = selectedItem.reference == null ? '' : String(selectedItem.reference);
        break;
      }
    }
    if (!audit.civilDiscipline) return fail('رشتهٔ عمرانی برای شاخص جانشین مشخص نشده است.');
    if (audit.civilDiscipline.indexOf('تجهیز') >= 0 || audit.civilDiscipline.indexOf('برچیدن') >= 0) return fail('رشتهٔ عمرانی جانشین نمی‌تواند رشتهٔ تجهیز و برچیدن باشد.');
    var selectedSeries = catalog.series[seriesKey('field', audit.selectedDiscipline, '*')];
    var civilSeries = catalog.series[seriesKey('field', audit.civilDiscipline, '*')];
    if (!selectedSeries) return fail('شاخص رشته‌ای برای رشتهٔ دارای بیشترین برآورد «' + audit.selectedDiscipline + '» موجود نیست.');
    if (!civilSeries) return fail('شاخص رشته‌ای برای رشتهٔ عمرانی «' + audit.civilDiscipline + '» موجود نیست.');
    audit.selectedSourceFiles = fallbackSourceNames(selectedSeries);
    audit.civilSourceFiles = fallbackSourceNames(civilSeries);
    var obs = {}, years = Object.keys(selectedSeries.obs || {});
    for (var y = 0; y < years.length; y++) {
      var year = years[y], periods = Object.keys(selectedSeries.obs[year] || {});
      for (var p = 0; p < periods.length; p++) {
        var period = periods[p], selectedValue = getObs(selectedSeries, year, period), civilValue = getObs(civilSeries, year, period);
        if (selectedValue === null || civilValue === null || selectedValue <= 0 || civilValue <= 0) continue;
        if (!obs[year]) obs[year] = {};
        obs[year][period] = { n: BigInt(selectedValue) + BigInt(civilValue), d: 2n };
      }
    }
    audit.status = preview ? 'preview' : 'applied';
    audit.reason = preview ? 'پیش‌نمایش شاخص تجهیز طبق دستورالعمل؛ برای درج در برگه تعدیل، تأیید الزام قراردادی/مقرراتی لازم است.' : 'جانشین فقط به‌دلیل تأیید الزام قراردادی/مقرراتی محاسبه شده است؛ شاخص کلی بارگذاری نشده است.';
    audit.selectedSeries = selectedSeries.key;
    audit.civilSeries = civilSeries.key;
    audit.periods = [];
    var series = {
      key: 'equipment-fallback|' + audit.selectedDiscipline + '|' + audit.civilDiscipline,
      kind: 'total', list: '*', code: '*', title: 'شاخص جانشین تجهیز', obs: obs,
      flags: { suspect: !!(selectedSeries.flags && selectedSeries.flags.suspect) || !!(civilSeries.flags && civilSeries.flags.suspect), zero: false, jump: false }
    };
    return { ok: true, series: series, pair: { selected: selectedSeries, civil: civilSeries }, audit: audit };
  }

  function equipmentIndexSummary(catalog, contract) {
    var basePeriod = resolveBasePeriod(contract);
    var attempt = equipmentFallbackAttempt(catalog, contract, { preview: true });
    var result = {
      ok: !!attempt.ok,
      error: attempt.error || '',
      audit: attempt.audit,
      basePeriod: basePeriod,
      baseIndexLabel: '',
      baseSources: [],
      statuses: []
    };
    if (!basePeriod) {
      result.ok = false;
      result.error = result.error || 'دوره مبنای پیمان مشخص نشده است.';
    }
    if (attempt.ok) {
      if (basePeriod) {
        var base = resolveBaseIndex(attempt.series, basePeriod);
        if (base) {
          result.baseIndexLabel = base.label;
          var basePeriods = [];
          if (basePeriod.kind === 'average') {
            (basePeriod.months || []).forEach(function (month) { basePeriods.push({ year: basePeriod.year, period: month }); });
          } else {
            basePeriods.push({ year: basePeriod.year, period: basePeriod.kind === 'month' ? basePeriod.month : String(basePeriod.quarter) });
          }
          result.baseSources = indexSourceRecords(attempt.series, basePeriods, attempt.pair);
        } else {
          result.ok = false;
          result.error = 'شاخص تجهیز برای دوره مبنای پیمان در داده‌های دو رشته موجود نیست.';
        }
      }
      var statuses = (contract && contract.statuses) || [];
      for (var si = 0; si < statuses.length; si++) {
        var st = statuses[si] || {};
        var from = parseDateObj(st.from), to = parseDateObj(st.to);
        var item = { id: st.id || '', no: st.no || String(si + 1), kind: st.kind || '', from: st.from || '', to: st.to || '', indices: [], periods: [], sources: [], error: '' };
        if (!from || !to || dateToJdn(to) < dateToJdn(from)) {
          item.error = 'تاریخ بازه صورت‌وضعیت نامعتبر است.';
        } else {
          var segments = segmentSeries(attempt.series, from, to);
          for (var gi = 0; gi < segments.length; gi++) {
            var seg = segments[gi];
            var periodValue = indexRational(seg.index);
            var periodLabelText = seg.y + ' ' + (seg.pkind === 'month' ? seg.pkey : 'سه‌ماهه ' + seg.q);
            item.periods.push(periodLabelText);
            item.indices.push(periodValue && periodValue.n > 0n ? indexValueLabel(seg.index) : 'ناموجود');
            item.indexAvailable = !!periodValue && periodValue.n > 0n;
            if (!periodValue || periodValue.n <= 0n) item.error = 'شاخص تجهیز برای ' + periodLabelText + ' در داده‌های دو رشته موجود نیست.';
          }
          if (!item.periods.length) item.error = 'دوره‌ای برای بازه صورت‌وضعیت پیدا نشد.';
          item.sources = indexSourceRecords(attempt.series, item.periods.map(function (label, index) {
            var seg = segments[index];
            return { year: seg.y, period: seg.pkey };
          }), attempt.pair);
        }
        result.statuses.push(item);
      }
    }
    return result;
  }

  function fallbackPeriodLabel(year, period) {
    return year + ' ' + (/^[1-4]$/.test(String(period)) ? 'سه‌ماهه ' + period : period);
  }

  function fallbackSourceName(series, year, period) {
    if (getObs(series, year, period) === null) return 'مقدار هم‌دوره موجود نیست';
    var byYear = series.obsSources && series.obsSources[String(year)];
    return byYear && byYear[String(period)] ? byYear[String(period)] : 'نام فایل منبع در پروژهٔ قدیمی ثبت نشده';
  }

  function indexSourceRecords(series, periods, fallbackPair) {
    var records = [], seen = Object.create(null);
    function add(year, period, filename, role) {
      var sourceRole = role || '';
      var key = JSON.stringify([String(year), String(period), String(filename), sourceRole]);
      if (seen[key]) return;
      seen[key] = true;
      records.push({ year: String(year), period: String(period), label: fallbackPeriodLabel(year, period), filename: String(filename || 'نام فایل منبع در پروژهٔ قدیمی ثبت نشده'), role: sourceRole });
    }
    (periods || []).forEach(function (item) {
      if (fallbackPair) {
        add(item.year, item.period, fallbackSourceName(fallbackPair.selected, item.year, item.period), 'رشتهٔ دارای بیشترین برآورد');
        add(item.year, item.period, fallbackSourceName(fallbackPair.civil, item.year, item.period), 'رشتهٔ عمرانی');
      } else add(item.year, item.period, fallbackSourceName(series, item.year, item.period));
    });
    if (!records.length) records.push({ year: '', period: '', label: '', filename: 'نام فایل منبع در پروژهٔ قدیمی ثبت نشده', role: '' });
    return records;
  }

  function fallbackSourceNames(series) {
    var names = [], years = Object.keys(series.obsSources || {});
    for (var i = 0; i < years.length; i++) {
      var byPeriod = series.obsSources[years[i]] || {};
      Object.keys(byPeriod).forEach(function (period) {
        var name = byPeriod[period];
        if (name && names.indexOf(name) < 0) names.push(name);
      });
    }
    return names.sort();
  }

  function addFallbackAuditPeriod(audit, pair, year, period) {
    if (!audit || !pair) return;
    var key = String(year) + '|' + String(period);
    if (audit.periods.some(function (p) { return p.key === key; })) return;
    var a = getObs(pair.selected, year, period), b = getObs(pair.civil, year, period);
    var mean = a !== null && b !== null && a > 0 && b > 0 ? { n: BigInt(a) + BigInt(b), d: 2n } : null;
    audit.periods.push({
      key: key, label: fallbackPeriodLabel(year, period),
      selectedValue: a !== null && a > 0 ? indexValueLabel(a) : 'ناموجود',
      selectedSource: fallbackSourceName(pair.selected, year, period),
      civilValue: b !== null && b > 0 ? indexValueLabel(b) : 'ناموجود',
      civilSource: fallbackSourceName(pair.civil, year, period),
      meanValue: mean ? indexValueLabel(mean) : 'ناموجود'
    });
  }

  function blockFallbackAudit(audit, reason) {
    if (!audit) return;
    audit.status = 'blocked';
    if (audit.reason && audit.reason.indexOf(reason) >= 0) return;
    audit.reason = (audit.reason ? audit.reason + ' ' : '') + reason;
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
      var sum = { n: 0n, d: 1n }, count = 0n;
      var months = basePeriod.months || [];
      for (var i = 0; i < months.length; i++) {
        var mv = getObs(series, basePeriod.year, months[i]);
        var mr = indexRational(mv);
        if (!mr || mr.n <= 0n) return null;
        sum = addIndexRational(sum, mv);
        count += 1n;
      }
      if (count === 0n) return null;
      var avgD = sum.d * count;
      return { n: sum.n, d: avgD, label: fmtIndexRational(sum.n, avgD) };
    }
    var key = basePeriod.kind === 'month' ? basePeriod.month : String(basePeriod.quarter);
    var v = getObs(series, basePeriod.year, key), vr = indexRational(v);
    if (!vr || vr.n <= 0n) return null;
    return { n: vr.n, d: vr.d, label: fmtIndexRational(vr.n, vr.d) };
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
    var equipmentAttempt = null, equipmentFallbackAudit = null, equipmentFallbackPair = null;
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
      var usingEquipmentFallback = false;
      if (!series && tgt.kind === 'total') {
        if (!equipmentAttempt) equipmentAttempt = equipmentFallbackAttempt(catalog, contract);
        equipmentFallbackAudit = equipmentAttempt.audit;
        if (!equipmentAttempt.ok) { err(equipmentAttempt.error); continue; }
        series = equipmentAttempt.series;
        equipmentFallbackPair = equipmentAttempt.pair;
        usingEquipmentFallback = true;
      }
      if (!series) {
        err('سری شاخص برای ' + tgt.seriesLabel + ' در کاتالوگ نیست' + (tgt.kind === 'total' ? ' (فایل شاخص کلی بارگذاری نشده است)' : '') + '.');
        continue;
      }
      if (tgt.kind === 'total' && !equipmentFallbackAudit) {
        equipmentFallbackAudit = { status: 'not_used_total_available', reason: 'سری شاخص کلی بارگذاری شده است و طبق اولویت، جانشین استفاده نشد.', selectedDiscipline: '', civilDiscipline: '', selectedEstimate: '', totalEquipmentAmount: '', selectedSourceFiles: [], civilSourceFiles: [], formula: '', periods: [] };
      }
      var fallbackAuditSegments = null;
      if (usingEquipmentFallback) {
        if (basePeriod.kind === 'average') {
          for (var bi = 0; bi < basePeriod.months.length; bi++) addFallbackAuditPeriod(equipmentFallbackAudit, equipmentFallbackPair, basePeriod.year, basePeriod.months[bi]);
        } else addFallbackAuditPeriod(equipmentFallbackAudit, equipmentFallbackPair, basePeriod.year, basePeriod.kind === 'month' ? basePeriod.month : String(basePeriod.quarter));
        fallbackAuditSegments = segmentSeries(series, from, to);
        for (var ai = 0; ai < fallbackAuditSegments.length; ai++) addFallbackAuditPeriod(equipmentFallbackAudit, equipmentFallbackPair, fallbackAuditSegments[ai].y, fallbackAuditSegments[ai].pkey);
      }
      if (series.flags && series.flags.suspect && !contract.allowSuspect) {
        var suspectMessage = 'سری ' + tgt.seriesLabel + ' مشکوک/ساختگی علامت خورده و تا تأیید کارشناس مسدود است (گزینه اجازه استفاده از سری‌های مشکوک را فعال کنید).';
        if (usingEquipmentFallback) blockFallbackAudit(equipmentFallbackAudit, suspectMessage);
        err(suspectMessage);
        continue;
      }
      b = resolveBaseIndex(series, basePeriod);
      if (!b) {
        var baseError = 'شاخص مبنا برای ' + tgt.seriesLabel + ' در ' + basePeriod.label + ' موجود نیست؛ محاسبه متوقف شد.';
        if (usingEquipmentFallback) {
          baseError += ' هر دو شاخص رشته‌ای باید در همان دوره و با همان نوع انتشار موجود باشند.';
          blockFallbackAudit(equipmentFallbackAudit, baseError);
        }
        err(baseError);
        continue;
      }
      if (usingEquipmentFallback) equipmentFallbackAudit.baseValue = b.label;
      var baseSourcePeriods = [];
      if (basePeriod.kind === 'average') {
        for (var baseMonthIndex = 0; baseMonthIndex < basePeriod.months.length; baseMonthIndex++) baseSourcePeriods.push({ year: basePeriod.year, period: basePeriod.months[baseMonthIndex] });
      } else baseSourcePeriods.push({ year: basePeriod.year, period: basePeriod.kind === 'month' ? basePeriod.month : String(basePeriod.quarter) });
      var baseSourceRecords = indexSourceRecords(series, baseSourcePeriods, usingEquipmentFallback ? equipmentFallbackPair : null);
      segs = fallbackAuditSegments || segmentSeries(series, from, to);
      var segErr = false;
      for (i = 0; i < segs.length; i++) {
        var segmentIndex = indexRational(segs[i].index);
        if (!segmentIndex || segmentIndex.n <= 0n) segErr = true;
      }
      if (segErr) {
        var miss = segs.filter(function (s) { var r = indexRational(s.index); return !r || r.n <= 0n; }).map(function (s) { return s.y + ' ' + (s.pkind === 'month' ? s.pkey : 'سه‌ماهه ' + s.q); });
        var segmentError = 'شاخص ناقص برای ' + tgt.seriesLabel + ' در دوره‌های: ' + miss.join('، ') + '؛ این فصل مسدود شد.';
        if (usingEquipmentFallback) {
          segmentError += ' برای جانشین، شاخص هر دو رشته باید در همان دوره و با همان نوع انتشار موجود باشد.';
          blockFallbackAudit(equipmentFallbackAudit, segmentError);
        }
        err(segmentError);
        continue;
      }
      var delayAvg = null, onAcc = null, delaySourcePeriods = [], onAccountSourcePeriod = null;
      if (startD && initialEndJ !== null && toJ > extendedEndJ) {
        if (contract.delayMode === 'onaccount') {
          onAcc = indexAtDate(series, extendedEndJ);
          if (!onAcc) {
            var onAccountError = 'شاخص علی‌الحساب برای پایان مدت پیمان (' + fmtDate(jdnToDate(extendedEndJ)) + ') موجود نیست.';
            if (usingEquipmentFallback) blockFallbackAudit(equipmentFallbackAudit, onAccountError);
            err(onAccountError); continue;
          }
          onAccountSourcePeriod = indexPeriodAtDate(series, extendedEndJ);
          if (usingEquipmentFallback) {
            var onAccountDate = jdnToDate(extendedEndJ), onAccountQuarter = quarterOfMonth(onAccountDate.m);
            var onAccountPeriod = getObs(series, onAccountDate.y, String(onAccountQuarter)) !== null && !isSplitPeriod(onAccountDate.y, onAccountQuarter) ? String(onAccountQuarter) : MONTH_NAMES[onAccountDate.m];
            addFallbackAuditPeriod(equipmentFallbackAudit, equipmentFallbackPair, onAccountDate.y, onAccountPeriod);
          }
        } else {
          if (usingEquipmentFallback) {
            var delaySegments = segmentSeries(series, startD, jdnToDate(extendedEndJ));
            var delayMissing = delaySegments.filter(function (s) { var r = indexRational(s.index); return !r || r.n <= 0n; });
            delaySegments.forEach(function (s) { addFallbackAuditPeriod(equipmentFallbackAudit, equipmentFallbackPair, s.y, s.pkey); });
            if (delayMissing.length) {
              var delayEvidenceError = 'مدارک شاخص جانشین در دورهٔ مدت پیمان ناقص یا نامنطبق است؛ میانگین تأخیر غیرمجاز محاسبه نشد.';
              blockFallbackAudit(equipmentFallbackAudit, delayEvidenceError);
              err(delayEvidenceError); continue;
            }
          }
          delayAvg = delayAverageIndex(series, dateToJdn(startD), extendedEndJ, delaySourcePeriods);
          if (!delayAvg) {
            var delayError = 'محاسبه متوسط شاخص دوره‌های مدت پیمان ممکن نشد.';
            if (usingEquipmentFallback) blockFallbackAudit(equipmentFallbackAudit, delayError);
            err(delayError); continue;
          }
        }
      }
      var diff = cur - prev;
      var cum = 0, prevAlloc = 0n;
      for (i = 0; i < segs.length; i++) {
        var s = segs[i];
        var sub = [];
        var segmentIndex = indexRational(s.index);
        if (initialEndJ === null) {
          sub.push({ aJ: s.aJ, bJ: s.bJ, phase: 'normal', idxN: segmentIndex.n, idxD: segmentIndex.d, idxLabel: indexValueLabel(s.index), indexPeriods: [{ year: s.y, period: s.pkey }] });
        } else {
          var a = s.aJ, b2 = Math.min(s.bJ, initialEndJ);
          if (a <= b2) sub.push({ aJ: a, bJ: b2, phase: 'initial', idxN: segmentIndex.n, idxD: segmentIndex.d, idxLabel: indexValueLabel(s.index), indexPeriods: [{ year: s.y, period: s.pkey }] });
          var a3 = Math.max(s.aJ, initialEndJ + 1), b3 = Math.min(s.bJ, extendedEndJ);
          if (a3 <= b3) sub.push({ aJ: a3, bJ: b3, phase: 'allowed', idxN: segmentIndex.n, idxD: segmentIndex.d, idxLabel: indexValueLabel(s.index), indexPeriods: [{ year: s.y, period: s.pkey }] });
          var a4 = Math.max(s.aJ, extendedEndJ + 1);
          if (a4 <= s.bJ) {
            if (contract.delayMode === 'onaccount' && onAcc) sub.push({ aJ: a4, bJ: s.bJ, phase: 'unauth', idxN: onAcc.n, idxD: onAcc.d, idxLabel: 'علی‌الحساب: ' + indexValueLabel(onAcc), indexPeriods: onAccountSourcePeriod ? [onAccountSourcePeriod] : [] });
            else if (delayAvg) sub.push({ aJ: a4, bJ: s.bJ, phase: 'unauth', idxN: delayAvg.n, idxD: delayAvg.d, idxLabel: 'متوسط مدت پیمان: ' + indexValueLabel(delayAvg), indexPeriods: delaySourcePeriods.slice() });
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
            indexLabel: x.idxLabel, indexSources: indexSourceRecords(series, x.indexPeriods, usingEquipmentFallback ? equipmentFallbackPair : null),
            baseLabel: b.label, baseSources: baseSourceRecords, indexValue: Number(x.idxN) / Number(x.idxD) / 10, baseValue: Number(b.n) / Number(b.d) / 10, k: String(contract.k),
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
    if (equipmentFallbackAudit && equipmentFallbackAudit.status === 'applied') {
      warn('جانشین شاخص تجهیز اعمال شد: رشتهٔ دارای بیشترین برآورد «' + equipmentFallbackAudit.selectedDiscipline + '» (' + fmtRial(equipmentFallbackAudit.selectedEstimate) + ' ریال) و رشتهٔ عمرانی «' + equipmentFallbackAudit.civilDiscipline + '»؛ ' + equipmentFallbackAudit.formula + '.');
    }
    var summary = Object.keys(summaryMap).map(function (k) { return { list: k, amount: summaryMap[k].toString() }; });
    return { ok: errorsFrom(messages), messages: messages, rows: rows, summary: summary, total: total.toString(), totalDays: totalDays, from: from, to: to, baseLabel: basePeriod.label, equipmentFallback: equipmentFallbackAudit };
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
    seriesKey: seriesKey, addCatalog: addCatalog, detectCatalogConflicts: detectCatalogConflicts, detectFlags: detectFlags, getObs: getObs,
    j2d: j2d, d2j: d2j, dateToJdn: dateToJdn, jdnToDate: jdnToDate, isLeap: isLeap, monthLen: monthLen,
    parseDate: parseDateObj, fmtDate: fmtDate, addMonths: addMonths, addDays: addDays,
    quarterOfMonth: quarterOfMonth, quarterOfDate: quarterOfDate, quarterStart: quarterStart, quarterEnd: quarterEnd, prevQuarter: prevQuarter,
    roundHalfUpDiv: roundHalfUpDiv, parseMoney: parseMoney, fmtRial: fmtRial, coefficientThousandths: coefficientThousandths,
    coefficientThousandthsRational: coefficientThousandthsRational, rawCoeffString: rawCoeffString, rawCoeffStringRational: rawCoeffStringRational,
    segmentSeries: segmentSeries, delayAverageIndex: delayAverageIndex, indexAtDate: indexAtDate,
    computeSheet: computeSheet, syncPreviousAmounts: syncPreviousAmounts, periodLabel: periodLabel, phaseLabel: phaseLabel, suggestK: suggestK,
    equipmentIndexSummary: equipmentIndexSummary,
    baseQuarterFromTenderDate: baseQuarterFromTenderDate, basePeriodFromTenderDate: basePeriodFromTenderDate,
    resolveBasePeriod: resolveBasePeriod, resolveBaseIndex: resolveBaseIndex, suggestStatusFromDate: suggestStatusFromDate,
    isSplitPeriod: isSplitPeriod, monthList: monthList, seriesCoverage: seriesCoverage
  };
});
