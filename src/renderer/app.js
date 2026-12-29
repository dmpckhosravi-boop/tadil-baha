(function () {
  'use strict';
  var E = window.TadilEngine;
  var api = window.api || null;
  var LS_KEY = 'tadil-autosave-v1';

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  var SOURCE_UNAVAILABLE_LABEL = 'نام فایل منبع در پروژهٔ قدیمی ثبت نشده';
  function hasRecordedIndexSource(filename) { return !!filename && filename !== SOURCE_UNAVAILABLE_LABEL; }
  function uid(p) { return p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3); }
  function rial(v) { return E.fmtRial(v); }
  function moneyInput(v) {
    var s = E.enDigits(String(v == null ? '' : v)).replace(/[^\d-]/g, '');
    if (!s) return '';
    var neg = s.charAt(0) === '-';
    if (neg) s = s.slice(1);
    s = s.replace(/^0+(?=\d)/, '');
    var out = '';
    while (s.length > 3) { out = ',' + s.slice(-3) + out; s = s.slice(0, -3); }
    out = s + out;
    return neg ? '-' + out : out;
  }
  function readLogoFile(file, cb) {
    var reader = new FileReader();
    reader.onload = function () {
      var raw = String(reader.result || '');
      var img = new Image();
      img.onload = function () {
        try {
          var max = 512;
          var scale = Math.min(1, max / img.width, max / img.height);
          var w = Math.max(1, Math.round(img.width * scale));
          var h = Math.max(1, Math.round(img.height * scale));
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          cb(canvas.toDataURL('image/png'));
        } catch (e) { cb(raw); }
      };
      img.onerror = function () { cb(raw); };
      img.src = raw;
    };
    reader.readAsDataURL(file);
  }

  var state = { version: 1, catalog: { sources: [], series: {}, lists: {} }, contracts: [] };
  var ui = { activeContractId: null, activeStatusId: null, result: null, catalogExpanded: false, filteredCatalogKeys: [], selectedSeriesKey: null, seriesComparisonKey: null, seriesChartYearStart: null, seriesChartYearEnd: null, seriesChartAvailableStart: null, seriesChartAvailableEnd: null, seriesChangeMode: 'absolute', seriesChangeAbsoluteMin: '', seriesChangeAbsoluteMax: '', seriesDetailsExpanded: false, comparisonStatusId: null, comparisonStatusForId: null, comparisonContractId: null, comparisonSortMode: 'alphabetical', adjustmentFilterContractId: null, adjustmentFilterStatusId: null, adjustmentListFilter: '', adjustmentChapterFilter: '', catalogSourceCompareExpanded: false, catalogSourceRowLimit: 5, seriesSectionOpen: { history: true, statistics: true, provenance: true, coverage: true, chart: true, changeChart: true, observations: true } };
  var seriesChangeHistorySearch = '';
  var seriesChangeHistorySort = 'chronological';
  var preflightState = null;
  var pendingIndexImport = null;
  var statusNoteHistoryBefore = null, statusNoteHistoryRecorded = false;
  var equipmentEditBefore = null, equipmentEditRecorded = false;
  var history = { undo: [], redo: [], maxEntries: 40, maxChars: 8 * 1024 * 1024 };
  var storage = { mode: api && api.dbLoadState ? 'sqlite' : 'local', ready: false, saving: false, pending: false, timer: null, info: null, error: '' };

  function normalizeContractForLoad(c) {
    c = c || {};
    if (!c.id) c.id = uid('c');
    ['contractNo', 'title', 'employer', 'consultant', 'contractor', 'contractorLogo', 'employerLogo', 'tenderType', 'tenderDate', 'startDate', 'handoverDate', 'baseSource', 'baseKind', 'baseMonth', 'k', 'delayMode', 'prior'].forEach(function (key) {
      if (c[key] == null) c[key] = key === 'tenderType' ? 'monazese' : (key === 'prior' ? '0' : (key === 'k' ? '0.95' : (key === 'delayMode' ? 'average' : (key === 'baseKind' ? 'quarter' : (key === 'baseSource' ? 'auto' : '')))));
    });
    ['durationMonths', 'allowedDays', 'baseYear', 'baseQuarter'].forEach(function (key) { if (c[key] == null) c[key] = key === 'baseQuarter' ? 1 : (key === 'baseYear' ? 1403 : 0); });
    if (!c.baseAverageMonths) c.baseAverageMonths = [];
    if (typeof c.allowSuspect !== 'boolean') c.allowSuspect = !!c.allowSuspect;
    if (!c.equipmentFallback) c.equipmentFallback = { required: false, civilDiscipline: '', estimates: [], totalAmount: '' };
    if (!Array.isArray(c.equipmentFallback.estimates)) c.equipmentFallback.estimates = [];
    if (c.equipmentFallback.totalAmount == null) c.equipmentFallback.totalAmount = '';
    if (!Array.isArray(c.chapters)) c.chapters = [];
    if (!Array.isArray(c.statuses)) c.statuses = [];
    c.chapters.forEach(function (ch) {
      if (!ch.id) ch.id = uid('ch');
      if (ch.mode == null) ch.mode = 'normal';
      if (ch.materialTarget == null) ch.materialTarget = '';
    });
    c.statuses.forEach(function (st, index) {
      if (!st.id) st.id = uid('s');
      if (st.no == null) st.no = String(index + 1);
      if (st.kind == null) st.kind = 'موقت';
      if (st.from == null) st.from = '';
      if (st.to == null) st.to = '';
      if (!st.lines) st.lines = {};
    });
    if (!c.statuses.length) c.statuses.push({ id: uid('s'), no: '1', kind: 'موقت', from: '', to: '', fromAuto: true, lines: {} });
    return c;
  }
  function normalizeStateForLoad(o) {
    if (!o || typeof o !== 'object') return null;
    o.catalog = o.catalog || { sources: [], series: {}, lists: {} };
    o.catalog.sources = Array.isArray(o.catalog.sources) ? o.catalog.sources : [];
    o.catalog.series = o.catalog.series || {};
    o.catalog.lists = o.catalog.lists || {};
    o.contracts = Array.isArray(o.contracts) ? o.contracts : [];
    o.contracts = o.contracts.map(normalizeContractForLoad);
    o.version = o.version || 1;
    return o;
  }

  function stateSnapshot() { return JSON.stringify(state); }
  function trimHistory(stack) {
    while (stack.length > history.maxEntries) stack.shift();
    var chars = 0;
    for (var i = 0; i < stack.length; i++) chars += stack[i].length;
    while (stack.length > 1 && chars > history.maxChars) chars -= stack.shift().length;
  }
  function updateHistoryButtons() {
    if ($('btn-undo')) $('btn-undo').disabled = !history.undo.length;
    if ($('btn-redo')) $('btn-redo').disabled = !history.redo.length;
  }
  function recordHistoryChange(before) {
    if (!before || before === stateSnapshot()) return;
    history.undo.push(before);
    trimHistory(history.undo);
    history.redo.length = 0;
    updateHistoryButtons();
  }
  function resetHistory() {
    history.undo.length = 0;
    history.redo.length = 0;
    updateHistoryButtons();
  }
  function restoreHistorySnapshot(snapshot) {
    state = JSON.parse(snapshot);
    if (!state.contracts.some(function (c) { return c.id === ui.activeContractId; })) {
      ui.activeContractId = state.contracts.length ? state.contracts[0].id : null;
    }
    ui.activeStatusId = null;
    ui.result = null;
    renderAll();
    saveLocal();
    updateHistoryButtons();
  }
  function undo() {
    if (!history.undo.length) return;
    history.redo.push(stateSnapshot());
    trimHistory(history.redo);
    restoreHistorySnapshot(history.undo.pop());
  }
  function redo() {
    if (!history.redo.length) return;
    history.undo.push(stateSnapshot());
    trimHistory(history.undo);
    restoreHistorySnapshot(history.redo.pop());
  }

  function currentContract() {
    for (var i = 0; i < state.contracts.length; i++) if (state.contracts[i].id === ui.activeContractId) return state.contracts[i];
    return null;
  }
  function currentStatus() {
    var c = currentContract();
    if (!c) return null;
    for (var i = 0; i < c.statuses.length; i++) if (c.statuses[i].id === ui.activeStatusId) return c.statuses[i];
    return null;
  }

  // ---------- tabs ----------
  function activateTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tabName);
    });
    document.querySelectorAll('.tab').forEach(function (tab) {
      tab.classList.toggle('active', tab.id === 'tab-' + tabName);
    });
  }
  document.querySelectorAll('.tab-btn').forEach(function (btn) {
    btn.addEventListener('click', function () { activateTab(btn.getAttribute('data-tab')); });
  });

  function setImportMsg(html) { $('import-msg').innerHTML = html; }

  function indexKindLabel(kind) {
    return kind === 'group' ? 'فصلی' : (kind === 'field' ? 'رشته‌ای' : 'کلی');
  }

  function renderIndexImportReview(filename, observationCount, conflicts) {
    var html = '<div class="index-conflict-review">';
    html += '<div class="msg warn"><strong>تعارض در مقادیر شاخص پیدا شد.</strong> فایل هنوز وارد نشده و کاتالوگ تغییری نکرده است. با ادامه، مقدار واردشده بر مقدار قبلی اولویت دارد؛ اگر فایل برای یک دوره چند مقدار متفاوت داشته باشد، آخرین ردیف فایل برنده می‌شود.</div>';
    html += '<h3>بازبینی تعارض‌ها — ' + esc(filename) + '</h3>';
    html += '<div class="table-wrap"><table class="grid index-conflict-table"><thead><tr><th>نوع</th><th>فهرست / رشته</th><th>کد</th><th>عنوان</th><th>سال</th><th>دوره</th><th>شاخص</th><th>فایل منبع</th></tr></thead><tbody>';
    for (var i = 0; i < conflicts.length; i++) {
      var conflict = conflicts[i];
      for (var j = 0; j < conflict.values.length; j++) {
        var value = conflict.values[j];
        var periodLabel = /^[1-4]$/.test(conflict.period) ? 'سه‌ماهه ' + conflict.period : conflict.period;
        var sourceLabels = value.sources ? value.sources.slice() : [];
        if (value.sourceUnknown) sourceLabels.push('نام فایل منبع در پروژهٔ قدیمی ثبت نشده');
        var sources = sourceLabels.length ? sourceLabels.join('، ') : 'نام فایل منبع در پروژهٔ قدیمی ثبت نشده';
        html += '<tr><td>' + esc(indexKindLabel(conflict.kind)) + '</td>';
        html += '<td class="txt">' + esc(conflict.list === '*' ? '—' : conflict.list) + '</td>';
        html += '<td>' + esc(conflict.code === '*' ? '—' : conflict.code) + '</td>';
        html += '<td class="txt">' + esc(conflict.title || '') + '</td>';
        html += '<td>' + esc(conflict.year) + '</td><td>' + esc(periodLabel) + '</td>';
        html += '<td dir="ltr">' + esc((Number(value.value) / 10).toFixed(1)) + '</td><td class="txt">' + esc(sources) + '</td></tr>';
      }
    }
    html += '</tbody></table></div>';
    html += '<div class="hint">' + conflicts.length + ' دورهٔ متعارض از ' + observationCount + ' ردیف فایل بررسی شد.</div>';
    html += '<div class="row index-conflict-actions"><button type="button" class="btn danger" data-import-action="cancel">لغو واردسازی</button>';
    html += '<button type="button" class="btn primary" data-import-action="continue">ادامه و واردسازی</button></div></div>';
    setImportMsg(html);
  }

  function mergeIndexImport(parsed, kind, filename) {
    var before = stateSnapshot();
    E.addCatalog(state.catalog, parsed, kind, { name: filename, date: new Date().toISOString() });
    setImportMsg('<div class="msg ok">فایل ' + esc(filename) + ' خوانده شد: ' + parsed.observations.length + ' ردیف.</div>');
    renderStats(); renderCatalog(); renderSeriesDetails(); renderEquipmentFallback();
    if (currentContract()) { renderChapters(); renderStatusForm(); renderLines(); }
    recordHistoryChange(before);
    saveLocal();
  }

  // ---------- index import ----------
  function handleFile(input, kind) {
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      if (!f) return;
      pendingIndexImport = null;
      setImportMsg('<div class="msg info">در حال خواندن فایل ' + esc(f.name) + '…</div>');
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = E.parseIndexCsv(String(reader.result), kind, f.name);
          if (parsed.errors && parsed.errors.length) {
            setImportMsg('<div class="msg error">خطا در فایل ' + esc(f.name) + ': ' + esc(parsed.errors.join(' ؛ ')) + '</div>');
          } else {
            var conflicts = E.detectCatalogConflicts(state.catalog, parsed, kind, f.name);
            if (conflicts.length) {
              pendingIndexImport = { parsed: parsed, kind: kind, filename: f.name, conflicts: conflicts };
              renderIndexImportReview(f.name, parsed.observations.length, conflicts);
            } else mergeIndexImport(parsed, kind, f.name);
          }
        } catch (err) {
          setImportMsg('<div class="msg error">خطا در خواندن فایل: ' + esc(err.message) + '</div>');
        }
        input.value = '';
      };
      reader.readAsText(f, 'utf-8');
    });
  }

  function catalogStats() {
    var ser = state.catalog.series || {};
    var keys = Object.keys(ser);
    var byKind = { group: 0, field: 0, total: 0 };
    var obsCount = 0, flagged = 0;
    for (var i = 0; i < keys.length; i++) {
      var s = ser[keys[i]];
      byKind[s.kind] = (byKind[s.kind] || 0) + 1;
      for (var y in s.obs) obsCount += Object.keys(s.obs[y]).length;
      if (s.flags && (s.flags.suspect || s.flags.zero)) flagged++;
    }
    return { series: keys.length, byKind: byKind, obs: obsCount, lists: Object.keys(state.catalog.lists || {}).length, flagged: flagged };
  }

  function renderStats() {
    var st = catalogStats();
    var html = '';
    html += '<div class="stat"><b>' + st.series + '</b><span>کل سری‌ها</span></div>';
    html += '<div class="stat"><b>' + st.byKind.group + '</b><span>سری فصلی (فصل × فهرست)</span></div>';
    html += '<div class="stat"><b>' + st.byKind.field + '</b><span>سری رشته‌ای</span></div>';
    html += '<div class="stat"><b>' + st.byKind.total + '</b><span>سری شاخص کلی</span></div>';
    html += '<div class="stat"><b>' + st.lists + '</b><span>فهرست بها</span></div>';
    html += '<div class="stat"><b>' + st.obs + '</b><span>مقدار شاخص</span></div>';
    html += '<div class="stat"><b>' + st.flagged + '</b><span>سری مشکوک/صفر</span></div>';
    $('stats').innerHTML = html;
  }

  function seriesYears(s) {
    var ys = Object.keys(s.obs).sort();
    return ys.length ? ys[0] + ' تا ' + ys[ys.length - 1] : '';
  }

  function renderCatalog() {
    var q = E.norm(E.enDigits($('idx-search').value || '')).toLowerCase();
    var kind = $('idx-kind').value;
    var bookmarkMode = $('idx-bookmarked').value || 'all';
    var provenanceMode = $('idx-provenance').value || 'all';
    var qualityMode = $('idx-quality').value || 'all';
    var coverageGapMode = $('idx-coverage-gaps').value || 'all';
    var minObservationCountText = E.enDigits($('idx-observation-count-min').value || '').trim();
    var maxObservationCountText = E.enDigits($('idx-observation-count-max').value || '').trim();
    var minObservationCount = minObservationCountText === '' ? null : Number(minObservationCountText);
    var maxObservationCount = maxObservationCountText === '' ? null : Number(maxObservationCountText);
    if (minObservationCount !== null && !isFinite(minObservationCount)) minObservationCount = null;
    if (maxObservationCount !== null && !isFinite(maxObservationCount)) maxObservationCount = null;
    var minLatestValueText = E.enDigits($('idx-latest-value-min').value || '').trim();
    var maxLatestValueText = E.enDigits($('idx-latest-value-max').value || '').trim();
    var minLatestValue = minLatestValueText === '' ? null : Number(minLatestValueText);
    var maxLatestValue = maxLatestValueText === '' ? null : Number(maxLatestValueText);
    if (minLatestValue !== null && !isFinite(minLatestValue)) minLatestValue = null;
    if (maxLatestValue !== null && !isFinite(maxLatestValue)) maxLatestValue = null;
    var minLatestAbsoluteChangeText = E.enDigits($('idx-latest-absolute-change-min').value || '').trim();
    var maxLatestAbsoluteChangeText = E.enDigits($('idx-latest-absolute-change-max').value || '').trim();
    var minLatestPercentChangeText = E.enDigits($('idx-latest-percent-change-min').value || '').trim();
    var maxLatestPercentChangeText = E.enDigits($('idx-latest-percent-change-max').value || '').trim();
    var minLatestAbsoluteChange = minLatestAbsoluteChangeText === '' ? null : Number(minLatestAbsoluteChangeText);
    var maxLatestAbsoluteChange = maxLatestAbsoluteChangeText === '' ? null : Number(maxLatestAbsoluteChangeText);
    var minLatestPercentChange = minLatestPercentChangeText === '' ? null : Number(minLatestPercentChangeText);
    var maxLatestPercentChange = maxLatestPercentChangeText === '' ? null : Number(maxLatestPercentChangeText);
    if (minLatestAbsoluteChange !== null && !isFinite(minLatestAbsoluteChange)) minLatestAbsoluteChange = null;
    if (maxLatestAbsoluteChange !== null && !isFinite(maxLatestAbsoluteChange)) maxLatestAbsoluteChange = null;
    if (minLatestPercentChange !== null && !isFinite(minLatestPercentChange)) minLatestPercentChange = null;
    if (maxLatestPercentChange !== null && !isFinite(maxLatestPercentChange)) maxLatestPercentChange = null;
    var sortMode = $('idx-sort').value || 'alphabetical';
    var sourceFilter = $('idx-source');
    var sourceFilterValue = sourceFilter.value || 'all';
    var sourceUnavailableSelected = sourceFilterValue === 'missing';
    var sourceFileSelected = sourceFilterValue.indexOf('file:') === 0;
    var sourceName = sourceFileSelected ? sourceFilterValue.slice(5) : 'all';
    var yearFilter = $('idx-year');
    var yearName = yearFilter.value || 'all';
    var sourceCompareContainer = $('catalog-source-comparison');
    var sourceCompareBody = $('catalog-source-comparison-body');
    var sourceCompareToggle = $('catalog-source-comparison-toggle');
    var sourceComparePageSize = $('catalog-source-page-size');
    var sourceCompareFirst = $('catalog-source-compare-a');
    var sourceCompareSecond = $('catalog-source-compare-b');
    var compareSourceA = sourceCompareFirst.value || '';
    var compareSourceB = sourceCompareSecond.value || '';
    var sourceCompareResults = $('catalog-source-comparison-results');
    var ser = state.catalog.series || {};
    var keys = Object.keys(ser);
    var sourceNames = Object.create(null), sourceSeries = Object.create(null), sourceStats = Object.create(null), availableYears = Object.create(null), unavailableSourceSeries = Object.create(null), provenanceBySeries = Object.create(null), latestObservationsBySeries = Object.create(null), latestObservationPairsBySeries = Object.create(null);
    for (var sourceSeriesIndex = 0; sourceSeriesIndex < keys.length; sourceSeriesIndex++) {
      var sourceSeriesKey = keys[sourceSeriesIndex], sourceSeriesItem = ser[sourceSeriesKey];
      latestObservationPairsBySeries[sourceSeriesKey] = latestSeriesObservationPair(sourceSeriesItem);
      latestObservationsBySeries[sourceSeriesKey] = latestObservationPairsBySeries[sourceSeriesKey].latest;
      var observationsByYear = sourceSeriesItem.obs || {};
      var sourcesByYear = sourceSeriesItem.obsSources || {};
      var seriesProvenance = { recorded: 0, unrecorded: 0, total: 0 };
      Object.keys(observationsByYear).forEach(function (observationYear) {
        var observationsByPeriod = observationsByYear[observationYear] || {};
        if (Object.keys(observationsByPeriod).length) availableYears[String(observationYear)] = true;
        var sourcesByPeriod = sourcesByYear[observationYear] || {};
        Object.keys(observationsByPeriod).forEach(function (observationPeriod) {
          seriesProvenance.total++;
          if (hasRecordedIndexSource(sourcesByPeriod[observationPeriod])) seriesProvenance.recorded++;
          else {
            seriesProvenance.unrecorded++;
            unavailableSourceSeries[sourceSeriesKey] = true;
          }
        });
      });
      provenanceBySeries[sourceSeriesKey] = seriesProvenance;
      Object.keys(sourcesByYear).forEach(function (sourceYear) {
        var sourceByPeriod = sourcesByYear[sourceYear] || {};
        var observationsByPeriod = (sourceSeriesItem.obs || {})[sourceYear] || {};
        Object.keys(sourceByPeriod).forEach(function (sourcePeriod) {
          var filename = sourceByPeriod[sourcePeriod];
          if (!hasRecordedIndexSource(filename) || !Object.prototype.hasOwnProperty.call(observationsByPeriod, sourcePeriod)) return;
          sourceNames[filename] = true;
          if (!sourceSeries[filename]) sourceSeries[filename] = Object.create(null);
          sourceSeries[filename][sourceSeriesKey] = true;
          if (!sourceStats[filename]) sourceStats[filename] = { observations: 0, years: Object.create(null) };
          sourceStats[filename].observations++;
          sourceStats[filename].years[String(sourceYear)] = true;
        });
      });
    }
    var availableSources = Object.keys(sourceNames).sort(function (a, b) { return a.localeCompare(b, 'fa'); });
    var hasUnavailableSources = Object.keys(unavailableSourceSeries).length > 0;
    if (sourceUnavailableSelected && !hasUnavailableSources) sourceUnavailableSelected = false;
    if (sourceFileSelected && !sourceNames[sourceName]) sourceFileSelected = false;
    if (!sourceUnavailableSelected && !sourceFileSelected) sourceName = 'all';
    sourceFilter.innerHTML = '<option value="all"' + (!sourceFileSelected && !sourceUnavailableSelected ? ' selected' : '') + '>همهٔ فایل‌های منبع</option>' +
      (hasUnavailableSources ? '<option value="missing"' + (sourceUnavailableSelected ? ' selected' : '') + '>مشاهدات بدون فایل منبع ثبت‌شده</option>' : '') +
      availableSources.map(function (filename) {
        var sourceValue = 'file:' + filename;
        return '<option value="' + esc(sourceValue) + '"' + (filename === sourceName && sourceFileSelected ? ' selected' : '') + '>' + esc(filename) + '</option>';
      }).join('');
    $('btn-export-source-observations').disabled = !sourceFileSelected;
    var availableYearNames = Object.keys(availableYears).sort(function (a, b) {
      var yearOrder = Number(E.enDigits(a)) - Number(E.enDigits(b));
      return (isFinite(yearOrder) && yearOrder) ? yearOrder : a.localeCompare(b, 'fa');
    });
    if (yearName !== 'all' && !availableYears[yearName]) yearName = 'all';
    yearFilter.innerHTML = '<option value="all"' + (yearName === 'all' ? ' selected' : '') + '>همهٔ سال‌ها</option>' + availableYearNames.map(function (year) {
      return '<option value="' + esc(year) + '"' + (year === yearName ? ' selected' : '') + '>' + esc(year) + '</option>';
    }).join('');
    var sourceSummary = $('catalog-source-summary');
    var selectedSourceStats = sourceStats[sourceName];
    if (sourceFileSelected && selectedSourceStats) {
      var coveredYears = Object.keys(selectedSourceStats.years).sort(function (a, b) {
        var yearOrder = Number(E.enDigits(a)) - Number(E.enDigits(b));
        return yearOrder || a.localeCompare(b, 'fa');
      });
      sourceSummary.innerHTML = '<strong>' + esc(sourceName) + '</strong> — ' + Object.keys(sourceSeries[sourceName]).length + ' سری متمایز، ' + selectedSourceStats.observations + ' مشاهده، سال‌های پوشش: ' + coveredYears.map(esc).join('، ');
      sourceSummary.hidden = false;
    } else {
      sourceSummary.textContent = '';
      sourceSummary.hidden = true;
    }
    if (availableSources.length >= 2) {
      if (availableSources.indexOf(compareSourceA) < 0) compareSourceA = availableSources[0];
      if (availableSources.indexOf(compareSourceB) < 0 || compareSourceB === compareSourceA) {
        compareSourceB = availableSources[0] === compareSourceA ? availableSources[1] : availableSources[0];
      }
      sourceCompareFirst.innerHTML = availableSources.map(function (filename) {
        return '<option value="' + esc(filename) + '"' + (filename === compareSourceA ? ' selected' : '') + (filename === compareSourceB ? ' disabled' : '') + '>' + esc(filename) + '</option>';
      }).join('');
      sourceCompareSecond.innerHTML = availableSources.map(function (filename) {
        return '<option value="' + esc(filename) + '"' + (filename === compareSourceB ? ' selected' : '') + (filename === compareSourceA ? ' disabled' : '') + '>' + esc(filename) + '</option>';
      }).join('');
      sourceCompareContainer.hidden = false;
      if (sourceCompareBody) sourceCompareBody.hidden = !ui.catalogSourceCompareExpanded;
      if (sourceCompareToggle) {
        sourceCompareToggle.textContent = ui.catalogSourceCompareExpanded ? 'بستن ▲' : 'باز کردن ▼';
        sourceCompareToggle.setAttribute('aria-expanded', ui.catalogSourceCompareExpanded ? 'true' : 'false');
      }

      var firstSourceSeries = sourceSeries[compareSourceA] || Object.create(null);
      var secondSourceSeries = sourceSeries[compareSourceB] || Object.create(null);
      var firstSeriesKeys = Object.keys(firstSourceSeries);
      var secondSeriesKeys = Object.keys(secondSourceSeries);
      var firstUniqueSeriesKeys = firstSeriesKeys.filter(function (key) { return !secondSourceSeries[key]; });
      var secondUniqueSeriesKeys = secondSeriesKeys.filter(function (key) { return !firstSourceSeries[key]; });
      var sharedSeriesCount = firstSeriesKeys.filter(function (key) { return !!secondSourceSeries[key]; }).length;
      function sortComparisonSeriesKeys(seriesKeys) {
        return seriesKeys.sort(function (a, b) {
          return seriesDisplayName(ser[a]).localeCompare(seriesDisplayName(ser[b]), 'fa');
        });
      }
      function comparisonYearsLabel(filename) {
        return Object.keys(sourceStats[filename].years).sort(function (a, b) {
          var yearOrder = Number(E.enDigits(a)) - Number(E.enDigits(b));
          return yearOrder || a.localeCompare(b, 'fa');
        }).map(esc).join('، ') || '—';
      }
      function comparisonFileCard(filename, uniqueSeriesKeys) {
        var stats = sourceStats[filename];
        return '<section class="source-comparison-file"><h4>' + esc(filename) + '</h4>' +
          '<p><strong>سری‌های متمایز:</strong> ' + Object.keys(sourceSeries[filename]).length + '</p>' +
          '<p><strong>مشاهدات:</strong> ' + stats.observations + '</p>' +
          '<p><strong>سال‌های پوشش:</strong> ' + comparisonYearsLabel(filename) + '</p>' +
          '<p><strong>سری‌های منحصربه‌فرد:</strong> ' + uniqueSeriesKeys.length + '</p></section>';
      }
      var unionSeriesKeys = firstSeriesKeys.concat(secondSeriesKeys.filter(function (key) { return !firstSourceSeries[key]; }));
      sortComparisonSeriesKeys(unionSeriesKeys);
      var totalComparisonRows = unionSeriesKeys.length;
      var requestedLimit = Number(ui.catalogSourceRowLimit);
      if (!isFinite(requestedLimit) || requestedLimit < 1) requestedLimit = 5;
      var comparisonLimit = totalComparisonRows ? Math.min(Math.max(1, Math.round(requestedLimit)), totalComparisonRows) : 1;
      ui.catalogSourceRowLimit = totalComparisonRows ? comparisonLimit : 5;
      if (sourceComparePageSize) {
        var pageSizeOptions = '';
        var pageSizeMax = Math.max(1, totalComparisonRows);
        for (var pageSizeIndex = 1; pageSizeIndex <= pageSizeMax; pageSizeIndex++) {
          pageSizeOptions += '<option value="' + pageSizeIndex + '"' + (pageSizeIndex === comparisonLimit ? ' selected' : '') + '>' + pageSizeIndex + '</option>';
        }
        sourceComparePageSize.innerHTML = pageSizeOptions;
        sourceComparePageSize.disabled = !totalComparisonRows;
      }
      var comparisonRowsHtml = '';
      var visibleComparisonKeys = unionSeriesKeys.slice(0, comparisonLimit);
      for (var comparisonIndex = 0; comparisonIndex < visibleComparisonKeys.length; comparisonIndex++) {
        var comparisonKey = visibleComparisonKeys[comparisonIndex];
        var comparisonSeriesItem = ser[comparisonKey] || {};
        var inFirstFile = !!firstSourceSeries[comparisonKey];
        var inSecondFile = !!secondSourceSeries[comparisonKey];
        var membershipLabel = inFirstFile && inSecondFile ? 'مشترک' : (inFirstFile ? 'منحصر به فایل اول' : 'منحصر به فایل دوم');
        var comparisonKindLabel = comparisonSeriesItem.kind === 'group' ? 'فصلی' : (comparisonSeriesItem.kind === 'field' ? 'رشته‌ای' : 'کلی');
        comparisonRowsHtml += '<tr><td>' + (comparisonIndex + 1) + '</td><td>' + esc(comparisonKindLabel) + '</td><td class="txt">' + esc(comparisonSeriesItem.list === '*' ? '—' : comparisonSeriesItem.list || '') + '</td><td>' + esc(comparisonSeriesItem.code === '*' ? '—' : comparisonSeriesItem.code || '') + '</td><td class="txt">' + esc(comparisonSeriesItem.title || seriesDisplayName(comparisonSeriesItem)) + '</td><td>' + (inFirstFile ? 'موجود' : '—') + '</td><td>' + (inSecondFile ? 'موجود' : '—') + '</td><td>' + esc(membershipLabel) + '</td></tr>';
      }
      if (!comparisonRowsHtml) comparisonRowsHtml = '<tr><td colspan="8">سری‌ای برای مقایسه وجود ندارد.</td></tr>';
      sourceCompareResults.innerHTML = '<div class="source-comparison-shared"><strong>سری‌های مشترک:</strong> ' + sharedSeriesCount + '</div>' +
        '<div class="source-comparison-file-grid">' + comparisonFileCard(compareSourceA, firstUniqueSeriesKeys) + comparisonFileCard(compareSourceB, secondUniqueSeriesKeys) + '</div>' +
        '<div class="table-wrap"><table class="grid source-comparison-table"><thead><tr><th>#</th><th>نوع سری</th><th>فهرست / رشته</th><th>کد</th><th>عنوان</th><th>در فایل اول</th><th>در فایل دوم</th><th>وضعیت</th></tr></thead><tbody>' + comparisonRowsHtml + '</tbody></table></div>' +
        '<div class="hint">نمایش ' + visibleComparisonKeys.length + ' از ' + totalComparisonRows + ' سری در جدول مقایسه.</div>';
    } else {
      sourceCompareContainer.hidden = true;
      if (sourceCompareBody) sourceCompareBody.hidden = true;
      sourceCompareFirst.innerHTML = '';
      sourceCompareSecond.innerHTML = '';
      sourceCompareResults.innerHTML = '';
      if (sourceComparePageSize) { sourceComparePageSize.innerHTML = '<option value="5">5</option>'; sourceComparePageSize.disabled = true; }
    }
    var rows = [], i;
    for (i = 0; i < keys.length; i++) {
      var s = ser[keys[i]];
      if (kind !== 'all' && s.kind !== kind) continue;
      if (bookmarkMode === 'bookmarked' && s.bookmarked !== true) continue;
      if (qualityMode !== 'all') {
        var seriesQualityFlags = s.flags || {};
        var seriesQualityText = Array.isArray(s.flagText) ? s.flagText : [];
        var seriesHasZeroFlag = !!seriesQualityFlags.zero || seriesQualityText.indexOf('صفر') >= 0;
        var seriesHasSuspectFlag = !!seriesQualityFlags.suspect || seriesQualityText.indexOf('مشکوک/ساختگی') >= 0;
        var seriesHasJumpFlag = !!seriesQualityFlags.jump || seriesQualityText.indexOf('جهش >۲ برابر') >= 0;
        var seriesHasAnyQualityFlag = seriesHasZeroFlag || seriesHasSuspectFlag || seriesHasJumpFlag;
        var matchesQuality = qualityMode === 'zero' ? seriesHasZeroFlag :
          (qualityMode === 'suspect' ? seriesHasSuspectFlag :
            (qualityMode === 'jump' ? seriesHasJumpFlag : !seriesHasAnyQualityFlag));
        if (!matchesQuality) continue;
      }
      if (sourceUnavailableSelected) {
        if (!unavailableSourceSeries[keys[i]]) continue;
      } else if (sourceFileSelected && !(sourceSeries[sourceName] && sourceSeries[sourceName][keys[i]])) continue;
      if (yearName !== 'all') {
        var observationsInSelectedYear = (s.obs || {})[yearName];
        if (!observationsInSelectedYear || !Object.keys(observationsInSelectedYear).length) continue;
      }
      if (provenanceMode !== 'all') {
        var seriesProvenance = provenanceBySeries[keys[i]] || { recorded: 0, unrecorded: 0, total: 0 };
        var matchesProvenance = seriesProvenance.total > 0 && (
          (provenanceMode === 'complete' && seriesProvenance.recorded === seriesProvenance.total) ||
          (provenanceMode === 'mixed' && seriesProvenance.recorded > 0 && seriesProvenance.unrecorded > 0) ||
          (provenanceMode === 'none' && seriesProvenance.recorded === 0)
        );
        if (!matchesProvenance) continue;
      }
      var loadedObservationCount = (provenanceBySeries[keys[i]] || { total: 0 }).total;
      if (minObservationCount !== null && loadedObservationCount < minObservationCount) continue;
      if (maxObservationCount !== null && loadedObservationCount > maxObservationCount) continue;
      if (minLatestValue !== null || maxLatestValue !== null) {
        var latestObservationForFilter = latestObservationsBySeries[keys[i]];
        if (!latestObservationForFilter) continue;
        if (minLatestValue !== null && latestObservationForFilter.value < minLatestValue) continue;
        if (maxLatestValue !== null && latestObservationForFilter.value > maxLatestValue) continue;
      }
      if (minLatestAbsoluteChange !== null || maxLatestAbsoluteChange !== null) {
        var latestPairForAbsoluteChange = latestObservationPairsBySeries[keys[i]];
        if (!latestPairForAbsoluteChange || !latestPairForAbsoluteChange.latest || !latestPairForAbsoluteChange.previous) continue;
        var latestAbsoluteChangeForFilter = latestPairForAbsoluteChange.latest.value - latestPairForAbsoluteChange.previous.value;
        if (minLatestAbsoluteChange !== null && latestAbsoluteChangeForFilter < minLatestAbsoluteChange) continue;
        if (maxLatestAbsoluteChange !== null && latestAbsoluteChangeForFilter > maxLatestAbsoluteChange) continue;
      }
      if (minLatestPercentChange !== null || maxLatestPercentChange !== null) {
        var latestPairForPercentChange = latestObservationPairsBySeries[keys[i]];
        if (!latestPairForPercentChange || !latestPairForPercentChange.latest || !latestPairForPercentChange.previous || latestPairForPercentChange.previous.value === 0) continue;
        var latestPercentChangeForFilter = (latestPairForPercentChange.latest.value - latestPairForPercentChange.previous.value) * 100 / latestPairForPercentChange.previous.value;
        if (minLatestPercentChange !== null && latestPercentChangeForFilter < minLatestPercentChange) continue;
        if (maxLatestPercentChange !== null && latestPercentChangeForFilter > maxLatestPercentChange) continue;
      }
      if (coverageGapMode !== 'all') {
        var seriesCoverageRows = E.seriesCoverage(s);
        var hasQuarterlyCoverageGap = false, hasMonthlyCoverageGap = false;
        for (var coverageGapIndex = 0; coverageGapIndex < seriesCoverageRows.length; coverageGapIndex++) {
          if (seriesCoverageRows[coverageGapIndex].quarterlyMissing.length) hasQuarterlyCoverageGap = true;
          if (seriesCoverageRows[coverageGapIndex].monthlyMissing.length) hasMonthlyCoverageGap = true;
        }
        var matchesCoverageGaps = coverageGapMode === 'quarterly' ? hasQuarterlyCoverageGap :
          (coverageGapMode === 'monthly' ? hasMonthlyCoverageGap :
            (coverageGapMode === 'either' ? hasQuarterlyCoverageGap || hasMonthlyCoverageGap : !hasQuarterlyCoverageGap && !hasMonthlyCoverageGap));
        if (!matchesCoverageGaps) continue;
      }
      if (q) {
        var searchableTitles = Object.keys(s.titles || {}).map(function (year) { return s.titles[year]; });
        var hay = E.norm(E.enDigits([s.list || '', s.code || '', s.title || '', searchableTitles.join(' ')].join(' '))).toLowerCase();
        if (hay.indexOf(q) < 0) continue;
      }
      rows.push(s);
    }
    if (sortMode === 'latest') {
      function catalogPeriodOrder(period) {
        var normalizedPeriod = E.enDigits(String(period));
        if (/^[1-4]$/.test(normalizedPeriod)) return Number(normalizedPeriod) * 3;
        var monthlyPositions = { 'فروردین': 1, 'اردیبهشت': 2, 'خرداد': 3, 'تیر': 4, 'مرداد': 5, 'شهریور': 6, 'دی': 10, 'بهمن': 11, 'اسفند': 12 };
        return monthlyPositions[normalizedPeriod] || 0;
      }
      var rowsWithLatest = rows.map(function (series) {
        var latestYear = -Infinity, latestPeriod = -Infinity;
        var years = Object.keys(series.obs || {});
        for (var yearIndex = 0; yearIndex < years.length; yearIndex++) {
          var yearValue = Number(E.enDigits(years[yearIndex]));
          if (!isFinite(yearValue)) continue;
          var periods = Object.keys(series.obs[years[yearIndex]] || {});
          for (var periodIndex = 0; periodIndex < periods.length; periodIndex++) {
            var periodOrder = catalogPeriodOrder(periods[periodIndex]);
            if (yearValue > latestYear || (yearValue === latestYear && periodOrder > latestPeriod)) {
              latestYear = yearValue;
              latestPeriod = periodOrder;
            }
          }
        }
        return { series: series, year: latestYear, period: latestPeriod };
      });
      rowsWithLatest.sort(function (a, b) {
        if (a.year !== b.year) return b.year - a.year;
        if (a.period !== b.period) return b.period - a.period;
        var listOrder = String(a.series.list || '').localeCompare(String(b.series.list || ''), 'fa');
        if (listOrder) return listOrder;
        var codeOrder = String(a.series.code || '').localeCompare(String(b.series.code || ''), 'fa');
        if (codeOrder) return codeOrder;
        return String(a.series.kind || '').localeCompare(String(b.series.kind || ''), 'fa');
      });
      rows = rowsWithLatest.map(function (item) { return item.series; });
    } else if (sortMode === 'absolute-change' || sortMode === 'percent-change') {
      var rowsWithChange = rows.map(function (series) {
        var pair = latestObservationPairsBySeries[series.key || E.seriesKey(series.kind, series.list, series.code)];
        var change = null;
        if (pair && pair.latest && pair.previous) {
          if (sortMode === 'absolute-change') change = pair.latest.value - pair.previous.value;
          else if (pair.previous.value !== 0) change = (pair.latest.value - pair.previous.value) * 100 / pair.previous.value;
        }
        return { series: series, change: change };
      });
      rowsWithChange.sort(function (a, b) {
        var aHasChange = a.change !== null && isFinite(a.change);
        var bHasChange = b.change !== null && isFinite(b.change);
        if (aHasChange !== bHasChange) return aHasChange ? -1 : 1;
        if (aHasChange && a.change !== b.change) return b.change - a.change;
        var listOrder = String(a.series.list || '').localeCompare(String(b.series.list || ''), 'fa');
        if (listOrder) return listOrder;
        var codeOrder = String(a.series.code || '').localeCompare(String(b.series.code || ''), 'fa');
        if (codeOrder) return codeOrder;
        return String(a.series.kind || '').localeCompare(String(b.series.kind || ''), 'fa');
      });
      rows = rowsWithChange.map(function (item) { return item.series; });
    } else {
      rows.sort(function (a, b) { return a.kind === b.kind ? (a.list + a.code).localeCompare(b.list + b.code, 'fa') : (a.kind < b.kind ? -1 : 1); });
    }
    var matchCount = rows.length;
    ui.filteredCatalogKeys = rows.map(function (series) { return series.key || E.seriesKey(series.kind, series.list, series.code); });
    rows = rows.slice(0, ui.catalogExpanded ? 100 : 10);
    var html = '<table class="grid"><thead><tr><th>نوع</th><th>فهرست بها</th><th>کد فصل</th><th>عنوان فصل</th><th>بازه سال</th><th>تعداد مقدار</th><th>آخرین دوره</th><th>آخرین مقدار شاخص</th><th>تغییر مطلق نسبت به مشاهدهٔ قبل</th><th>تغییر درصدی نسبت به مشاهدهٔ قبل</th><th>فایل منبع آخرین مشاهده</th><th>مشاهدات با منبع / بدون منبع</th><th>کیفیت</th><th>دوره‌های موجود</th><th>دوره‌های مفقود</th></tr></thead><tbody>';
    for (i = 0; i < rows.length; i++) {
      var r = rows[i];
      var nObs = 0, recordedSourceCount = 0, unavailableSourceCount = 0;
      var catalogObservationYears = Object.keys(r.obs || {});
      for (var catalogYearIndex = 0; catalogYearIndex < catalogObservationYears.length; catalogYearIndex++) {
        var catalogYear = catalogObservationYears[catalogYearIndex];
        var catalogYearObservations = (r.obs || {})[catalogYear] || {};
        var catalogPeriods = Object.keys(catalogYearObservations);
        var catalogSources = r.obsSources && r.obsSources[String(catalogYear)] || {};
        nObs += catalogPeriods.length;
        for (var catalogPeriodIndex = 0; catalogPeriodIndex < catalogPeriods.length; catalogPeriodIndex++) {
          var catalogPeriod = catalogPeriods[catalogPeriodIndex];
          if (hasRecordedIndexSource(catalogSources[catalogPeriod])) recordedSourceCount++;
          else unavailableSourceCount++;
        }
      }
      var latestObservationPair = latestObservationPairsBySeries[r.key || E.seriesKey(r.kind, r.list, r.code)] || { latest: null, previous: null };
      var latestObservation = latestObservationPair.latest;
      var previousObservation = latestObservationPair.previous;
      var latestPeriodLabel = latestObservation ? String(latestObservation.year) + ' — ' + (/^[1-4]$/.test(String(latestObservation.period)) ? 'سه‌ماهه ' + latestObservation.period : latestObservation.period) : '—';
      var latestValueLabel = latestObservation ? latestObservation.value.toFixed(1) : '—';
      var hasPreviousObservation = !!latestObservation && !!previousObservation;
      var latestAbsoluteChange = hasPreviousObservation ? latestObservation.value - previousObservation.value : null;
      var latestPercentChange = hasPreviousObservation && previousObservation.value !== 0 ? latestAbsoluteChange * 100 / previousObservation.value : null;
      var latestAbsoluteChangeLabel = latestAbsoluteChange === null ? '—' : (latestAbsoluteChange > 0 ? '+' : '') + latestAbsoluteChange.toFixed(1);
      var latestPercentChangeLabel = latestPercentChange === null ? '—' : (latestPercentChange > 0 ? '+' : '') + latestPercentChange.toFixed(1) + '%';
      var latestSourceByPeriod = latestObservation && r.obsSources && r.obsSources[String(latestObservation.year)] || {};
      var latestSourceFilename = latestObservation && latestSourceByPeriod[String(latestObservation.period)];
      var latestSourceHtml = !latestObservation ? '—' : hasRecordedIndexSource(latestSourceFilename) ? esc(latestSourceFilename) : '<span class="index-source-unavailable">' + esc(SOURCE_UNAVAILABLE_LABEL) + '</span>';
      var recordedSourcePercent = nObs ? (recordedSourceCount * 100 / nObs).toFixed(1) + '%' : '—';
      var flagHtml = (r.flagText && r.flagText.length) ? r.flagText.map(function (t) { return '<span class="flag' + (t === 'صفر' ? ' err' : '') + '">' + esc(t) + '</span>'; }).join('') : '<span class="badge">سالم</span>';
      var kindLabel = r.kind === 'group' ? 'فصلی' : (r.kind === 'field' ? 'رشته‌ای' : 'کلی');
      var seriesId = r.key || E.seriesKey(r.kind, r.list, r.code);
      var selectedClass = ui.selectedSeriesKey === seriesId ? ' selected-series' : '';
      html += '<tr class="series-select-row' + selectedClass + '" data-series-key="' + esc(seriesId) + '" title="برای مشاهده مقادیر شاخص، دوبار کلیک کنید"><td>' + kindLabel + '</td><td class="txt">' + esc(r.list) + '</td><td>' + esc(r.code) + '</td><td class="txt">' + esc(r.title) + '</td><td>' + esc(seriesYears(r)) + '</td><td>' + nObs + '</td><td>' + esc(latestPeriodLabel) + '</td><td dir="ltr">' + esc(latestValueLabel) + '</td><td dir="ltr">' + esc(latestAbsoluteChangeLabel) + '</td><td dir="ltr">' + esc(latestPercentChangeLabel) + '</td><td class="txt">' + latestSourceHtml + '</td><td class="catalog-provenance-counts"><span>منبع ثبت‌شده: <b>' + recordedSourceCount + '</b></span><span>منبع ثبت‌نشده: <b>' + unavailableSourceCount + '</b></span><span>پوشش منبع: <b>' + recordedSourcePercent + '</b></span></td><td>' + flagHtml + '</td><td class="txt coverage-summary">' + esc(seriesCoverageSummary(r, false)) + '</td><td class="txt coverage-summary">' + esc(seriesCoverageSummary(r, true)) + '</td></tr>';
    }
    html += '</tbody></table>';
    $('catalog-wrap').innerHTML = html;
    var filteredCatalog = !!q || kind !== 'all' || bookmarkMode !== 'all' || sourceFileSelected || sourceUnavailableSelected || yearName !== 'all' || provenanceMode !== 'all' || qualityMode !== 'all' || minObservationCount !== null || maxObservationCount !== null || minLatestValue !== null || maxLatestValue !== null || minLatestAbsoluteChange !== null || maxLatestAbsoluteChange !== null || minLatestPercentChange !== null || maxLatestPercentChange !== null || coverageGapMode !== 'all';
    var countLabel = 'نمایش ' + rows.length + ' از ' + matchCount + (filteredCatalog ? ' نتیجهٔ منطبق' : ' سری');
    if (matchCount !== keys.length) countLabel += ' (' + keys.length + ' سری در کل)';
    countLabel += ui.catalogExpanded ? ' — حداکثر ۱۰۰ سری؛ همهٔ زیربخش‌ها باز است.' : ' — برای مشاهده، کلید کاتالوگ را باز کنید.';
    $('catalog-count').textContent = countLabel;
    var catalogBody = $('catalog-body');
    if (catalogBody) catalogBody.hidden = !ui.catalogExpanded;
    if ($('catalog-toggle')) {
      $('catalog-toggle').textContent = ui.catalogExpanded ? 'بستن ▲' : 'باز کردن ▼';
      $('catalog-toggle').setAttribute('aria-expanded', ui.catalogExpanded ? 'true' : 'false');
    }
  }

  function seriesPeriodOrder(period) {
    var order = { '1': 1, 'فروردین': 1.1, 'اردیبهشت': 1.2, 'خرداد': 1.3, '2': 2, 'تیر': 2.1, 'مرداد': 2.2, 'شهریور': 2.3, '3': 3, '4': 4, 'دی': 4.1, 'بهمن': 4.2, 'اسفند': 4.3 };
    return Object.prototype.hasOwnProperty.call(order, period) ? order[period] : 99;
  }

  function latestSeriesObservationPair(series) {
    var observationsByYear = series && series.obs || {};
    var years = Object.keys(observationsByYear);
    var observations = [];
    for (var i = 0; i < years.length; i++) {
      var year = years[i];
      var observationsByPeriod = observationsByYear[year] || {};
      var periods = Object.keys(observationsByPeriod);
      for (var j = 0; j < periods.length; j++) {
        var period = periods[j];
        observations.push({ year: year, period: period, value: Number(observationsByPeriod[period]) / 10 });
      }
    }
    observations.sort(function (a, b) {
      var aYearOrder = Number(E.enDigits(String(a.year))), bYearOrder = Number(E.enDigits(String(b.year)));
      if (!isFinite(aYearOrder)) aYearOrder = -Infinity;
      if (!isFinite(bYearOrder)) bYearOrder = -Infinity;
      if (aYearOrder !== bYearOrder) return aYearOrder - bYearOrder;
      var periodOrderDifference = seriesPeriodOrder(a.period) - seriesPeriodOrder(b.period);
      if (periodOrderDifference) return periodOrderDifference;
      return a.period.localeCompare(b.period, 'fa');
    });
    var latestIndex = observations.length - 1;
    return {
      latest: latestIndex >= 0 ? observations[latestIndex] : null,
      previous: latestIndex > 0 ? observations[latestIndex - 1] : null
    };
  }

  function coveragePeriodsLabel(row, available) {
    var quarters = available ? row.quarterlyAvailable : row.quarterlyMissing;
    var months = available ? row.monthlyAvailable : row.monthlyMissing;
    var labels = quarters.map(function (quarter) { return 'سه‌ماهه ' + quarter; });
    for (var i = 0; i < months.length; i++) labels.push('ماه مستقل ' + months[i]);
    return labels.length ? labels.join('، ') : '—';
  }

  function seriesCoverageSummary(series, missingOnly) {
    var coverage = E.seriesCoverage(series), parts = [];
    for (var i = 0; i < coverage.length; i++) {
      var periods = coveragePeriodsLabel(coverage[i], !missingOnly);
      if (missingOnly && periods === '—') continue;
      parts.push(coverage[i].year + ': ' + periods);
    }
    return parts.length ? parts.join('؛ ') : (missingOnly ? 'بدون فاصله' : '—');
  }

  function seriesDisplayName(series) {
    if (!series) return '';
    var parts = [];
    if (series.list && series.list !== '*') parts.push(series.list);
    if (series.code && series.code !== '*') parts.push(series.code);
    if (series.title) parts.push(series.title);
    return parts.join(' — ') || (series.kind === 'field' ? 'رشته‌ای' : (series.kind === 'group' ? 'سری فصلی' : 'شاخص کلی'));
  }

  function seriesObservationRows(series) {
    var observations = [];
    var years = Object.keys(series.obs || {}).sort(function (a, b) { return Number(a) - Number(b); });
    for (var i = 0; i < years.length; i++) {
      var periods = Object.keys(series.obs[years[i]] || {}).sort(function (a, b) {
        return seriesPeriodOrder(a) - seriesPeriodOrder(b) || a.localeCompare(b, 'fa');
      });
      var sourceByYear = series.obsSources && series.obsSources[String(years[i])];
      for (var j = 0; j < periods.length; j++) {
        var period = periods[j];
        var sourceName = sourceByYear && sourceByYear[period];
        var sourceRecorded = hasRecordedIndexSource(sourceName);
        observations.push({ year: years[i], period: period, value: Number(series.obs[years[i]][period]) / 10, source: sourceRecorded ? sourceName : SOURCE_UNAVAILABLE_LABEL, sourceRecorded: sourceRecorded });
      }
    }
    return observations;
  }

  function seriesObservationStatisticsHtml(observations) {
    if (!observations.length) return '<div class="hint">برای این سری مشاهده‌ای ثبت نشده است.</div>';
    var first = observations[0], latest = observations[observations.length - 1];
    var minimum = Number(observations[0].value), maximum = Number(observations[0].value), total = 0;
    for (var i = 0; i < observations.length; i++) {
      var value = Number(observations[i].value);
      if (value < minimum) minimum = value;
      if (value > maximum) maximum = value;
      total += value;
    }
    function periodLabel(observation) {
      return String(observation.year) + ' — ' + (/^[1-4]$/.test(String(observation.period)) ? 'سه‌ماهه ' + observation.period : 'ماه مستقل ' + observation.period);
    }
    var html = '<div class="series-statistics series-statistics-content"><div class="stats-grid series-index-statistics">';
    html += '<div class="stat"><b>' + observations.length + '</b><span>تعداد مشاهده</span></div>';
    html += '<div class="stat"><b dir="ltr">' + first.value.toFixed(1) + '</b><span>اولین مشاهده — ' + esc(periodLabel(first)) + '</span></div>';
    html += '<div class="stat"><b dir="ltr">' + latest.value.toFixed(1) + '</b><span>آخرین مشاهده — ' + esc(periodLabel(latest)) + '</span></div>';
    html += '<div class="stat"><b dir="ltr">' + minimum.toFixed(1) + '</b><span>کمینه</span></div>';
    html += '<div class="stat"><b dir="ltr">' + maximum.toFixed(1) + '</b><span>بیشینه</span></div>';
    html += '<div class="stat"><b dir="ltr">' + (total / observations.length).toFixed(1) + '</b><span>میانگین</span></div>';
    return html + '</div></div>';
  }

  function normalizeSeriesChangeHistorySearch(value) {
    return E.enDigits(E.norm(value || '')).toLowerCase();
  }

  function updateSeriesChangeHistorySearch(section) {
    var input = section && section.querySelector('[data-series-change-history-search]');
    if (!input) return;
    seriesChangeHistorySearch = input.value;
    var query = normalizeSeriesChangeHistorySearch(seriesChangeHistorySearch);
    var rows = section.querySelectorAll('[data-change-history-row]');
    var visibleCount = 0;
    for (var i = 0; i < rows.length; i++) {
      var matches = !query || (rows[i].getAttribute('data-search-text') || '').indexOf(query) >= 0;
      rows[i].hidden = !matches;
      if (matches) visibleCount++;
    }
    var count = section.querySelector('[data-series-change-history-count]');
    if (count) count.textContent = 'نمایش ' + visibleCount + ' از ' + rows.length + ' مشاهده';
    var clearButton = section.querySelector('[data-series-change-history-clear]');
    if (clearButton) clearButton.disabled = !query;
    var emptyMessage = section.querySelector('[data-series-change-history-empty]');
    if (emptyMessage) emptyMessage.hidden = visibleCount > 0;
  }

  function seriesChangeHistoryTableHtml(observations) {
    var previousUnavailable = 'مشاهدهٔ قبلی در دسترس نیست';
    var zeroBasePercentageUnavailable = 'درصد ناموجود؛ مقدار قبلی صفر';
    var query = normalizeSeriesChangeHistorySearch(seriesChangeHistorySearch);
    function periodLabel(observation) {
      return /^[1-4]$/.test(String(observation.period)) ? 'سه‌ماهه ' + observation.period : String(observation.period);
    }
    function sourceLabel(observation) {
      return observation && observation.sourceRecorded && hasRecordedIndexSource(observation.source) ? observation.source : SOURCE_UNAVAILABLE_LABEL;
    }
    var sectionHtml = '<div class="series-change-history"><div class="hint">بر اساس همهٔ مشاهدات سری؛ مستقل از فیلترها، محدودیت ردیف‌های جدول و بازهٔ نمودار.</div>';
    if (!observations.length) return sectionHtml + '<div class="hint">برای این سری مشاهده‌ای ثبت نشده است.</div></div>';
    var rows = [];
    for (var i = 0; i < observations.length; i++) {
      var previous = i > 0 ? observations[i - 1] : null;
      var current = observations[i];
      var absoluteChange = previous ? Number(current.value) - Number(previous.value) : null;
      var percentageChange = !previous || Number(previous.value) === 0 ? null : absoluteChange * 100 / Number(previous.value);
      rows.push({ previous: previous, current: current, absoluteChange: absoluteChange, percentageChange: percentageChange, chronologyIndex: i });
    }
    var sortMode = seriesChangeHistorySort;
    rows.sort(function (a, b) {
      var order = 0;
      if (sortMode === 'absolute-desc') {
        order = b.absoluteChange - a.absoluteChange;
      } else if (sortMode === 'percentage-desc') {
        if (a.percentageChange === null && b.percentageChange !== null) return 1;
        if (a.percentageChange !== null && b.percentageChange === null) return -1;
        if (a.percentageChange !== null && b.percentageChange !== null) order = b.percentageChange - a.percentageChange;
      }
      return order || a.chronologyIndex - b.chronologyIndex;
    });
    var rowsHtml = '', matchingCount = 0;
    for (var rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      var row = rows[rowIndex];
      var previous = row.previous;
      var current = row.current;
      var absoluteChangeLabel = row.absoluteChange === null ? previousUnavailable : (row.absoluteChange > 0 ? '+' : '') + row.absoluteChange.toFixed(1);
      var percentageChangeLabel = row.percentageChange === null ? (!previous ? previousUnavailable : zeroBasePercentageUnavailable) : row.percentageChange.toFixed(1) + '%';
      var searchParts = previous ? [previous.year, previous.period, periodLabel(previous), previous.value, Number(previous.value).toFixed(1), sourceLabel(previous)] : [previousUnavailable];
      searchParts = searchParts.concat([current.year, current.period, periodLabel(current), current.value, Number(current.value).toFixed(1), sourceLabel(current)]);
      var searchText = normalizeSeriesChangeHistorySearch(searchParts.join(' '));
      var matchesSearch = !query || searchText.indexOf(query) >= 0;
      if (matchesSearch) matchingCount++;
      rowsHtml += '<tr data-change-history-row data-search-text="' + esc(searchText) + '"' + (matchesSearch ? '' : ' hidden') + '>';
      rowsHtml += '<td>' + esc(previous ? previous.year : previousUnavailable) + '</td>';
      rowsHtml += '<td>' + esc(previous ? periodLabel(previous) : previousUnavailable) + '</td>';
      rowsHtml += '<td dir="ltr">' + esc(previous ? Number(previous.value).toFixed(1) : previousUnavailable) + '</td>';
      rowsHtml += '<td class="txt">' + esc(previous ? sourceLabel(previous) : previousUnavailable) + '</td>';
      rowsHtml += '<td>' + esc(current.year) + '</td><td>' + esc(periodLabel(current)) + '</td>';
      rowsHtml += '<td dir="ltr">' + esc(Number(current.value).toFixed(1)) + '</td>';
      rowsHtml += '<td class="txt">' + esc(sourceLabel(current)) + '</td>';
      rowsHtml += '<td dir="ltr">' + esc(absoluteChangeLabel) + '</td><td dir="ltr">' + esc(percentageChangeLabel) + '</td>';
      rowsHtml += '</tr>';
    }
    var html = sectionHtml;
    html += '<div class="series-change-history-controls noprint"><label for="series-change-history-search">جست‌وجوی تاریخچه تغییر<input id="series-change-history-search" class="input" type="search" data-series-change-history-search aria-label="جست‌وجوی تاریخچه تغییر بر اساس سال، دوره، مقدار یا فایل منبع" placeholder="سال، دوره، مقدار یا فایل منبع..." value="' + esc(seriesChangeHistorySearch) + '"></label>';
    html += '<button type="button" class="btn tiny" data-series-change-history-clear' + (query ? '' : ' disabled') + '>نمایش همه</button>';
    html += '<label data-history-sort-control for="series-change-history-sort">مرتب‌سازی تاریخچه<select id="series-change-history-sort" class="input" data-series-change-history-sort aria-label="مرتب‌سازی ردیف‌های تاریخچه تغییر">';
    html += '<option value="chronological"' + (sortMode === 'chronological' ? ' selected' : '') + '>ترتیب زمانی</option>';
    html += '<option value="absolute-desc"' + (sortMode === 'absolute-desc' ? ' selected' : '') + '>تغییر مطلق: نزولی</option>';
    html += '<option value="percentage-desc"' + (sortMode === 'percentage-desc' ? ' selected' : '') + '>تغییر درصدی: نزولی</option></select></label>';
    html += '<span class="hint" data-series-change-history-count>نمایش ' + matchingCount + ' از ' + observations.length + ' مشاهده</span></div>';
    html += '<div class="hint" data-series-change-history-empty' + (matchingCount ? ' hidden' : '') + '>ردیفی با این جست‌وجو پیدا نشد.</div>';
    html += '<div class="table-wrap"><table class="grid"><thead><tr><th>سال مشاهده قبلی</th><th>دوره مشاهده قبلی</th><th>مقدار شاخص قبلی</th><th>فایل منبع قبلی</th><th>سال مشاهده فعلی</th><th>دوره مشاهده فعلی</th><th>مقدار شاخص فعلی</th><th>فایل منبع فعلی</th><th>تغییر مطلق</th><th>تغییر درصدی</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div></div>';
    return html;
  }

  function compatibleSeriesKeys(series) {
    return Object.keys(state.catalog.series || {}).filter(function (key) {
      var candidate = state.catalog.series[key];
      return key !== ui.selectedSeriesKey && candidate && candidate.kind === series.kind && candidate.list === series.list;
    }).sort(function (a, b) {
      var left = state.catalog.series[a], right = state.catalog.series[b];
      return String(left.code || '').localeCompare(String(right.code || ''), 'fa') || String(left.title || '').localeCompare(String(right.title || ''), 'fa');
    });
  }

  function seriesObservationChartHtml(observations, series, comparisonObservations, comparisonSeries, yearRange, yearOptions) {
    var monthNumbers = { 'فروردین': 1, 'اردیبهشت': 2, 'خرداد': 3, 'تیر': 4, 'مرداد': 5, 'شهریور': 6, 'دی': 10, 'بهمن': 11, 'اسفند': 12 };
    var startYear = Number(yearRange.start), endYear = Number(yearRange.end);
    function pointsFor(rows) {
      var points = { quarterly: [], monthly: [] };
      (rows || []).forEach(function (row) {
        var year = Number(row.year), period = String(row.period);
        if (!isFinite(year) || year < startYear || year > endYear) return;
        if (/^[1-4]$/.test(period)) {
          var quarter = Number(period);
          points.quarterly.push({ year: year, period: period, ordinal: year * 4 + quarter - 1, xMonth: year * 12 + (quarter - 1) * 3 + 1.5, value: row.value, label: 'سه‌ماهه ' + period });
        } else if (Object.prototype.hasOwnProperty.call(monthNumbers, period)) {
          var month = monthNumbers[period];
          points.monthly.push({ year: year, period: period, ordinal: year * 12 + month - 1, xMonth: year * 12 + month - 0.5, value: row.value, label: 'ماه مستقل ' + period });
        }
      });
      points.quarterly.sort(function (a, b) { return a.ordinal - b.ordinal; });
      points.monthly.sort(function (a, b) { return a.ordinal - b.ordinal; });
      return points;
    }
    var datasets = [{ key: 'primary', label: seriesDisplayName(series), points: pointsFor(observations) }];
    if (comparisonSeries) datasets.push({ key: 'secondary', label: seriesDisplayName(comparisonSeries), points: pointsFor(comparisonObservations) });
    var allPoints = [], hasQuarterly = false, hasMonthly = false;
    datasets.forEach(function (dataset) {
      allPoints = allPoints.concat(dataset.points.quarterly, dataset.points.monthly);
      if (dataset.points.quarterly.length) hasQuarterly = true;
      if (dataset.points.monthly.length) hasMonthly = true;
    });
    var heading = comparisonSeries ? 'مقایسه روند دو سری شاخص' : 'نمودار تغییرات شاخص سری منتخب';
    function yearOptionsHtml(selectedYear) {
      return yearOptions.map(function (year) {
        return '<option value="' + esc(year) + '"' + (String(year) === String(selectedYear) ? ' selected' : '') + '>' + esc(year) + '</option>';
      }).join('');
    }
    var chartHeader = '<div class="series-chart-heading-row"><h3>' + esc(heading) + '</h3><div class="series-chart-actions"><div class="series-chart-year-filters">';
    chartHeader += '<label>از سال<select class="input small" data-series-chart-year="start" aria-label="سال آغاز نمودار">' + yearOptionsHtml(yearRange.start) + '</select></label>';
    chartHeader += '<label>تا سال<select class="input small" data-series-chart-year="end" aria-label="سال پایان نمودار">' + yearOptionsHtml(yearRange.end) + '</select></label></div>';
    chartHeader += '<button type="button" id="btn-save-series-chart" class="btn tiny"' + (allPoints.length ? '' : ' disabled') + '>ذخیره نمودار PNG</button></div></div>';
    if (!allPoints.length) return '<div class="series-observation-chart">' + chartHeader + '<div class="hint">در بازهٔ انتخاب‌شده مشاهده‌ای برای نمودار وجود ندارد.</div></div>';
    var minValue = allPoints[0].value, maxValue = allPoints[0].value;
    for (var i = 1; i < allPoints.length; i++) {
      if (allPoints[i].value < minValue) minValue = allPoints[i].value;
      if (allPoints[i].value > maxValue) maxValue = allPoints[i].value;
    }
    var width = Math.max(680, (endYear - startYear + 1) * 150 + 100), height = 280;
    var left = 78, right = width - 28, top = 24, bottom = 224;
    var xStart = startYear * 12, xEnd = (endYear + 1) * 12;
    var xFor = function (point) { return left + (point.xMonth - xStart) / (xEnd - xStart) * (right - left); };
    var range = maxValue - minValue;
    var padding = range === 0 ? Math.max(Math.abs(maxValue) * 0.1, 1) : range * 0.1;
    var yMin = minValue - padding, yMax = maxValue + padding;
    var yFor = function (value) { return bottom - (value - yMin) / (yMax - yMin) * (bottom - top); };
    var accessibleLabel = comparisonSeries ? 'مقایسه زمانی ' + datasets[0].label + ' و ' + datasets[1].label : 'نمودار زمانی ' + datasets[0].label;
    var html = '<div class="series-observation-chart">' + chartHeader + '<div class="series-chart-legend">';
    datasets.forEach(function (dataset, index) {
      html += '<span><i class="series-chart-series-key ' + dataset.key + '"></i>' + (index === 0 ? 'سری منتخب: ' : 'سری دوم: ') + esc(dataset.label) + '</span>';
    });
    if (hasQuarterly) html += '<span><i class="series-chart-marker quarterly"></i>نشانگر دایره: سه‌ماهه رسمی</span>';
    if (hasMonthly) html += '<span><i class="series-chart-marker monthly"></i>نشانگر مربع: ماه مستقل</span>';
    html += '</div><div class="series-chart-scroll"><svg class="series-chart-svg" viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height + '" role="img" aria-label="' + esc(accessibleLabel) + '">';
    html += '<title>' + esc(heading) + '</title><desc>سری‌ها بر اساس دوره‌های یکسان روی محور زمان هم‌تراز شده‌اند و خط‌ها در دوره‌های مفقود قطع می‌شوند.</desc>';
    for (var tickIndex = 0; tickIndex <= 4; tickIndex++) {
      var tick = yMax - (yMax - yMin) * tickIndex / 4;
      var tickY = top + (bottom - top) * tickIndex / 4;
      html += '<line class="series-chart-gridline" x1="' + left + '" y1="' + tickY + '" x2="' + right + '" y2="' + tickY + '"></line>';
      html += '<text class="series-chart-axis-value" x="' + (left - 10) + '" y="' + (tickY + 4) + '" text-anchor="end" direction="ltr">' + tick.toFixed(1) + '</text>';
    }
    for (var year = startYear; year <= endYear; year++) {
      var yearX = left + (year * 12 - xStart) / (xEnd - xStart) * (right - left);
      html += '<line class="series-chart-yearline" x1="' + yearX + '" y1="' + top + '" x2="' + yearX + '" y2="' + bottom + '"></line>';
      html += '<text class="series-chart-year" x="' + (yearX + 4) + '" y="' + (bottom + 22) + '" text-anchor="start" direction="ltr">' + year + '</text>';
    }
    function appendLines(points, step, cssClass) {
      var run = [];
      function flush() {
        if (run.length > 1) {
          html += '<polyline class="' + cssClass + '" points="' + run.map(function (point) { return xFor(point) + ',' + yFor(point.value); }).join(' ') + '"></polyline>';
        }
        run = [];
      }
      for (var pointIndex = 0; pointIndex < points.length; pointIndex++) {
        if (run.length && points[pointIndex].ordinal !== run[run.length - 1].ordinal + step) flush();
        run.push(points[pointIndex]);
      }
      flush();
    }
    datasets.forEach(function (dataset) {
      appendLines(dataset.points.quarterly, 1, 'series-chart-' + dataset.key + '-quarterly-line');
      appendLines(dataset.points.monthly, 1, 'series-chart-' + dataset.key + '-monthly-line');
      dataset.points.quarterly.forEach(function (point) {
        var x = xFor(point), y = yFor(point.value);
        html += '<circle class="series-chart-' + dataset.key + '-quarterly-point" cx="' + x + '" cy="' + y + '" r="4"><title>' + esc(dataset.label) + ' — ' + point.year + ' — ' + esc(point.label) + ': ' + point.value.toFixed(1) + '</title></circle>';
      });
      dataset.points.monthly.forEach(function (point) {
        var x = xFor(point), y = yFor(point.value);
        html += '<rect class="series-chart-' + dataset.key + '-monthly-point" x="' + (x - 3.5) + '" y="' + (y - 3.5) + '" width="7" height="7"><title>' + esc(dataset.label) + ' — ' + point.year + ' — ' + esc(point.label) + ': ' + point.value.toFixed(1) + '</title></rect>';
      });
    });
    html += '</svg></div></div>';
    return html;
  }

  function seriesObservationChangeChartHtml(observations, series, comparisonObservations, comparisonSeries, yearRange, selectedMode, selectedChangeMin, selectedChangeMax) {
    var monthNumbers = { 'فروردین': 1, 'اردیبهشت': 2, 'خرداد': 3, 'تیر': 4, 'مرداد': 5, 'شهریور': 6, 'دی': 10, 'بهمن': 11, 'اسفند': 12 };
    var startYear = Number(yearRange.start), endYear = Number(yearRange.end);
    var mode = selectedMode === 'percentage' ? 'percentage' : 'absolute';
    var percentageMode = mode === 'percentage';
    var minChangeText = E.enDigits(String(selectedChangeMin == null ? '' : selectedChangeMin)).trim();
    var maxChangeText = E.enDigits(String(selectedChangeMax == null ? '' : selectedChangeMax)).trim();
    var minChange = minChangeText === '' ? null : Number(minChangeText);
    var maxChange = maxChangeText === '' ? null : Number(maxChangeText);
    if (minChange !== null && !isFinite(minChange)) minChange = null;
    if (maxChange !== null && !isFinite(maxChange)) maxChange = null;
    var hasChangeBounds = minChange !== null || maxChange !== null;
    function changesFor(rows) {
      var changes = { quarterly: [], monthly: [] };
      rows = rows || [];
      for (var i = 1; i < rows.length; i++) {
        var previous = rows[i - 1], current = rows[i];
        var year = Number(current.year), period = String(current.period);
        if (!isFinite(year) || year < startYear || year > endYear) continue;
        var previousValue = Number(previous.value), currentValue = Number(current.value);
        if (!isFinite(previousValue) || !isFinite(currentValue)) continue;
        var absoluteChange = currentValue - previousValue;
        if (minChange !== null && absoluteChange < minChange) continue;
        if (maxChange !== null && absoluteChange > maxChange) continue;
        var unavailable = percentageMode && previousValue === 0;
        var change = unavailable ? null : (percentageMode ? absoluteChange / previousValue * 100 : absoluteChange);
        var previousSource = previous.sourceRecorded && hasRecordedIndexSource(previous.source) ? previous.source : SOURCE_UNAVAILABLE_LABEL;
        var currentSource = current.sourceRecorded && hasRecordedIndexSource(current.source) ? current.source : SOURCE_UNAVAILABLE_LABEL;
        var point;
        if (/^[1-4]$/.test(period)) {
          var quarter = Number(period);
          point = {
            year: year, period: period, ordinal: year * 4 + quarter - 1,
            xMonth: year * 12 + (quarter - 1) * 3 + 1.5, value: change, absoluteChange: absoluteChange, unavailable: unavailable,
            label: 'سه‌ماهه ' + period, previousYear: previous.year, previousValue: previousValue, currentValue: currentValue,
            previousSource: previousSource, currentSource: currentSource,
            previousLabel: /^[1-4]$/.test(String(previous.period)) ? 'سه‌ماهه ' + previous.period : 'ماه مستقل ' + previous.period
          };
          changes.quarterly.push(point);
        } else if (Object.prototype.hasOwnProperty.call(monthNumbers, period)) {
          var month = monthNumbers[period];
          point = {
            year: year, period: period, ordinal: year * 12 + month - 1,
            xMonth: year * 12 + month - 0.5, value: change, absoluteChange: absoluteChange, unavailable: unavailable,
            label: 'ماه مستقل ' + period, previousYear: previous.year, previousValue: previousValue, currentValue: currentValue,
            previousSource: previousSource, currentSource: currentSource,
            previousLabel: /^[1-4]$/.test(String(previous.period)) ? 'سه‌ماهه ' + previous.period : 'ماه مستقل ' + previous.period
          };
          changes.monthly.push(point);
        }
      }
      changes.quarterly.sort(function (a, b) { return a.ordinal - b.ordinal; });
      changes.monthly.sort(function (a, b) { return a.ordinal - b.ordinal; });
      changes.all = changes.quarterly.concat(changes.monthly);
      changes.plottedQuarterly = changes.quarterly.filter(function (point) { return !point.unavailable; });
      changes.plottedMonthly = changes.monthly.filter(function (point) { return !point.unavailable; });
      changes.unavailable = changes.all.filter(function (point) { return point.unavailable; });
      return changes;
    }
    var datasets = [{ key: 'primary', label: seriesDisplayName(series), changes: changesFor(observations) }];
    if (comparisonSeries) datasets.push({ key: 'secondary', label: seriesDisplayName(comparisonSeries), changes: changesFor(comparisonObservations) });
    var allPoints = [];
    datasets.forEach(function (dataset) { allPoints = allPoints.concat(dataset.changes.all); });
    var heading = percentageMode ? 'تغییر درصدی میان مشاهدات پی‌درپی سری منتخب' : 'تغییر مطلق میان مشاهدات پی‌درپی سری منتخب';
    var modeOptions = '<option value="absolute"' + (!percentageMode ? ' selected' : '') + '>مطلق</option><option value="percentage"' + (percentageMode ? ' selected' : '') + '>درصدی</option>';
    var changeFiltersHtml = '<div class="series-change-absolute-filters">' +
      '<label>حداقل تغییر مطلق<input class="input small" type="number" step="any" data-series-change-absolute-bound="min" aria-label="حداقل تغییر مطلق" value="' + esc(selectedChangeMin == null ? '' : selectedChangeMin) + '"></label>' +
      '<label>حداکثر تغییر مطلق<input class="input small" type="number" step="any" data-series-change-absolute-bound="max" aria-label="حداکثر تغییر مطلق" value="' + esc(selectedChangeMax == null ? '' : selectedChangeMax) + '"></label></div>';
    var chartHeader = '<div class="series-chart-heading-row"><h3>' + esc(heading) + '</h3><div class="series-chart-actions"><div class="series-change-mode-control"><label>نوع تغییر<select class="input small" data-series-change-mode aria-label="نوع تغییر نمودار">' + modeOptions + '</select></label></div>' + changeFiltersHtml + '<button type="button" id="btn-save-series-change-chart" class="btn tiny" aria-label="ذخیره نمودار تغییر به صورت PNG"' + (allPoints.length ? '' : ' disabled') + '>ذخیره نمودار تغییر (PNG)</button></div></div>';
    if (!allPoints.length) {
      var emptyHint = hasChangeBounds ? 'در بازهٔ سال و محدودهٔ تغییر مطلق انتخاب‌شده، مشاهده‌ای برای نمودار پیدا نشد.' : 'در بازهٔ انتخاب‌شده، برای نمایش تغییر دست‌کم دو مشاهده لازم است.';
      return '<div class="series-observation-chart series-change-chart">' + chartHeader + '<div class="hint">' + emptyHint + '</div></div>';
    }
    var plottedPoints = [];
    datasets.forEach(function (dataset) { plottedPoints = plottedPoints.concat(dataset.changes.plottedQuarterly, dataset.changes.plottedMonthly); });
    var minValue = 0, maxValue = 0;
    for (var valueIndex = 0; valueIndex < plottedPoints.length; valueIndex++) {
      if (plottedPoints[valueIndex].value < minValue) minValue = plottedPoints[valueIndex].value;
      if (plottedPoints[valueIndex].value > maxValue) maxValue = plottedPoints[valueIndex].value;
    }
    var width = Math.max(680, (endYear - startYear + 1) * 150 + 100), height = 280;
    var left = 78, right = width - 28, top = 24, bottom = 224;
    var xStart = startYear * 12, xEnd = (endYear + 1) * 12;
    var xFor = function (point) { return left + (point.xMonth - xStart) / (xEnd - xStart) * (right - left); };
    var range = maxValue - minValue;
    var padding = range === 0 ? Math.max(Math.abs(maxValue) * 0.1, 1) : range * 0.1;
    var yMin = Math.min(0, minValue - padding), yMax = Math.max(0, maxValue + padding);
    var yFor = function (value) { return bottom - (value - yMin) / (yMax - yMin) * (bottom - top); };
    var hasQuarterly = false, hasMonthly = false, hasUnavailablePercent = false;
    var html = '<div class="series-observation-chart series-change-chart">' + chartHeader + '<div class="series-chart-legend">';
    datasets.forEach(function (dataset) {
      if (!dataset.changes.all.length) return;
      html += '<span><i class="series-chart-series-key' + (dataset.key === 'secondary' ? ' secondary' : '') + '"></i>' + (dataset.key === 'primary' ? 'سری منتخب: ' : 'سری دوم: ') + esc(dataset.label) + '</span>';
      if (dataset.changes.quarterly.length) hasQuarterly = true;
      if (dataset.changes.monthly.length) hasMonthly = true;
      if (dataset.changes.unavailable.length) hasUnavailablePercent = true;
    });
    if (hasQuarterly) html += '<span><i class="series-chart-marker quarterly"></i>نشانگر دایره: تغییر سه‌ماهه رسمی</span>';
    if (hasMonthly) html += '<span><i class="series-chart-marker monthly"></i>نشانگر مربع: تغییر ماه مستقل</span>';
    html += '<span><i class="series-chart-zero-key"></i>' + (percentageMode ? 'صفر درصد' : 'تغییر صفر') + '</span>';
    if (hasUnavailablePercent) html += '<span><i class="series-chart-unavailable-key">×</i>درصد ناموجود؛ مقدار قبلی صفر</span>';
    html += '</div>';
    html += '<div class="series-chart-scroll"><svg class="series-chart-svg" viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height + '" role="img" aria-label="' + esc(heading) + '">';
    html += '<title>' + esc(heading) + '</title><desc>' + (percentageMode ? 'هر نقطه درصد تغییر نسبت به مشاهدهٔ پی‌درپی قبلی را نشان می‌دهد؛ وقتی مقدار قبلی صفر است، درصد ناموجود در خط مبنا مشخص می‌شود.' : 'هر نقطه تفاوت شاخص میان دو مشاهدهٔ پی‌درپی بارگذاری‌شده را نشان می‌دهد.') + ' سری‌ها بر اساس دوره روی محور مشترک قرار می‌گیرند و خطوط در فاصله‌های پوشش مفقود قطع می‌شوند.</desc>';
    for (var tickIndex = 0; tickIndex <= 4; tickIndex++) {
      var tick = yMax - (yMax - yMin) * tickIndex / 4;
      var tickY = top + (bottom - top) * tickIndex / 4;
      html += '<line class="series-chart-gridline" x1="' + left + '" y1="' + tickY + '" x2="' + right + '" y2="' + tickY + '"></line>';
      html += '<text class="series-chart-axis-value" x="' + (left - 10) + '" y="' + (tickY + 4) + '" text-anchor="end" direction="ltr">' + tick.toFixed(1) + (percentageMode ? '%' : '') + '</text>';
    }
    var zeroY = yFor(0);
    html += '<line class="series-chart-zero-line" x1="' + left + '" y1="' + zeroY + '" x2="' + right + '" y2="' + zeroY + '"></line>';
    for (var chartYear = startYear; chartYear <= endYear; chartYear++) {
      var yearX = left + (chartYear * 12 - xStart) / (xEnd - xStart) * (right - left);
      html += '<line class="series-chart-yearline" x1="' + yearX + '" y1="' + top + '" x2="' + yearX + '" y2="' + bottom + '"></line>';
      html += '<text class="series-chart-year" x="' + (yearX + 4) + '" y="' + (bottom + 22) + '" text-anchor="start" direction="ltr">' + chartYear + '</text>';
    }
    function appendChangeLines(points, step, className) {
      var run = [];
      function flush() {
        if (run.length > 1) html += '<polyline class="' + className + '" points="' + run.map(function (point) { return xFor(point) + ',' + yFor(point.value); }).join(' ') + '"></polyline>';
        run = [];
      }
      for (var pointIndex = 0; pointIndex < points.length; pointIndex++) {
        if (run.length && points[pointIndex].ordinal !== run[run.length - 1].ordinal + step) flush();
        run.push(points[pointIndex]);
      }
      flush();
    }
    function changePointTitle(dataset, point) {
      var title = dataset.label + ' — مشاهدهٔ قبلی: ' + point.previousYear + ' — ' + point.previousLabel + '؛ شاخص: ' + point.previousValue.toFixed(1) + '؛ منبع: ' + point.previousSource +
        ' — مشاهدهٔ فعلی: ' + point.year + ' — ' + point.label + '؛ شاخص: ' + point.currentValue.toFixed(1) + '؛ منبع: ' + point.currentSource;
      if (percentageMode && point.unavailable) title += '؛ درصد تغییر ناموجود؛ مقدار قبلی صفر';
      else if (percentageMode) title += '؛ درصد تغییر: ' + point.value.toFixed(1) + '%';
      else {
        title += '؛ تغییر مطلق: ' + point.absoluteChange.toFixed(1);
        if (point.previousValue === 0) title += '؛ درصد تغییر ناموجود؛ مقدار قبلی صفر';
      }
      return title;
    }
    datasets.forEach(function (dataset) {
      var changes = dataset.changes;
      appendChangeLines(changes.plottedQuarterly, 1, 'series-chart-' + dataset.key + '-quarterly-line');
      appendChangeLines(changes.plottedMonthly, 1, 'series-chart-' + dataset.key + '-monthly-line');
      changes.plottedQuarterly.forEach(function (point) {
        var title = changePointTitle(dataset, point);
        html += '<circle class="series-chart-' + dataset.key + '-quarterly-point" cx="' + xFor(point) + '" cy="' + yFor(point.value) + '" r="4"><title>' + esc(title) + '</title></circle>';
      });
      changes.plottedMonthly.forEach(function (point) {
        var title = changePointTitle(dataset, point);
        html += '<rect class="series-chart-' + dataset.key + '-monthly-point" x="' + (xFor(point) - 3.5) + '" y="' + (yFor(point.value) - 3.5) + '" width="7" height="7"><title>' + esc(title) + '</title></rect>';
      });
      changes.unavailable.forEach(function (point) {
        var x = xFor(point), y = zeroY;
        var title = changePointTitle(dataset, point);
        if (/^[1-4]$/.test(point.period)) {
          html += '<circle class="series-chart-unavailable-point ' + dataset.key + ' quarterly" cx="' + x + '" cy="' + y + '" r="5"><title>' + esc(title) + '</title></circle>';
        } else {
          html += '<rect class="series-chart-unavailable-point ' + dataset.key + ' monthly" x="' + (x - 4.5) + '" y="' + (y - 4.5) + '" width="9" height="9"><title>' + esc(title) + '</title></rect>';
        }
        html += '<path class="series-chart-unavailable-cross ' + dataset.key + '" d="M ' + (x - 2) + ' ' + (y - 2) + ' L ' + (x + 2) + ' ' + (y + 2) + ' M ' + (x + 2) + ' ' + (y - 2) + ' L ' + (x - 2) + ' ' + (y + 2) + '"></path>';
      });
    });
    html += '</svg></div></div>';
    return html;
  }

  function seriesCollapsibleSectionHtml(key, title, bodyHtml, extraClass) {
    var open = ui.seriesSectionOpen[key] !== false;
    return '<section class="series-collapsible' + (open ? '' : ' collapsed') + (extraClass ? ' ' + extraClass : '') + '" data-series-section="' + esc(key) + '">' +
      '<div class="series-collapsible-bar"><h3>' + esc(title) + '</h3><button type="button" class="btn tiny series-collapsible-toggle" data-series-section-toggle="' + esc(key) + '" aria-expanded="' + (open ? 'true' : 'false') + '">' + (open ? 'بستن ▲' : 'باز کردن ▼') + '</button></div>' +
      '<div class="series-collapsible-body"' + (open ? '' : ' hidden') + '>' + bodyHtml + '</div></section>';
  }

  function renderSeriesDetails() {
    var wrap = $('series-detail-wrap');
    var historyBox = $('series-change-history-section');
    var statisticsBox = $('series-detail-statistics');
    var provenanceBox = $('series-detail-provenance');
    var coverageBox = $('series-detail-coverage');
    var chartBox = $('series-detail-chart');
    var changeChartBox = $('series-detail-change-chart');
    var filtersRow = $('series-observation-filters');
    var meta = $('series-detail-meta');
    var search = $('series-detail-search');
    var yearStartFilter = $('series-detail-year-start');
    var yearEndFilter = $('series-detail-year-end');
    var valueMinFilter = $('series-detail-value-min');
    var valueMaxFilter = $('series-detail-value-max');
    var sourceFilter = $('series-detail-source-filter');
    var publicationFilter = $('series-detail-publication-filter');
    var detailSort = $('series-detail-sort');
    var exportButton = $('series-detail-export');
    var bookmarkButton = $('series-bookmark-toggle');
    var printButton = $('series-print');
    var pdfButton = $('series-pdf');
    var changeHistoryExportButton = $('series-change-history-export');
    var comparisonChangeHistoryExportButton = $('series-comparison-change-history-export');
    var alignedChangeExportButton = $('series-aligned-change-export');
    var comparisonExportButton = $('series-comparison-export');
    var comparisonControl = $('series-comparison-control');
    var count = $('series-detail-count');
    var series = ui.selectedSeriesKey && state.catalog.series && state.catalog.series[ui.selectedSeriesKey];
    if (!series) {
      ui.selectedSeriesKey = null;
      seriesChangeHistorySearch = '';
      ui.seriesComparisonKey = null;
      ui.seriesChartYearStart = null;
      ui.seriesChartYearEnd = null;
      meta.textContent = '';
      search.disabled = true;
      yearStartFilter.disabled = true;
      yearEndFilter.disabled = true;
      yearStartFilter.innerHTML = '<option value="all">همه</option>';
      yearEndFilter.innerHTML = '<option value="all">همه</option>';
      yearStartFilter.value = 'all';
      yearEndFilter.value = 'all';
      valueMinFilter.disabled = true;
      valueMaxFilter.disabled = true;
      valueMinFilter.value = '';
      valueMaxFilter.value = '';
      sourceFilter.disabled = true;
      sourceFilter.innerHTML = '<option value="all">همهٔ مشاهدات</option>';
      sourceFilter.value = 'all';
      publicationFilter.disabled = true;
      detailSort.disabled = true;
      exportButton.disabled = true;
      bookmarkButton.disabled = true;
      bookmarkButton.textContent = 'نشانک‌گذاری سری';
      bookmarkButton.setAttribute('aria-pressed', 'false');
      printButton.disabled = true;
      pdfButton.disabled = true;
      changeHistoryExportButton.disabled = true;
      comparisonChangeHistoryExportButton.disabled = true;
      alignedChangeExportButton.disabled = true;
      comparisonExportButton.disabled = true;
      comparisonControl.innerHTML = '';
      comparisonControl.hidden = true;
      [historyBox, statisticsBox, provenanceBox, coverageBox, chartBox, changeChartBox].forEach(function (box) { if (box) box.innerHTML = ''; });
      wrap.innerHTML = '<div class="hint">برای مشاهده مقادیر شاخص، روی یک ردیف کاتالوگ دوبار کلیک کنید.</div>';
      if (filtersRow) filtersRow.hidden = false;
      count.textContent = '';
      count.hidden = false;
      return;
    }

    search.disabled = false;
    yearStartFilter.disabled = false;
    yearEndFilter.disabled = false;
    valueMinFilter.disabled = false;
    valueMaxFilter.disabled = false;
    sourceFilter.disabled = false;
    publicationFilter.disabled = false;
    detailSort.disabled = false;
    exportButton.disabled = false;
    bookmarkButton.disabled = false;
    var isBookmarked = series.bookmarked === true;
    bookmarkButton.textContent = isBookmarked ? 'حذف نشانک' : 'نشانک‌گذاری سری';
    bookmarkButton.setAttribute('aria-pressed', isBookmarked ? 'true' : 'false');
    printButton.disabled = false;
    pdfButton.disabled = false;
    changeHistoryExportButton.disabled = false;
    var kindLabel = series.kind === 'group' ? 'فصلی' : (series.kind === 'field' ? 'رشته‌ای' : 'کلی');
    meta.textContent = kindLabel + ' — ' + (series.list || '') + (series.code && series.code !== '*' ? ' — کد فصل ' + series.code : '') + (series.title ? ' — ' + series.title : '');

    var comparisonKeys = compatibleSeriesKeys(series);
    if (comparisonKeys.indexOf(ui.seriesComparisonKey) < 0) ui.seriesComparisonKey = null;
    if (comparisonKeys.length) {
      var comparisonOptions = '<option value=""' + (ui.seriesComparisonKey ? '' : ' selected') + '>بدون مقایسه</option>';
      for (var oi = 0; oi < comparisonKeys.length; oi++) {
        var comparisonKey = comparisonKeys[oi], comparisonOptionSeries = state.catalog.series[comparisonKey];
        comparisonOptions += '<option value="' + esc(comparisonKey) + '"' + (comparisonKey === ui.seriesComparisonKey ? ' selected' : '') + '>' + esc(seriesDisplayName(comparisonOptionSeries)) + '</option>';
      }
      comparisonControl.innerHTML = '<label for="series-comparison-select">سری دوم برای مقایسه (اختیاری)<select id="series-comparison-select" class="input">' + comparisonOptions + '</select></label>';
      comparisonControl.hidden = false;
    } else {
      ui.seriesComparisonKey = null;
      comparisonControl.innerHTML = '';
      comparisonControl.hidden = true;
    }
    var comparisonSeries = ui.seriesComparisonKey && state.catalog.series[ui.seriesComparisonKey];
    comparisonChangeHistoryExportButton.disabled = !comparisonSeries;
    alignedChangeExportButton.disabled = !comparisonSeries;
    comparisonExportButton.disabled = !comparisonSeries;
    var observations = seriesObservationRows(series);
    var statisticsHtml = seriesObservationStatisticsHtml(observations);
    var detailYearsByName = Object.create(null);
    observations.forEach(function (row) { detailYearsByName[String(row.year)] = true; });
    var detailYearNames = Object.keys(detailYearsByName).sort(function (a, b) {
      var yearOrder = Number(E.enDigits(a)) - Number(E.enDigits(b));
      return yearOrder || a.localeCompare(b, 'fa');
    });
    var detailYearStartName = yearStartFilter.value || 'all';
    var detailYearEndName = yearEndFilter.value || 'all';
    if (detailYearStartName !== 'all' && detailYearNames.indexOf(detailYearStartName) < 0) detailYearStartName = 'all';
    if (detailYearEndName !== 'all' && detailYearNames.indexOf(detailYearEndName) < 0) detailYearEndName = 'all';
    var detailYearOptions = '<option value="all"' + (detailYearStartName === 'all' ? ' selected' : '') + '>همه</option>';
    for (var detailYearIndex = 0; detailYearIndex < detailYearNames.length; detailYearIndex++) {
      var detailYear = detailYearNames[detailYearIndex];
      detailYearOptions += '<option value="' + esc(detailYear) + '"' + (detailYear === detailYearStartName ? ' selected' : '') + '>' + esc(detailYear) + '</option>';
    }
    yearStartFilter.innerHTML = detailYearOptions;
    detailYearOptions = '<option value="all"' + (detailYearEndName === 'all' ? ' selected' : '') + '>همه</option>';
    for (var detailYearEndIndex = 0; detailYearEndIndex < detailYearNames.length; detailYearEndIndex++) {
      var detailYearEnd = detailYearNames[detailYearEndIndex];
      detailYearOptions += '<option value="' + esc(detailYearEnd) + '"' + (detailYearEnd === detailYearEndName ? ' selected' : '') + '>' + esc(detailYearEnd) + '</option>';
    }
    yearEndFilter.innerHTML = detailYearOptions;
    var comparisonObservations = comparisonSeries ? seriesObservationRows(comparisonSeries) : [];
    var changeHistoryHtml = seriesChangeHistoryTableHtml(observations);
    var sourceFiles = Object.create(null), hasUnrecordedSource = false;
    observations.forEach(function (row) {
      if (row.sourceRecorded) sourceFiles[row.source] = true;
      else hasUnrecordedSource = true;
    });
    var availableSourceFiles = Object.keys(sourceFiles).sort(function (a, b) { return a.localeCompare(b, 'fa'); });
    var provenanceCountsByYear = Object.create(null);
    observations.forEach(function (row) {
      var observationYear = String(row.year);
      if (!provenanceCountsByYear[observationYear]) provenanceCountsByYear[observationYear] = { recorded: 0, unrecorded: 0 };
      if (row.sourceRecorded) provenanceCountsByYear[observationYear].recorded++;
      else provenanceCountsByYear[observationYear].unrecorded++;
    });
    var provenanceYears = Object.keys(provenanceCountsByYear).sort(function (a, b) {
      var yearOrder = Number(E.enDigits(a)) - Number(E.enDigits(b));
      return yearOrder || a.localeCompare(b, 'fa');
    });
    var provenanceSummaryHtml = '';
    if (provenanceYears.length) {
      provenanceSummaryHtml = '<div class="series-provenance-summary"><div class="hint">بر اساس همهٔ مشاهدات این سری؛ مستقل از فیلتر جدول.</div>';
      provenanceSummaryHtml += '<table class="grid"><thead><tr><th>سال</th><th>با منبع ثبت‌شده</th><th>بدون منبع ثبت‌شده</th></tr></thead><tbody>';
      for (var provenanceYearIndex = 0; provenanceYearIndex < provenanceYears.length; provenanceYearIndex++) {
        var provenanceYear = provenanceYears[provenanceYearIndex];
        var provenanceYearCounts = provenanceCountsByYear[provenanceYear];
        provenanceSummaryHtml += '<tr><td>' + esc(provenanceYear) + '</td><td>' + provenanceYearCounts.recorded + '</td><td>' + provenanceYearCounts.unrecorded + '</td></tr>';
      }
      provenanceSummaryHtml += '</tbody></table></div>';
    }
    var selectedSourceFilterValue = sourceFilter.value || 'all';
    var unavailableSourceOnly = selectedSourceFilterValue === 'missing';
    var selectedSourceFile = selectedSourceFilterValue.indexOf('file:') === 0 ? selectedSourceFilterValue.slice(5) : null;
    if (unavailableSourceOnly && !hasUnrecordedSource) unavailableSourceOnly = false;
    if (selectedSourceFile !== null && !sourceFiles[selectedSourceFile]) selectedSourceFile = null;
    sourceFilter.innerHTML = '<option value="all"' + (selectedSourceFile === null && !unavailableSourceOnly ? ' selected' : '') + '>همهٔ مشاهدات</option>' +
      (hasUnrecordedSource ? '<option value="missing"' + (unavailableSourceOnly ? ' selected' : '') + '>منبع ثبت نشده</option>' : '') +
      availableSourceFiles.map(function (filename) {
        var sourceValue = 'file:' + filename;
        return '<option value="' + esc(sourceValue) + '"' + (filename === selectedSourceFile ? ' selected' : '') + '>' + esc(filename) + '</option>';
      }).join('');
    var loadedYears = Object.create(null);
    observations.concat(comparisonObservations).forEach(function (row) { loadedYears[String(row.year)] = true; });
    var observedYearKeys = Object.keys(loadedYears).sort(function (a, b) { return Number(a) - Number(b); });
    var chartYears = [];
    if (observedYearKeys.length) {
      var firstChartYear = Number(observedYearKeys[0]), lastChartYear = Number(observedYearKeys[observedYearKeys.length - 1]);
      for (var chartYear = firstChartYear; chartYear <= lastChartYear; chartYear++) chartYears.push(String(chartYear));
      var fullRangeSelected = ui.seriesChartYearStart === ui.seriesChartAvailableStart && ui.seriesChartYearEnd === ui.seriesChartAvailableEnd;
      var resetRange = ui.seriesChartYearStart === null || ui.seriesChartYearEnd === null;
      if (resetRange || fullRangeSelected || chartYears.indexOf(String(ui.seriesChartYearStart)) < 0 || chartYears.indexOf(String(ui.seriesChartYearEnd)) < 0) {
        ui.seriesChartYearStart = chartYears[0];
        ui.seriesChartYearEnd = chartYears[chartYears.length - 1];
      }
      if (Number(ui.seriesChartYearStart) > Number(ui.seriesChartYearEnd)) {
        ui.seriesChartYearStart = chartYears[0];
        ui.seriesChartYearEnd = chartYears[chartYears.length - 1];
      }
      ui.seriesChartAvailableStart = chartYears[0];
      ui.seriesChartAvailableEnd = chartYears[chartYears.length - 1];
    }
    var chartYearRange = { start: ui.seriesChartYearStart, end: ui.seriesChartYearEnd };
    var chartHtml = chartYears.length ? seriesObservationChartHtml(observations, series, comparisonObservations, comparisonSeries, chartYearRange, chartYears) : '';
    var changeChartHtml = observations.length && chartYears.length ? seriesObservationChangeChartHtml(observations, series, comparisonObservations, comparisonSeries, chartYearRange, ui.seriesChangeMode, ui.seriesChangeAbsoluteMin, ui.seriesChangeAbsoluteMax) : '';

    var query = E.enDigits(E.norm(search.value || '')).toLowerCase();
    var publicationType = publicationFilter.value || 'all';
    var yearStart = yearStartFilter.value || 'all';
    var yearEnd = yearEndFilter.value || 'all';
    var valueMinText = E.enDigits(valueMinFilter.value || '').trim();
    var valueMaxText = E.enDigits(valueMaxFilter.value || '').trim();
    var valueMin = valueMinText === '' ? null : Number(valueMinText);
    var valueMax = valueMaxText === '' ? null : Number(valueMaxText);
    if (valueMin !== null && !isFinite(valueMin)) valueMin = null;
    if (valueMax !== null && !isFinite(valueMax)) valueMax = null;
    var filtered = observations.filter(function (row) {
      if (valueMin !== null && row.value < valueMin) return false;
      if (valueMax !== null && row.value > valueMax) return false;
      var observationYearValue = Number(E.enDigits(String(row.year)));
      if (yearStart !== 'all' && observationYearValue < Number(E.enDigits(yearStart))) return false;
      if (yearEnd !== 'all' && observationYearValue > Number(E.enDigits(yearEnd))) return false;
      if (unavailableSourceOnly && row.sourceRecorded) return false;
      if (selectedSourceFile !== null && (!row.sourceRecorded || row.source !== selectedSourceFile)) return false;
      var isQuarterly = /^[1-4]$/.test(row.period);
      if (publicationType === 'quarterly' && !isQuarterly) return false;
      if (publicationType === 'monthly' && isQuarterly) return false;
      var periodLabel = isQuarterly ? 'سه‌ماهه ' + row.period : row.period;
      var valueLabel = row.value.toFixed(1);
      var haystack = E.enDigits(E.norm(row.year + ' ' + periodLabel + ' ' + valueLabel + ' ' + row.source)).toLowerCase();
      return !query || haystack.indexOf(query) >= 0;
    });
    var detailSortMode = detailSort.value || 'period';
    if (detailSortMode === 'value-asc' || detailSortMode === 'value-desc') {
      filtered.sort(function (a, b) {
        var valueOrder = detailSortMode === 'value-asc' ? a.value - b.value : b.value - a.value;
        if (valueOrder) return valueOrder;
        var yearOrder = Number(E.enDigits(String(a.year))) - Number(E.enDigits(String(b.year)));
        if (yearOrder) return yearOrder;
        return seriesPeriodOrder(a.period) - seriesPeriodOrder(b.period) || String(a.period).localeCompare(String(b.period), 'fa');
      });
    }
    var visible = filtered.slice(0, ui.seriesDetailsExpanded ? 100 : 10);
    var coverage = E.seriesCoverage(series), coverageHtml = '';
    if (coverage.length) {
      coverageHtml = '<div class="series-coverage"><div class="hint">پوشش دوره‌ای؛ دوره‌های ماهانه فقط برای انتشار مستقل ماهانه سنجیده می‌شوند.</div>';
      coverageHtml += '<table class="grid"><thead><tr><th>سال</th><th>سه‌ماهه موجود</th><th>سه‌ماهه مفقود</th><th>ماه مستقل موجود</th><th>ماه مستقل مفقود</th></tr></thead><tbody>';
      for (var ci = 0; ci < coverage.length; ci++) {
        var coverageRow = coverage[ci];
        coverageHtml += '<tr><td>' + esc(coverageRow.year) + '</td><td class="txt">' + esc(coverageRow.quarterlyAvailable.join('، ') || '—') + '</td><td class="txt">' + esc(coverageRow.quarterlyMissing.join('، ') || '—') + '</td><td class="txt">' + esc(coverageRow.monthlyAvailable.join('، ') || '—') + '</td><td class="txt">' + esc(coverageRow.monthlyMissing.join('، ') || '—') + '</td></tr>';
      }
      coverageHtml += '</tbody></table></div>';
    } else {
      coverageHtml = '<div class="hint">پوشش دوره‌ای برای این سری ثبت نشده است.</div>';
    }
    var observationsOpen = ui.seriesSectionOpen.observations !== false;
    var observationsTableHtml = '';
    if (!observations.length) {
      observationsTableHtml = '<div class="hint">برای این سری مشاهده‌ای ثبت نشده است.</div>';
    } else if (!visible.length) {
      observationsTableHtml = '<div class="hint">مقداری با این فیلترها پیدا نشد.</div>';
    } else {
      observationsTableHtml = '<div class="row noprint series-observation-limit-row"><button type="button" id="series-observation-row-toggle" class="btn tiny">' + (ui.seriesDetailsExpanded ? 'نمایش تا ۱۰ ردیف ▲' : 'نمایش تا ۱۰۰ ردیف ▼') + '</button><span class="hint">محدودیت نمایش ردیف‌ها فقط روی جدول مشاهدات اثر دارد.</span></div>';
      observationsTableHtml += '<table class="grid"><thead><tr><th>سال</th><th>دوره</th><th>شاخص</th><th>فایل منبع</th><th>یادداشت</th></tr></thead><tbody>';
      for (var k = 0; k < visible.length; k++) {
        var item = visible[k];
        var label = /^[1-4]$/.test(item.period) ? 'سه‌ماهه ' + item.period : item.period;
        var sourceCell = item.sourceRecorded ? esc(item.source) : '<span class="index-source-unavailable" title="نام فایل منبع برای این مشاهده ثبت نشده است">فایل منبع ثبت نشده</span>';
        var noteByYear = series.obsNotes && series.obsNotes[String(item.year)] || {};
        var observationNote = noteByYear[String(item.period)] || '';
        var noteMarker = observationNote.trim() ? '' : ' hidden';
        observationsTableHtml += '<tr><td>' + esc(item.year) + '</td><td>' + esc(label) + '</td><td dir="ltr">' + esc(item.value.toFixed(1)) + '</td><td class="txt">' + sourceCell + '</td>';
        observationsTableHtml += '<td class="index-observation-note-cell"><span class="index-note-marker" data-index-note-marker' + noteMarker + '>یادداشت ثبت‌شده</span>';
        observationsTableHtml += '<input type="text" maxlength="300" data-index-observation-note data-year="' + esc(item.year) + '" data-period="' + esc(item.period) + '" value="' + esc(observationNote) + '" placeholder="یادداشت کوتاه..." aria-label="یادداشت مشاهده ' + esc(item.year) + ' ' + esc(label) + '"></td></tr>';
      }
      observationsTableHtml += '</tbody></table>';
    }
    var provenanceBodyHtml = provenanceSummaryHtml || '<div class="hint">برای این سری مشاهده‌ای برای خلاصهٔ منبع ثبت نشده است.</div>';
    var indexChartTitle = comparisonSeries ? 'مقایسهٔ روند دو سری شاخص' : 'نمودار تغییرات شاخص سری منتخب';
    var changeChartTitle = ui.seriesChangeMode === 'percentage' ? 'نمودار تغییر درصدی میان مشاهدات پی‌درپی' : 'نمودار تغییر میان مشاهدات پی‌درپی سری منتخب';
    var indexChartBody = chartHtml || '<div class="hint">برای این سری مشاهده‌ای برای نمودار وجود ندارد.</div>';
    var changeChartBody = changeChartHtml || '<div class="hint">برای این سری مشاهده‌ای برای نمودار تغییر وجود ندارد.</div>';
    if (historyBox) historyBox.innerHTML = seriesCollapsibleSectionHtml('history', 'تاریخچه تغییرات سری منتخب', changeHistoryHtml, 'series-section-history');
    if (statisticsBox) statisticsBox.innerHTML = seriesCollapsibleSectionHtml('statistics', 'خلاصه آماری سری منتخب', statisticsHtml);
    if (provenanceBox) provenanceBox.innerHTML = seriesCollapsibleSectionHtml('provenance', 'مشاهدات بر اساس سال و وضعیت منبع', provenanceBodyHtml);
    if (coverageBox) coverageBox.innerHTML = seriesCollapsibleSectionHtml('coverage', 'پوشش دوره‌ای', coverageHtml);
    if (chartBox) chartBox.innerHTML = seriesCollapsibleSectionHtml('chart', indexChartTitle, indexChartBody);
    if (changeChartBox) changeChartBox.innerHTML = seriesCollapsibleSectionHtml('changeChart', changeChartTitle, changeChartBody);
    wrap.innerHTML = seriesCollapsibleSectionHtml('observations', 'مشاهدات سری (جدول)', observationsTableHtml, 'series-section-observations');
    if (filtersRow) filtersRow.hidden = !observationsOpen;
    count.hidden = !observationsOpen;
    count.textContent = 'نمایش ' + visible.length + ' از ' + filtered.length + ' مقدار شاخص' + (query ? ' مطابق جست‌وجو' : '') + (yearStart !== 'all' || yearEnd !== 'all' ? ' در بازهٔ سال انتخاب‌شده' : '') + (valueMin !== null || valueMax !== null ? ' در بازهٔ شاخص' : '') + (publicationType !== 'all' ? ' بر اساس نوع انتشار' : '') + ' — ' + (ui.seriesDetailsExpanded ? 'حداکثر ۱۰۰ ردیف' : 'حداکثر ۱۰ ردیف');
  }

  // ---------- contract ----------
  function newContract() {
    var c = {
      id: uid('c'), contractNo: '', title: '', employer: '', consultant: '', contractor: '',
      contractorLogo: '', employerLogo: '',
      equipmentFallback: { required: false, civilDiscipline: '', estimates: [], totalAmount: '' },
      tenderType: 'monazese', tenderDate: '', startDate: '', durationMonths: 12, allowedDays: 0, handoverDate: '',
      baseYear: 1403, baseQuarter: 1, baseSource: 'auto', baseKind: 'quarter', baseMonth: '', baseAverageMonths: [],
      k: '0.95', delayMode: 'average', allowSuspect: false, prior: '0',
      chapters: [], statuses: []
    };
    c.statuses.push({ id: uid('s'), no: '1', kind: 'موقت', from: '', to: '', fromAuto: true, lines: {} });
    return c;
  }

  function renderContractSelect() {
    var sel = $('contract-select');
    var html = '';
    if (!state.contracts.length) html = '<option value="">— قراردادی نیست —</option>';
    for (var i = 0; i < state.contracts.length; i++) {
      var c = state.contracts[i];
      html += '<option value="' + c.id + '"' + (c.id === ui.activeContractId ? ' selected' : '') + '>' + esc(c.title || ('قرارداد ' + (i + 1))) + '</option>';
    }
    sel.innerHTML = html;
    refreshContractActionButtons();
  }

  var CONTRACT_FIELDS = [
    ['c-contractNo', 'contractNo', 'text'], ['c-title', 'title', 'text'], ['c-employer', 'employer', 'text'], ['c-consultant', 'consultant', 'text'], ['c-contractor', 'contractor', 'text'],
    ['c-tenderType', 'tenderType', 'text'], ['c-tenderDate', 'tenderDate', 'text'], ['c-startDate', 'startDate', 'text'],
    ['c-durationMonths', 'durationMonths', 'num'], ['c-allowedDays', 'allowedDays', 'num'], ['c-handoverDate', 'handoverDate', 'text'],
    ['c-baseYear', 'baseYear', 'num'], ['c-baseQuarter', 'baseQuarter', 'num'], ['c-k', 'k', 'text'], ['c-delayMode', 'delayMode', 'text'],
    ['c-prior', 'prior', 'text'], ['c-allowSuspect', 'allowSuspect', 'bool']
  ];

  function renderContractForm() {
    var c = currentContract();
    if (c && c.tenderDate && c.baseSource !== 'manual') applyAutoBase(c);
    CONTRACT_FIELDS.forEach(function (f) {
      var el = $(f[0]); if (!el) return;
      if (f[2] === 'bool') el.checked = !!(c && c[f[1]]);
      else el.value = c ? (c[f[1]] == null ? '' : c[f[1]]) : '';
    });
    renderLogoPreviews();
    renderEquipmentFallback();
    updateBaseHint();
    updateKHint();
  }

  function renderLogoPreviews() {
    var c = currentContract();
    var pairs = [
      ['contractor-logo-preview', 'btn-clear-contractorLogo', c && c.contractorLogo],
      ['employer-logo-preview', 'btn-clear-employerLogo', c && c.employerLogo]
    ];
    pairs.forEach(function (p) {
      var wrap = $(p[0]);
      if (wrap) wrap.innerHTML = p[2] ? '<img src="' + esc(p[2]) + '" alt="لوگو">' : '<span class="hint">لوگویی انتخاب نشده است.</span>';
      var btn = $(p[1]); if (btn) btn.disabled = !p[2];
    });
  }

  function updateBaseHint() {
    var c = currentContract();
    var el = $('base-hint');
    if (!el) return;
    if (!c) { el.textContent = ''; return; }
    var p = E.resolveBasePeriod(c);
    if (!p) { el.textContent = 'دوره مبنای پیمان مشخص نشده است.'; return; }
    var src = (c.baseSource === 'manual' || !c.tenderDate) ? 'دستی' : 'خودکار طبق تاریخ مهلت پیشنهاد';
    el.textContent = 'دوره مبنای پیمان: ' + p.label + ' (' + src + ')';
  }

  function applyAutoBase(c) {
    if (!c) return;
    if (!c.tenderDate) {
      c.baseSource = 'auto';
      c.baseKind = 'quarter';
      c.baseMonth = '';
      c.baseAverageMonths = [];
      updateBaseHint();
      return;
    }
    if (c.tenderDate) {
      var p = E.basePeriodFromTenderDate(c.tenderDate);
      if (p) {
        c.baseSource = 'auto';
        c.baseKind = p.kind;
        c.baseMonth = p.month || '';
        c.baseAverageMonths = p.months || [];
        c.baseYear = p.year;
        c.baseQuarter = p.quarter;
        if ($('c-baseYear')) $('c-baseYear').value = p.year;
        if ($('c-baseQuarter')) $('c-baseQuarter').value = String(p.quarter);
      }
    }
    updateBaseHint();
  }

  function updateKHint() {
    var c = currentContract();
    if (!c) { $('k-hint').textContent = ''; return; }
    var sk = E.suggestK(c);
    var txt = '';
    if (sk) txt = 'پیشنهاد بند ۸ بر اساس تاریخ تحویل موقت: k = ' + sk + ' (قابل تغییر دستی)';
    else txt = 'برای پیشنهاد k، تاریخ شروع، مدت (ماه)، تأخیر مجاز و تاریخ تحویل موقت را وارد کنید. مقادیر مجاز k: ۰٫۹۵ / ۰٫۹۷۵ / ۱.';
    $('k-hint').textContent = txt;
  }

  function bindContractFields() {
    CONTRACT_FIELDS.forEach(function (f) {
      var el = $(f[0]); if (!el) return;
      el.addEventListener('change', function () {
        var c = currentContract(); if (!c) return;
        var before = stateSnapshot();
        if (f[2] === 'bool') c[f[1]] = el.checked;
        else if (f[2] === 'num') c[f[1]] = Number(E.enDigits(el.value)) || 0;
        else c[f[1]] = el.value;
        if (f[1] === 'baseYear' || f[1] === 'baseQuarter') {
          c.baseSource = 'manual';
          c.baseKind = 'quarter';
          c.baseMonth = '';
          c.baseAverageMonths = [];
        }
        if (f[1] === 'tenderDate') applyAutoBase(c);
        if (f[1] === 'startDate') {
          syncSuggestedFrom(c);
          renderStatusForm();
        }
        renderContractSelect();
        updateBaseHint();
        updateKHint();
        recordHistoryChange(before);
        saveLocal();
        renderEquipmentBreakdownSection();
        renderChaptersEquipmentHint();
      });
    });
  }

  function bindContractLogos() {
    var defs = [
      ['c-contractorLogo', 'contractorLogo', 'btn-clear-contractorLogo'],
      ['c-employerLogo', 'employerLogo', 'btn-clear-employerLogo']
    ];
    defs.forEach(function (d) {
      var input = $(d[0]);
      if (input) {
        input.addEventListener('change', function () {
          var f = input.files && input.files[0];
          if (!f) return;
          if (!/^image\//.test(f.type)) { alert('فقط فایل تصویری (PNG یا JPG) انتخاب کنید.'); input.value = ''; return; }
          readLogoFile(f, function (dataUrl) {
            var c = currentContract(); if (!c) return;
            var before = stateSnapshot();
            c[d[1]] = dataUrl;
            renderLogoPreviews();
            recordHistoryChange(before);
            saveLocal();
          });
          input.value = '';
        });
      }
      var clear = $(d[2]);
      if (clear) {
        clear.addEventListener('click', function () {
          var c = currentContract(); if (!c) return;
          var before = stateSnapshot();
          c[d[1]] = '';
          renderLogoPreviews();
          recordHistoryChange(before);
          saveLocal();
        });
      }
    });
  }

  function listNames() { return Object.keys(state.catalog.lists || {}).sort(function (a, b) { return a.localeCompare(b, 'fa'); }); }
  function codesOf(list) {
    var l = (state.catalog.lists || {})[list];
    return l ? Object.keys(l.codes).sort(function (a, b) { return a.localeCompare(b); }) : [];
  }

  function fieldDisciplineNames() {
    var names = {}, series = state.catalog.series || {};
    Object.keys(series).forEach(function (key) {
      var item = series[key];
      if (item.kind === 'field' && item.list) names[item.list] = true;
    });
    return Object.keys(names).sort(function (a, b) { return a.localeCompare(b, 'fa'); });
  }

  function renderEquipmentFallback() {
    var c = currentContract();
    var settings = c && c.equipmentFallback ? c.equipmentFallback : { required: false, civilDiscipline: '', estimates: [], totalAmount: '' };
    if (settings && settings.totalAmount == null) settings.totalAmount = '';
    var disciplines = fieldDisciplineNames();
    var estimateDisciplines = disciplines.filter(function (name) { return name.indexOf('تجهیز') < 0 && name.indexOf('برچیدن') < 0; });
    var required = $('c-equipment-fallback-required');
    var civil = $('c-equipment-fallback-civil');
    var wrap = $('equipment-estimates-wrap');
    var contractSummary = $('equipment-index-summary');
    if (contractSummary) contractSummary.innerHTML = '<div class="hint">محاسبهٔ شاخص مبنا و شاخص کارکرد تجهیز و برچیدن در برگهٔ «۳. فصول»، بخش «محاسبه شاخص تعدیل تجهیز و برچیدن کارگاه» انجام می‌شود. مبلغ کل تجهیز کارگاه نیز در همان بخش وارد می‌شود.</div>';
    if (!required || !civil || !wrap) return;
    required.checked = !!settings.required;
    var civilNames = estimateDisciplines.slice();
    if (settings.civilDiscipline && civilNames.indexOf(settings.civilDiscipline) < 0) civilNames.push(settings.civilDiscipline);
    civilNames.sort(function (a, b) { return a.localeCompare(b, 'fa'); });
    civil.innerHTML = '<option value="">— انتخاب رشته —</option>' + civilNames.map(function (name) {
      var unavailable = disciplines.indexOf(name) < 0 ? ' (در کاتالوگ نیست)' : '';
      return '<option value="' + esc(name) + '"' + (name === settings.civilDiscipline ? ' selected' : '') + '>' + esc(name + unavailable) + '</option>';
    }).join('');
    civil.disabled = !c;
    var estimates = Array.isArray(settings.estimates) ? settings.estimates : [];
    if (!estimates.length) {
      wrap.innerHTML = '<div class="hint">برای تعیین رشتهٔ دارای بیشترین برآورد، رشته‌ها و مبالغ مندرج در برآورد اولیه را اضافه کنید.</div>';
      return;
    }
    var html = '<table class="grid"><thead><tr><th>رشتهٔ دارای شاخص رشته‌ای</th><th>برآورد اولیه (ریال)</th><th>مرجع برآورد (اختیاری)</th><th></th></tr></thead><tbody>';
    for (var i = 0; i < estimates.length; i++) {
      var item = estimates[i] || {};
      var names = estimateDisciplines.slice();
      if (item.discipline && names.indexOf(item.discipline) < 0) names.push(item.discipline);
      names.sort(function (a, b) { return a.localeCompare(b, 'fa'); });
      var options = '<option value="">— انتخاب رشته —</option>' + names.map(function (name) {
        var unavailable = estimateDisciplines.indexOf(name) < 0 ? ' (در کاتالوگ نیست/غیرمجاز)' : '';
        return '<option value="' + esc(name) + '"' + (name === item.discipline ? ' selected' : '') + '>' + esc(name + unavailable) + '</option>';
      }).join('');
      html += '<tr data-estimate-index="' + i + '"><td><select data-estimate-field="discipline">' + options + '</select></td>';
      html += '<td><input data-estimate-field="amount" value="' + esc(item.amount == null ? '' : item.amount) + '" placeholder="مبلغ از برآورد اولیه" inputmode="numeric" dir="ltr" autocomplete="off"></td>';
      html += '<td><input data-estimate-field="reference" value="' + esc(item.reference == null ? '' : item.reference) + '" placeholder="نام مدرک، صفحه یا بند" autocomplete="off"></td>';
      html += '<td><button type="button" class="btn tiny danger" data-estimate-act="remove">حذف</button></td></tr>';
    }
    html += '</tbody></table>';
    wrap.innerHTML = html;
    wrap.querySelectorAll('select[data-estimate-field], input[data-estimate-field]').forEach(function (input) {
      input.addEventListener('change', function () {
        var row = input.closest('tr'), index = Number(row.getAttribute('data-estimate-index'));
        var contract = currentContract(); if (!contract || !contract.equipmentFallback || !contract.equipmentFallback.estimates[index]) return;
        var before = stateSnapshot();
        contract.equipmentFallback.estimates[index][input.getAttribute('data-estimate-field')] = input.value;
        recordHistoryChange(before);
        saveLocal();
        clearComputedResult();
      });
    });
    wrap.querySelectorAll('button[data-estimate-act="remove"]').forEach(function (button) {
      button.addEventListener('click', function () {
        var index = Number(button.closest('tr').getAttribute('data-estimate-index'));
        var contract = currentContract(); if (!contract || !contract.equipmentFallback) return;
        var before = stateSnapshot();
        contract.equipmentFallback.estimates.splice(index, 1);
        renderEquipmentFallback();
        recordHistoryChange(before);
        saveLocal();
        clearComputedResult();
      });
    });
  }

  function bindEquipmentFallback() {
    $('c-equipment-fallback-required').addEventListener('change', function () {
      var c = currentContract(); if (!c) return;
      var before = stateSnapshot();
      if (!c.equipmentFallback) c.equipmentFallback = { required: false, civilDiscipline: '', estimates: [], totalAmount: '' };
      c.equipmentFallback.required = this.checked;
      recordHistoryChange(before);
      saveLocal();
      clearComputedResult();
      renderEquipmentBreakdownSection();
      renderChaptersEquipmentHint();
    });
    $('c-equipment-fallback-civil').addEventListener('change', function () {
      var c = currentContract(); if (!c) return;
      var before = stateSnapshot();
      if (!c.equipmentFallback) c.equipmentFallback = { required: false, civilDiscipline: '', estimates: [], totalAmount: '' };
      c.equipmentFallback.civilDiscipline = this.value;
      recordHistoryChange(before);
      saveLocal();
      clearComputedResult();
      renderEquipmentBreakdownSection();
      renderChaptersEquipmentHint();
    });
    $('btn-add-equipment-estimate').addEventListener('click', function () {
      var c = currentContract(); if (!c) return;
      var before = stateSnapshot();
      if (!c.equipmentFallback) c.equipmentFallback = { required: false, civilDiscipline: '', estimates: [], totalAmount: '' };
      if (!Array.isArray(c.equipmentFallback.estimates)) c.equipmentFallback.estimates = [];
      c.equipmentFallback.estimates.push({ discipline: '', amount: '', reference: '' });
      renderEquipmentFallback();
      recordHistoryChange(before);
      saveLocal();
      clearComputedResult();
      renderEquipmentBreakdownSection();
    });
  }

  function ensureEquipmentSettings(c) {
    if (!c) return null;
    if (!c.equipmentFallback) c.equipmentFallback = { required: false, civilDiscipline: '', estimates: [], totalAmount: '' };
    if (!Array.isArray(c.equipmentFallback.estimates)) c.equipmentFallback.estimates = [];
    if (c.equipmentFallback.totalAmount == null) c.equipmentFallback.totalAmount = '';
    return c.equipmentFallback;
  }

  function chapterDisciplines(c) {
    var names = [], seen = Object.create(null);
    if (!c || !Array.isArray(c.chapters)) return names;
    for (var i = 0; i < c.chapters.length; i++) {
      var list = E.norm((c.chapters[i] && c.chapters[i].list) || '');
      if (!list || seen[list]) continue;
      if (list.indexOf('تجهیز') >= 0 || list.indexOf('برچیدن') >= 0) continue;
      seen[list] = true;
      names.push(list);
    }
    return names;
  }

  function upsertEquipmentEstimate(settings, discipline, amount) {
    var found = null;
    for (var i = 0; i < settings.estimates.length; i++) {
      if (E.norm(settings.estimates[i] && settings.estimates[i].discipline || '') === discipline) { found = settings.estimates[i]; break; }
    }
    if (!found) {
      found = { discipline: discipline, amount: amount || '', reference: '' };
      settings.estimates.push(found);
    } else {
      found.discipline = discipline;
      found.amount = amount || '';
    }
  }

  function renderChaptersEquipmentHint() {
    var el = $('chapters-equipment-hint');
    if (!el) return;
    var c = currentContract();
    if (!c) { el.textContent = 'ابتدا قرارداد را در برگه «قرارداد» بسازید.'; return; }
    var disciplines = chapterDisciplines(c);
    if (!disciplines.length) {
      el.textContent = 'هنوز رشته‌ای در فصول منضم به پیمان تعریف نشده است؛ ابتدا فصل‌ها را اضافه کنید تا باکس برآورد اولیهٔ هر رشته در بخش پایین باز شود.';
      return;
    }
    var settings = ensureEquipmentSettings(c);
    var hasEquipChapter = (c.chapters || []).some(function (ch) { return ch && ch.mode === 'equip'; });
    el.textContent = 'تعداد رشته‌های تعریف‌شده در فصول: ' + disciplines.length + ' رشته (' + disciplines.join('، ') + '). ' +
      (hasEquipChapter ? 'ردیف «تجهیز و برچیدن کارگاه» در فصول وجود دارد.' : 'برای درج در برگه تعدیل، یک فصل با نوع «تجهیز و برچیدن کارگاه (شاخص کلی)» نیز لازم است.') +
      (settings.required ? ' شاخص ترکیبی تجهیز فعال است.' : ' برای محاسبه و درج شاخص ترکیبی، الزام قراردادی/مقرراتی را در بخش پایین تأیید کنید.');
  }

  function renderEquipmentIndexSummary() {
    var box = $('equipment-index-preview');
    if (!box) return;
    var c = currentContract();
    if (!c) { box.innerHTML = ''; return; }
    var settings = ensureEquipmentSettings(c);
    var hasTotalSeries = !!(state.catalog.series && state.catalog.series[E.seriesKey('total', '*', '*')]);
    var hasEquipChapter = (c.chapters || []).some(function (ch) { return ch && ch.mode === 'equip'; });
    var summary = E.equipmentIndexSummary(state.catalog, c);
    if (!summary.ok) {
      var blockedHtml = '<div class="msg warn"><strong>شاخص تجهیز آمادهٔ محاسبه نیست:</strong> ' + esc(summary.error || summary.audit.reason || 'اطلاعات کافی نیست.') + '</div>';
      if (!settings.required && /الزام|تأیید|فعال/i.test(summary.audit.reason || '')) blockedHtml += '<div class="hint">برای درج در برگه تعدیل، گزینهٔ تأیید الزام قراردادی/مقرراتی را در این بخش فعال کنید.</div>';
      box.innerHTML = blockedHtml;
      return;
    }
    var audit = summary.audit || {};
    var totalAmount = E.enDigits(String(settings.totalAmount || '')).replace(/[^\d-]/g, '');
    var html = '<div class="msg ' + (hasTotalSeries ? 'info' : (settings.required ? 'ok' : 'warn')) + '">';
    if (hasTotalSeries) html += 'شاخص کلی بارگذاری‌شده در برگه تعدیل مقدم است؛ محاسبهٔ زیر پیش‌نمایش شاخص ترکیبی طبق دستورالعمل تجهیز است.';
    else if (!settings.required) html += 'شاخص ترکیبی محاسبه شد؛ برای درج در برگه تعدیل، تأیید الزام قراردادی/مقرراتی را فعال کنید.';
    else if (!hasEquipChapter) html += 'شاخص ترکیبی فعال است؛ برای درج در برگه تعدیل، یک فصل با نوع «تجهیز و برچیدن کارگاه» تعریف کنید.';
    else html += 'شاخص ترکیبی تجهیز فعال است و در محاسبهٔ ردیف‌های «تجهیز و برچیدن کارگاه» برگه تعدیل درج می‌شود.';
    html += '</div>';
    html += '<div class="equipment-index-audit">';
    html += '<span><b>رشتهٔ دارای بیشترین برآورد:</b> ' + esc(audit.selectedDiscipline || '—') + (audit.selectedEstimate ? ' — ' + esc(rial(audit.selectedEstimate)) + ' ریال' : '') + '</span>';
    html += '<span><b>رشتهٔ عمرانی:</b> ' + esc(audit.civilDiscipline || '—') + '</span>';
    html += '<span><b>فرمول:</b> ' + esc(audit.formula || '—') + '</span>';
    html += '<span><b>دورهٔ مبنای پیمان:</b> ' + esc(summary.basePeriod ? summary.basePeriod.label : '—') + '</span>';
    html += '<span><b>شاخص مبنای تجهیز (یک‌بار):</b> <strong dir="ltr">' + esc(summary.baseIndexLabel || 'ناموجود') + '</strong></span>';
    if (totalAmount !== '' && /^-?\d+$/.test(totalAmount)) html += '<span><b>مبلغ کل تجهیز و برچیدن کارگاه:</b> <strong dir="ltr">' + esc(rial(totalAmount)) + '</strong> ریال</span>';
    html += '</div>';
    if (summary.baseSources && summary.baseSources.length) html += '<div class="hint equipment-index-sources">منابع شاخص مبنا: ' + esc(summary.baseSources.map(function (source) { return (source.role ? source.role + ': ' : '') + source.filename; }).join('؛ ')) + '</div>';
    if (!hasEquipChapter) html += '<div class="row"><button type="button" class="btn tiny" data-add-equipment-chapter>افزودن ردیف تجهیز و برچیدن به فصول</button></div>';
    html += '<h4>شاخص‌های کارکرد به تفکیک صورت‌وضعیت</h4>';
    if (!summary.statuses.length) {
      html += '<div class="hint">هنوز صورت‌وضعیتی ثبت نشده است.</div>';
    } else {
      html += '<div class="table-wrap"><table class="grid"><thead><tr><th>صورت‌وضعیت</th><th>از تاریخ</th><th>تا تاریخ</th><th>دوره‌های کارکرد</th><th>شاخص تجهیز هر دوره</th><th>منابع شاخص</th></tr></thead><tbody>';
      for (var i = 0; i < summary.statuses.length; i++) {
        var st = summary.statuses[i];
        var statusLabel = 'صورت‌وضعیت ' + (st.kind || '') + ' شماره ' + (st.no || '');
        var sourceLabel = (st.sources || []).map(function (source) { return (source.role ? source.role + ': ' : '') + (source.label ? source.label + ' — ' : '') + source.filename; }).join('؛ ') || '—';
        html += '<tr><td class="txt">' + esc(statusLabel) + '</td><td>' + esc(st.from || '—') + '</td><td>' + esc(st.to || '—') + '</td><td class="txt">' + esc((st.periods || []).join('؛ ') || '—') + '</td><td dir="ltr">' + esc((st.indices || []).join('؛ ') || '—') + '</td><td class="txt">' + esc(st.error ? st.error + ' — ' + sourceLabel : sourceLabel) + '</td></tr>';
      }
      html += '</tbody></table></div>';
    }
    box.innerHTML = html;
  }

  function renderEquipmentBreakdownSection() {
    var box = $('chapters-equipment-section');
    if (!box) return;
    var c = currentContract();
    if (!c) { box.innerHTML = '<div class="hint">ابتدا قرارداد را بسازید.</div>'; return; }
    var settings = ensureEquipmentSettings(c);
    var disciplines = chapterDisciplines(c);
    var countHtml = '<div class="equipment-discipline-count"><strong>تعداد رشته‌های تعریف‌شده در فصول: ' + disciplines.length + '</strong>' + (disciplines.length ? ' — برای هر رشته مبلغ برآورد اولیه را وارد کنید.' : ' — ابتدا در جدول بالا فصل اضافه کنید.') + '</div>';
    var html = countHtml;
    if (disciplines.length) {
      html += '<div class="equipment-discipline-grid">';
      for (var i = 0; i < disciplines.length; i++) {
        var discipline = disciplines[i];
        var existingEstimate = null;
        for (var j = 0; j < settings.estimates.length; j++) {
          if (E.norm(settings.estimates[j] && settings.estimates[j].discipline || '') === discipline) { existingEstimate = settings.estimates[j]; break; }
        }
        var amountValue = existingEstimate ? moneyInput(existingEstimate.amount) : '';
        html += '<label class="equipment-discipline-box"><span>' + esc(discipline) + '</span><input type="text" data-equipment-discipline="' + esc(discipline) + '" value="' + esc(amountValue) + '" placeholder="مبلغ برآورد اولیه (ریال)" inputmode="numeric" dir="ltr" autocomplete="off"></label>';
      }
      html += '</div>';
    }
    html += '<div class="grid3 equipment-breakdown-settings">';
    html += '<label>مبلغ کل تجهیز و برچیدن کارگاه (ریال)<input type="text" id="equipment-total-amount" value="' + esc(moneyInput(settings.totalAmount)) + '" placeholder="مبلغ کل تجهیز کارگاه" inputmode="numeric" dir="ltr" autocomplete="off"></label>';
    var civilNames = disciplines.slice();
    if (settings.civilDiscipline && civilNames.indexOf(settings.civilDiscipline) < 0) civilNames.push(settings.civilDiscipline);
    html += '<label>رشتهٔ عمرانی برای میانگین شاخص<select id="equipment-civil-discipline" class="input"><option value="">— انتخاب رشته عمرانی —</option>' + civilNames.map(function (name) {
      return '<option value="' + esc(name) + '"' + (name === settings.civilDiscipline ? ' selected' : '') + '>' + esc(name + (disciplines.indexOf(name) < 0 ? ' (در فصول نیست)' : '')) + '</option>';
    }).join('') + '</select></label>';
    html += '</div>';
    html += '<label class="check"><input type="checkbox" id="equipment-required-in-section"' + (settings.required ? ' checked' : '') + '> تأیید می‌کنم مطابق الزام قرارداد/مقرره و دستورالعمل تجهیز، شاخص ترکیبی این رشته‌ها در برگه تعدیل درج شود</label>';
    html += '<div class="hint">اگر شاخص کلی بارگذاری شده باشد، همان شاخص مقدّم است و شاخص ترکیبی فقط به‌عنوان پیش‌نمایش محاسبه می‌شود. مبلغ کل تجهیز کارگاه جدا از برآورد رشته‌ها نگه‌داری می‌شود و مبلغ مشمول تعدیل هر صورت‌وضعیت از ردیف «تجهیز و برچیدن کارگاه» در برگه صورت‌وضعیت خوانده می‌شود.</div>';
    html += '<div id="equipment-index-preview" class="equipment-index-summary"></div>';
    box.innerHTML = html;
    renderEquipmentIndexSummary();
  }

  function bindEquipmentBreakdownSection() {
    var box = $('chapters-equipment-section');
    if (!box) return;
    box.addEventListener('focusin', function (event) {
      var target = event.target;
      if (target.matches('[data-equipment-discipline], #equipment-total-amount, #equipment-civil-discipline, #equipment-required-in-section')) {
        equipmentEditBefore = stateSnapshot();
        equipmentEditRecorded = false;
      }
    });
    box.addEventListener('input', function (event) {
      var c = currentContract(); if (!c) return;
      var settings = ensureEquipmentSettings(c);
      var target = event.target;
      if (target.matches('[data-equipment-discipline]')) {
        var discipline = E.norm(target.getAttribute('data-equipment-discipline') || '');
        var amount = moneyInput(target.value);
        target.value = amount;
        if (amount && amount !== '' && amount !== '0') settings.required = true;
        upsertEquipmentEstimate(settings, discipline, amount);
        if (!equipmentEditRecorded && equipmentEditBefore !== null) {
          recordHistoryChange(equipmentEditBefore);
          equipmentEditRecorded = true;
        }
        var requiredBox = $('equipment-required-in-section');
        if (requiredBox) requiredBox.checked = !!settings.required;
        saveLocal();
        renderEquipmentIndexSummary();
        return;
      }
      if (target.id === 'equipment-total-amount') {
        var totalAmount = moneyInput(target.value);
        target.value = totalAmount;
        settings.totalAmount = totalAmount;
        if (totalAmount) settings.required = true;
        if (!equipmentEditRecorded && equipmentEditBefore !== null) {
          recordHistoryChange(equipmentEditBefore);
          equipmentEditRecorded = true;
        }
        var requiredCheck = $('equipment-required-in-section');
        if (requiredCheck) requiredCheck.checked = !!settings.required;
        saveLocal();
        renderEquipmentIndexSummary();
      }
    });
    box.addEventListener('change', function (event) {
      var c = currentContract(); if (!c) return;
      var settings = ensureEquipmentSettings(c);
      var target = event.target;
      if (target.matches('[data-equipment-discipline]')) {
        var discipline = E.norm(target.getAttribute('data-equipment-discipline') || '');
        var amount = moneyInput(target.value);
        target.value = amount;
        if (!equipmentEditRecorded) {
          var itemBefore = equipmentEditBefore !== null ? equipmentEditBefore : stateSnapshot();
          upsertEquipmentEstimate(settings, discipline, amount);
          if (amount) settings.required = true;
          recordHistoryChange(itemBefore);
        }
        equipmentEditBefore = null; equipmentEditRecorded = false;
        saveLocal();
        clearComputedResult();
        renderEquipmentFallback();
        renderEquipmentIndexSummary();
        renderChaptersEquipmentHint();
        return;
      }
      if (target.id === 'equipment-total-amount') {
        var totalAmount = moneyInput(target.value);
        target.value = totalAmount;
        if (!equipmentEditRecorded) {
          var totalBefore = equipmentEditBefore !== null ? equipmentEditBefore : stateSnapshot();
          settings.totalAmount = totalAmount;
          if (totalAmount) settings.required = true;
          recordHistoryChange(totalBefore);
        }
        equipmentEditBefore = null; equipmentEditRecorded = false;
        saveLocal();
        clearComputedResult();
        renderEquipmentIndexSummary();
        renderChaptersEquipmentHint();
        return;
      }
      if (target.id === 'equipment-civil-discipline') {
        var beforeCivil = equipmentEditBefore !== null ? equipmentEditBefore : stateSnapshot();
        settings.civilDiscipline = target.value;
        if (target.value) settings.required = true;
        recordHistoryChange(beforeCivil);
        equipmentEditBefore = null; equipmentEditRecorded = false;
        saveLocal();
        clearComputedResult();
        renderEquipmentFallback();
        renderEquipmentIndexSummary();
        renderChaptersEquipmentHint();
        return;
      }
      if (target.id === 'equipment-required-in-section') {
        var beforeRequired = equipmentEditBefore !== null ? equipmentEditBefore : stateSnapshot();
        settings.required = target.checked;
        recordHistoryChange(beforeRequired);
        equipmentEditBefore = null; equipmentEditRecorded = false;
        saveLocal();
        clearComputedResult();
        renderEquipmentFallback();
        renderEquipmentIndexSummary();
        renderChaptersEquipmentHint();
      }
    });
    box.addEventListener('click', function (event) {
      var addButton = event.target.closest('[data-add-equipment-chapter]');
      if (addButton && box.contains(addButton)) {
        var c = currentContract(); if (!c) return;
        var lists = listNames();
        var disciplines = chapterDisciplines(c);
        var list = disciplines[0] || lists[0] || '';
        var before = stateSnapshot();
        c.chapters.push({ id: uid('ch'), list: list, code: '', title: '', mode: 'equip', materialTarget: '' });
        renderChapters(); renderStatusSelect(); renderStatusForm(); renderLines();
        recordHistoryChange(before);
        saveLocal();
        clearComputedResult();
      }
    });
  }

  function renderChapters() {
    renderChaptersEquipmentHint();
    renderEquipmentBreakdownSection();
    var c = currentContract();
    var wrap = $('chapters-wrap');
    if (!c) { wrap.innerHTML = '<div class="hint">ابتدا قرارداد بسازید.</div>'; $('lines-wrap').innerHTML = ''; return; }
    var lists = listNames();
    if (!lists.length) { wrap.innerHTML = '<div class="hint">ابتدا فایل‌های شاخص را بارگذاری کنید.</div>'; return; }
    var html = '<table class="grid chapter-grid"><colgroup><col style="width:2.5%"><col style="width:30.5%"><col style="width:17%"><col style="width:11.5%"><col style="width:16%"><col style="width:17%"><col style="width:5.5%"></colgroup><thead><tr><th>#</th><th>فهرست بها</th><th>کد فصل</th><th>عنوان</th><th>نوع ردیف</th><th>شاخص مصالح (برای مصالح پای‌کار)</th><th></th></tr></thead><tbody>';
    for (var i = 0; i < c.chapters.length; i++) {
      var ch = c.chapters[i];
      var lOpts = lists.map(function (l) { return '<option value="' + esc(l) + '"' + (l === ch.list ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('');
      var codes = codesOf(ch.list);
      var chapterList = (state.catalog.lists || {})[ch.list];
      var noChapterNumber = ch.mode === 'field' || ch.mode === 'equip';
      if (noChapterNumber) {
        ch.code = '';
        ch.title = '';
      } else if (codes.indexOf(ch.code) < 0) {
        ch.code = codes[0] || '';
        ch.title = ch.code && chapterList ? (chapterList.codes[ch.code] || '') : '';
      }
      var cOpts = '<option value=""></option>' + codes.map(function (cd) {
        var t = ((chapterList && chapterList.codes[cd]) || '').slice(0, 28);
        return '<option value="' + esc(cd) + '"' + (cd === ch.code ? ' selected' : '') + '>' + esc(cd + ' - ' + t) + '</option>';
      }).join('');
      var modes = [['normal', 'عادی (شاخص گروهی)'], ['star', 'ستاره‌دار'], ['material', 'مصالح پای‌کار'], ['equip', 'تجهیز و برچیدن کارگاه (شاخص کلی)'], ['field', 'رشته‌ای (تبصره ۲)']];
      var mOpts = modes.map(function (m) { return '<option value="' + m[0] + '"' + (m[0] === ch.mode ? ' selected' : '') + '>' + m[1] + '</option>'; }).join('');
      var tOpts = '<option value="">— انتخاب —</option>' + codes.map(function (cd) {
        var t = ((chapterList && chapterList.codes[cd]) || '').slice(0, 28);
        return '<option value="' + esc(cd) + '"' + (cd === ch.materialTarget ? ' selected' : '') + '>' + esc(cd + ' - ' + t) + '</option>';
      }).join('');
      var chapterFieldDisabled = noChapterNumber ? ' disabled' : '';
      html += '<tr data-idx="' + i + '">';
      html += '<td>' + (i + 1) + '</td>';
      html += '<td><select data-f="list">' + lOpts + '</select></td>';
      html += '<td><select data-f="code"' + chapterFieldDisabled + '>' + cOpts + '</select></td>';
      html += '<td><input data-f="title" value="' + esc(ch.title || '') + '"' + chapterFieldDisabled + '></td>';
      html += '<td><select data-f="mode">' + mOpts + '</select></td>';
      html += '<td><select data-f="materialTarget"' + (ch.mode === 'material' ? '' : ' disabled') + '>' + tOpts + '</select></td>';
      html += '<td><button class="btn tiny danger" data-act="del">حذف</button></td>';
      html += '</tr>';
    }
    html += '</tbody></table>';
    wrap.innerHTML = html;
    wrap.querySelectorAll('select[data-f], input[data-f]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var tr = inp.closest('tr'); var idx = Number(tr.getAttribute('data-idx')); var f = inp.getAttribute('data-f');
        var cc = currentContract(); var chh = cc.chapters[idx]; if (!chh) return;
        var before = stateSnapshot();
        chh[f] = inp.value;
        if (f === 'list') {
          chh.code = ''; chh.materialTarget = '';
        } else if (f === 'code') {
          var l = (state.catalog.lists || {})[chh.list];
          chh.title = (l && l.codes[chh.code]) || '';
          var titleInput = tr.querySelector('input[data-f="title"]');
          if (titleInput) titleInput.value = chh.title;
        } else if (f === 'mode' && (chh.mode === 'field' || chh.mode === 'equip')) {
          chh.code = ''; chh.title = '';
        }
        if (f === 'list' || f === 'mode') renderChapters();
        renderStatusForm(); renderLines();
        recordHistoryChange(before);
        saveLocal();
      });
    });
    wrap.querySelectorAll('button[data-act="del"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.closest('tr').getAttribute('data-idx'));
        var before = stateSnapshot();
        var cc = currentContract(); cc.chapters.splice(idx, 1);
        renderChapters(); renderLines();
        recordHistoryChange(before);
        saveLocal();
      });
    });
  }

  function addChapter() {
    var c = currentContract(); if (!c) { alert('ابتدا قرارداد بسازید.'); return; }
    var lists = listNames(); if (!lists.length) { alert('ابتدا فایل‌های شاخص را بارگذاری کنید.'); return; }
    var list = lists[0]; var codes = codesOf(list);
    var code = codes[0] || '';
    var title = (state.catalog.lists[list].codes[code] || '');
    var before = stateSnapshot();
    c.chapters.push({ id: uid('ch'), list: list, code: code, title: title, mode: 'normal', materialTarget: '' });
    renderChapters(); renderLines();
    recordHistoryChange(before);
    saveLocal();
  }

  function syncPrev(c) {
    E.syncPreviousAmounts(c);
  }

  // ---------- statuses ----------
  function syncSuggestedFrom(c) {
    if (!c) return;
    for (var i = 0; i < c.statuses.length; i++) {
      var st = c.statuses[i];
      var sug = E.suggestStatusFromDate(c, i);
      if (sug && (!st.from || st.fromAuto === true)) {
        st.from = sug;
        st.fromAuto = true;
      }
    }
  }

  function renderStatusSelect() {
    var c = currentContract();
    var sel = $('status-select');
    if (!c) { sel.innerHTML = ''; return; }
    if (!c.statuses.length) { c.statuses.push({ id: uid('s'), no: '1', kind: 'موقت', from: '', to: '', fromAuto: true, lines: {} }); }
    syncSuggestedFrom(c);
    if (!ui.activeStatusId || !c.statuses.some(function (s) { return s.id === ui.activeStatusId; })) ui.activeStatusId = c.statuses[0].id;
    var html = '';
    for (var i = 0; i < c.statuses.length; i++) {
      var s = c.statuses[i];
      html += '<option value="' + s.id + '"' + (s.id === ui.activeStatusId ? ' selected' : '') + '>صورت‌وضعیت ' + esc(s.kind) + ' شماره ' + esc(s.no) + ' (' + esc(s.from || '?') + ' تا ' + esc(s.to || '?') + ')</option>';
    }
    sel.innerHTML = html;
  }

  function renderStatusForm() {
    syncSuggestedFrom(currentContract());
    var s = currentStatus();
    $('s-no').value = s ? s.no : '';
    $('s-kind').value = s ? s.kind : 'موقت';
    $('s-from').value = s ? s.from : '';
    $('s-to').value = s ? s.to : '';
    renderEquipmentIndexSummary();
  }

  function renderLines() {
    var c = currentContract(), s = currentStatus();
    var wrap = $('lines-wrap');
    if (!c || !s) { wrap.innerHTML = ''; return; }
    syncPrev(c);
    if (!c.chapters.length) { wrap.innerHTML = '<div class="hint">ابتدا فصول قرارداد را در صفحه قرارداد اضافه کنید.</div>'; return; }
    s.lines = s.lines || {};
    var html = '<table class="grid"><thead><tr><th>فصل</th><th>نوع</th><th>مبلغ صورت‌وضعیت فعلی (کل کارکرد تاکنون) (ریال)</th><th>مبلغ صورت‌وضعیت قبلی (ریال)</th></tr></thead><tbody>';
    for (var i = 0; i < c.chapters.length; i++) {
      var ch = c.chapters[i];
      var ln = s.lines[ch.id] || { current: '', prev: '' };
      var modeLabel = ch.mode === 'normal' ? 'عادی' : (ch.mode === 'star' ? 'ستاره‌دار' : (ch.mode === 'material' ? 'مصالح پای‌کار' : (ch.mode === 'equip' ? 'تجهیز و برچیدن' : 'رشته‌ای')));
      html += '<tr><td class="txt">' + esc((ch.code === '*' ? '' : ch.code + ' - ') + (ch.title || '')) + ' <span class="badge">' + esc(ch.list) + '</span></td>';
      html += '<td>' + modeLabel + '</td>';
      html += '<td><input data-ch="' + ch.id + '" data-f="current" value="' + esc(moneyInput(ln.current)) + '" placeholder="0" dir="ltr" inputmode="numeric" autocomplete="off" title="جمع تجمعی کارکرد تا این صورت‌وضعیت"></td>';
      html += '<td><input data-ch="' + ch.id + '" data-f="prev" value="' + esc(moneyInput(ln.prev)) + '" placeholder="0" dir="ltr" disabled title="خودکار: مبلغ صورت‌وضعیت فعلی صورت‌وضعیت پیشین (صورت‌وضعیت ۱: صفر)"></td></tr>';
    }
    html += '</tbody></table>';
    wrap.innerHTML = html;
    wrap.querySelectorAll('input[data-ch]').forEach(function (inp) {
      var editBefore = null, editRecorded = false;
      inp.addEventListener('focus', function () { editBefore = stateSnapshot(); editRecorded = false; });
      inp.addEventListener('blur', function () { editBefore = null; editRecorded = false; });
      inp.addEventListener('input', function () {
        var st = currentStatus(); if (!st) return;
        var before = editRecorded ? null : (editBefore || stateSnapshot());
        st.lines = st.lines || {};
        var id = inp.getAttribute('data-ch');
        if (!st.lines[id]) st.lines[id] = { current: '', prev: '' };
        var val = moneyInput(inp.value);
        inp.value = val;
        st.lines[id][inp.getAttribute('data-f')] = val;
        syncPrev(currentContract());
        if (before) {
          recordHistoryChange(before);
          editRecorded = before !== stateSnapshot();
        }
        saveLocal();
      });
    });
  }

  function bindStatusFields() {
    [['s-no', 'no'], ['s-kind', 'kind'], ['s-from', 'from'], ['s-to', 'to']].forEach(function (f) {
      $(f[0]).addEventListener('change', function () {
        var s = currentStatus(); if (!s) return;
        var before = stateSnapshot();
        s[f[1]] = $(f[0]).value;
        if (f[1] === 'from') s.fromAuto = false;
        if (f[1] === 'to') syncSuggestedFrom(currentContract());
        renderStatusSelect();
        if (f[1] === 'to') renderStatusForm();
        renderEquipmentIndexSummary();
        recordHistoryChange(before);
        saveLocal();
      });
    });
  }

  // ---------- compute ----------
  function splitDaysByPeriod(from, to) {
    var a = E.dateToJdn(from), b = E.dateToJdn(to), out = [];
    var y = from.y, q = E.quarterOfMonth(from.m), guard = 0;
    while (guard++ < 400) {
      var qs = E.dateToJdn(E.quarterStart(y, q)), qe = E.dateToJdn(E.quarterEnd(y, q));
      if (qs > b) break;
      var x1 = Math.max(a, qs), x2 = Math.min(b, qe);
      if (x1 <= x2) {
        if (E.isSplitPeriod(y, q)) {
          var ms = E.monthList(q, y) || [];
          for (var i = 0; i < ms.length; i++) {
            var m = ms[i][0], nm = ms[i][1];
            var msj = E.j2d(y, m, 1), mej = E.j2d(y, m, E.monthLen(y, m));
            var a2 = Math.max(x1, msj), b2 = Math.min(x2, mej);
            if (a2 <= b2) out.push({ y: y, q: q, month: m, pkey: nm, days: b2 - a2 + 1 });
          }
        } else {
          out.push({ y: y, q: q, month: 0, pkey: String(q), days: x2 - x1 + 1 });
        }
      }
      if (q === 4) { y++; q = 1; } else q++;
    }
    return out;
  }

  function computeStatusList(c) {
    syncPrev(c);
    var out = [];
    for (var i = 0; i < c.statuses.length; i++) {
      var st = c.statuses[i];
      var res;
      try { res = E.computeSheet(state.catalog, c, st); }
      catch (err) { res = { ok: false, messages: [{ level: 'error', text: 'خطای محاسبه: ' + err.message }], rows: [], summary: [], total: '0', totalDays: 0 }; }
      out.push({ st: st, index: i, res: res });
    }
    return out;
  }

  function equipmentFallbackAuditHtml(audit) {
    if (!audit) return '';
    var statusLabels = { applied: 'جانشین اعمال شد', blocked: 'جانشین مسدود شد', not_enabled: 'جانشین فعال نیست', not_used_total_available: 'شاخص کلی موجود است؛ جانشین استفاده نشد' };
    var level = audit.status === 'blocked' ? 'error' : (audit.status === 'applied' ? 'warn' : 'info');
    var html = '<div class="card equipment-fallback-audit"><h3>ممیزی شاخص تجهیز و برچیدن</h3>';
    html += '<div class="msg ' + level + '">' + esc(statusLabels[audit.status] || audit.status) + (audit.reason ? ' — ' + esc(audit.reason) : '') + '</div>';
    if (audit.selectedDiscipline || audit.civilDiscipline || audit.formula) {
      html += '<div class="audit-meta">رشتهٔ برتر برآورد: ' + esc(audit.selectedDiscipline || '—') + (audit.selectedEstimate ? '؛ برآورد اولیه: ' + esc(rial(audit.selectedEstimate)) + ' ریال' : '');
      html += '؛ مرجع برآورد اولیه: ' + esc(audit.selectedReference || '—');
      html += ' — رشتهٔ عمرانی: ' + esc(audit.civilDiscipline || '—') + (audit.baseValue ? ' — شاخص مبنای جانشین: ' + esc(audit.baseValue) : '') + '</div>';
      var auditTotalAmount = E.enDigits(String(audit.totalEquipmentAmount || '')).replace(/[^\d-]/g, '');
      if (auditTotalAmount) html += '<div class="audit-meta">مبلغ کل تجهیز و برچیدن کارگاه: ' + esc(rial(auditTotalAmount)) + ' ریال</div>';
      if (audit.formula) html += '<div class="audit-meta">فرمول: ' + esc(audit.formula) + '</div>';
      if (audit.selectedSourceFiles && audit.selectedSourceFiles.length) html += '<div class="audit-meta">فایل‌های رشتهٔ منتخب: ' + esc(audit.selectedSourceFiles.join('، ')) + '</div>';
      if (audit.civilSourceFiles && audit.civilSourceFiles.length) html += '<div class="audit-meta">فایل‌های رشتهٔ عمرانی: ' + esc(audit.civilSourceFiles.join('، ')) + '</div>';
    }
    if (audit.periods && audit.periods.length) {
      html += '<div class="table-wrap"><table class="grid"><thead><tr><th>دورهٔ منتشرشده</th><th>شاخص رشتهٔ منتخب</th><th>فایل منبع منتخب</th><th>شاخص رشتهٔ عمرانی</th><th>فایل منبع عمرانی</th><th>میانگین دقیق</th></tr></thead><tbody>';
      for (var i = 0; i < audit.periods.length; i++) {
        var p = audit.periods[i];
        html += '<tr><td>' + esc(p.label) + '</td><td dir="ltr">' + esc(p.selectedValue) + '</td><td class="txt">' + esc(p.selectedSource) + '</td><td dir="ltr">' + esc(p.civilValue) + '</td><td class="txt">' + esc(p.civilSource) + '</td><td dir="ltr">' + esc(p.meanValue) + '</td></tr>';
      }
      html += '</tbody></table></div>';
    }
    html += '</div>';
    return html;
  }

  function buildPrintArea() {
    var c = currentContract();
    var area = $('print-area');
    if (!area) return;
    if (!c || !ui.result) { area.innerHTML = ''; return; }
    var list = computeStatusList(c);
    var html = table1Html(c, list);
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (E.parseDate(it.st.from) && E.parseDate(it.st.to) && it.res.rows && it.res.rows.length) html += table2Html(c, it.st, it.res, true);
      html += equipmentFallbackAuditHtml(it.res.equipmentFallback);
    }
    area.innerHTML = html;
  }

  function buildSelectedSeriesPrintArea() {
    var series = ui.selectedSeriesKey && state.catalog.series && state.catalog.series[ui.selectedSeriesKey];
    var area = $('print-area');
    if (!series || !area) return false;
    var observations = seriesObservationRows(series);
    observations.sort(function (a, b) {
      var yearDifference = Number(E.enDigits(String(a.year))) - Number(E.enDigits(String(b.year)));
      if (yearDifference) return yearDifference;
      var yearLabelOrder = String(a.year).localeCompare(String(b.year), 'fa');
      return yearLabelOrder || seriesPeriodOrder(a.period) - seriesPeriodOrder(b.period) || String(a.period).localeCompare(String(b.period), 'fa');
    });
    var coverage = E.seriesCoverage(series), provenanceByYear = Object.create(null), sourceFiles = Object.create(null);
    var recordedCount = 0, unavailableCount = 0;
    for (var i = 0; i < observations.length; i++) {
      var observation = observations[i], year = String(observation.year);
      if (!provenanceByYear[year]) provenanceByYear[year] = { recorded: 0, unavailable: 0 };
      if (observation.sourceRecorded && hasRecordedIndexSource(observation.source)) {
        provenanceByYear[year].recorded++;
        recordedCount++;
        sourceFiles[observation.source] = true;
      } else {
        provenanceByYear[year].unavailable++;
        unavailableCount++;
      }
    }
    var years = Object.keys(provenanceByYear).sort(function (a, b) {
      return Number(E.enDigits(a)) - Number(E.enDigits(b)) || a.localeCompare(b, 'fa');
    });
    var kindLabel = series.kind === 'group' ? 'فصلی' : (series.kind === 'field' ? 'رشته‌ای' : 'کلی');
    var html = '<section class="index-series-print-report" dir="rtl"><h1>گزارش سری شاخص منتخب</h1>';
    html += '<h2>' + esc(seriesDisplayName(series)) + '</h2>';
    html += '<div class="index-series-print-meta">';
    html += '<span><b>نوع سری</b>' + esc(kindLabel) + '</span>';
    html += '<span><b>فهرست بها / رشته</b>' + esc(series.list && series.list !== '*' ? series.list : '—') + '</span>';
    html += '<span><b>کد</b>' + esc(series.code && series.code !== '*' ? series.code : '—') + '</span>';
    html += '<span><b>عنوان</b>' + esc(series.title || '—') + '</span>';
    html += '<span><b>کلید سری</b><span dir="ltr">' + esc(series.key || ui.selectedSeriesKey) + '</span></span>';
    html += '<span><b>تعداد مشاهدات</b>' + observations.length + '</span></div>';
    html += '<h3>پوشش دوره‌ای</h3><div class="hint">دوره‌های ماهانه فقط برای انتشار مستقل ماهانه سنجیده می‌شوند.</div>';
    html += '<table class="grid"><thead><tr><th>سال</th><th>سه‌ماهه موجود</th><th>سه‌ماهه مفقود</th><th>ماه مستقل موجود</th><th>ماه مستقل مفقود</th></tr></thead><tbody>';
    if (coverage.length) {
      for (var ci = 0; ci < coverage.length; ci++) {
        var coverageRow = coverage[ci];
        html += '<tr><td>' + esc(coverageRow.year) + '</td><td>' + esc(coverageRow.quarterlyAvailable.join('، ') || '—') + '</td><td>' + esc(coverageRow.quarterlyMissing.join('، ') || '—') + '</td><td>' + esc(coverageRow.monthlyAvailable.join('، ') || '—') + '</td><td>' + esc(coverageRow.monthlyMissing.join('، ') || '—') + '</td></tr>';
      }
    } else html += '<tr><td colspan="5">پوشش دوره‌ای ثبت نشده است.</td></tr>';
    html += '</tbody></table>';
    var fileNames = Object.keys(sourceFiles).sort(function (a, b) { return a.localeCompare(b, 'fa'); });
    html += '<h3>خلاصهٔ منشأ داده</h3><p>منبع ثبت‌شده: ' + recordedCount + ' مشاهده؛ منبع ثبت‌نشده: ' + unavailableCount + ' مشاهده؛ فایل‌های منبع یکتا: ' + fileNames.length + '</p>';
    html += '<p><b>فایل‌های منبع ثبت‌شده:</b> ' + esc(fileNames.join('، ') || '—') + '</p>';
    html += '<table class="grid"><thead><tr><th>سال</th><th>با نام فایل منبع</th><th>نام فایل منبع در دسترس نیست</th></tr></thead><tbody>';
    if (years.length) {
      for (var yi = 0; yi < years.length; yi++) {
        var yearCounts = provenanceByYear[years[yi]];
        html += '<tr><td>' + esc(years[yi]) + '</td><td>' + yearCounts.recorded + '</td><td>' + yearCounts.unavailable + '</td></tr>';
      }
    } else html += '<tr><td colspan="3">مشاهده‌ای برای خلاصهٔ منشأ ثبت نشده است.</td></tr>';
    html += '</tbody></table><h3>همهٔ مشاهدات به ترتیب سال و دوره</h3>';
    html += '<table class="grid index-series-observations"><thead><tr><th>سال</th><th>دوره</th><th>نوع انتشار</th><th>مقدار شاخص</th><th>نام فایل منبع</th><th>یادداشت</th></tr></thead><tbody>';
    if (observations.length) {
      for (var oi = 0; oi < observations.length; oi++) {
        var item = observations[oi], quarterly = /^[1-4]$/.test(String(item.period));
        var printNotesByYear = series.obsNotes && series.obsNotes[String(item.year)] || {};
        var printObservationNote = printNotesByYear[String(item.period)] || '';
        html += '<tr><td>' + esc(item.year) + '</td><td>' + esc(quarterly ? 'سه‌ماهه ' + item.period : item.period) + '</td><td>' + (quarterly ? 'سه‌ماهه رسمی' : 'ماه مستقل') + '</td><td dir="ltr">' + esc(item.value.toFixed(1)) + '</td><td class="txt">' + esc(item.sourceRecorded ? item.source : SOURCE_UNAVAILABLE_LABEL) + '</td><td class="txt index-observation-note">' + esc(printObservationNote || '—') + '</td></tr>';
      }
    } else html += '<tr><td colspan="6">برای این سری مشاهده‌ای ثبت نشده است.</td></tr>';
    html += '</tbody></table></section>';
    area.innerHTML = html;
    return true;
  }

  function preflightTarget(message) {
    if (/تاریخ بازه|تاریخ پایان بازه|صورت‌وضعیت موجود نیست/.test(message)) return 'status';
    if (/تاریخ شروع|مدت پیمان|دوره مبنای پیمان|برآورد|جانشین|رشتهٔ عمرانی|اجازه استفاده از سری‌های مشکوک/.test(message)) return 'contract';
    if (/ردیف مصالح پای‌کار|فصل |کد فصل|فهرست بها/.test(message)) return 'chapters';
    if (/شاخص|سری|مدرک/.test(message)) return 'index';
    return 'status';
  }

  function addPreflightItem(items, level, text, target) {
    if (items.some(function (item) { return item.level === level && item.text === text; })) return;
    items.push({ level: level, text: text, target: target || preflightTarget(text) });
  }

  function showCalculationPreflight() {
    var c = currentContract(), s = currentStatus(), items = [], basicBlock = false;
    if (!c) { addPreflightItem(items, 'error', 'قراردادی برای محاسبه انتخاب نشده است.', 'contract'); basicBlock = true; }
    if (!s) { addPreflightItem(items, 'error', 'صورت‌وضعیت جاری انتخاب نشده است.', 'status'); basicBlock = true; }
    var checkContract = null, checkStatus = null;
    if (c) {
      try {
        checkContract = JSON.parse(JSON.stringify(c));
        E.syncPreviousAmounts(checkContract);
        checkStatus = (checkContract.statuses || []).filter(function (status) { return s && status.id === s.id; })[0] || null;
      } catch (cloneError) {
        addPreflightItem(items, 'error', 'داده‌های قرارداد برای پیش‌بررسی قابل خواندن نیستند: ' + cloneError.message, 'contract');
        basicBlock = true;
      }
      if (s && checkContract && !checkStatus) {
        addPreflightItem(items, 'error', 'صورت‌وضعیت جاری در قرارداد پیدا نشد.', 'status');
        basicBlock = true;
      }
      if (!c.chapters || !c.chapters.length) {
        addPreflightItem(items, 'error', 'هیچ فصلی به قرارداد اضافه نشده است.', 'chapters');
        basicBlock = true;
      }
    }
    if (c && s && checkContract && checkStatus) {
      if (c.chapters && c.chapters.length) {
        var hasAmounts = c.chapters.some(function (chapter) {
          var line = (checkStatus.lines || {})[chapter.id];
          return line && (E.parseMoney(line.current) !== 0n || E.parseMoney(line.prev) !== 0n);
        });
        if (!hasAmounts) addPreflightItem(items, 'warn', 'برای هیچ‌یک از فصول مبلغ کارکرد ثبت نشده است.', 'status');
      }
      try {
        var preview = E.computeSheet(state.catalog, checkContract, checkStatus);
        (preview.messages || []).forEach(function (message) {
          addPreflightItem(items, message.level === 'error' ? 'error' : 'warn', message.text);
        });
      } catch (err) {
        addPreflightItem(items, 'error', 'پیش‌بررسی شاخص‌ها و داده‌های جاری انجام نشد: ' + err.message, 'index');
      }
    }

    var blocked = items.filter(function (item) { return item.level === 'error'; }).length;
    var warned = items.filter(function (item) { return item.level === 'warn'; }).length;
    var targets = { contract: 'قرارداد', chapters: 'فصول', status: 'صورت‌وضعیت', index: 'شاخص‌ها' };
    var html = '<div class="card calculation-preflight"><h3>پیش‌بررسی محاسبه</h3>';
    if (blocked) html += '<div class="msg error">' + blocked + ' مورد مسدودکننده پیدا شد؛ ممکن است محاسبه متوقف یا بخشی از آن ناقص شود.</div>';
    else if (warned) html += '<div class="msg warn">' + warned + ' هشدار پیدا شد؛ می‌توانید اصلاح کنید یا ادامه دهید.</div>';
    else html += '<div class="msg ok">مورد مسدودکننده یا هشدار شناسایی نشد.</div>';
    if (items.length) {
      html += '<ul class="preflight-list">';
      items.forEach(function (item) {
        html += '<li class="msg ' + (item.level === 'error' ? 'error' : 'warn') + '"><span><strong>' + (item.level === 'error' ? 'مسدودکننده' : 'هشدار') + ':</strong> ' + esc(item.text) + '</span>';
        html += '<button type="button" class="btn tiny" data-preflight-tab="' + item.target + '">رفتن به ' + targets[item.target] + '</button></li>';
      });
      html += '</ul>';
    }
    if (basicBlock) html += '<div class="hint">ابتدا موارد پایهٔ بالا را اصلاح کنید و سپس پیش‌بررسی را دوباره اجرا کنید.</div>';
    else html += '<div class="row preflight-actions"><button type="button" id="btn-preflight-continue" class="btn primary">ادامه و مشاهده نتیجه محاسبه</button></div>';
    html += '</div>';
    $('calculation-preflight').innerHTML = html;
    preflightState = { contractId: c && c.id, statusId: s && s.id, snapshot: stateSnapshot(), canContinue: !basicBlock };
  }

  function performCalculation() {
    var c = currentContract(), s = currentStatus();
    if (!c) { alert('ابتدا در صفحه قرارداد، قرارداد را بسازید.'); return; }
    if (!s) { alert('صورت‌وضعیت موجود نیست.'); return; }
    if (!c.chapters.length) { alert('هیچ فصلی به قرارداد اضافه نشده است.'); return; }
    syncPrev(c);
    var res;
    try { res = E.computeSheet(state.catalog, c, s); }
    catch (err) { alert('خطای محاسبه: ' + err.message); return; }
    ui.result = { contractId: c.id, statusId: s.id, res: res };
    renderResults();
    activateTab('adjustment');
  }

  function msgHtml(messages) {
    if (!messages || !messages.length) return '<div class="msg ok">محاسبه بدون هشدار انجام شد.</div>';
    return messages.map(function (m) { return '<div class="msg ' + (m.level === 'error' ? 'error' : 'warn') + '">' + esc(m.text) + '</div>'; }).join('');
  }

  function statusAdjustmentChartHtml(statusList) {
    if (!statusList || !statusList.length) return '';
    var statuses = statusList.map(function (item, index) {
      var rawTotal = item.res && item.res.total != null ? String(item.res.total) : '';
      var available = !!(item.res && item.res.ok === true && /^-?\d+$/.test(rawTotal));
      return {
        no: item.st.no || String(index + 1),
        available: available,
        total: available ? E.parseMoney(rawTotal) : null
      };
    });
    var validTotals = statuses.filter(function (item) { return item.available; }).map(function (item) { return item.total; });
    var width = Math.max(680, statuses.length * 120 + 160), height = 324;
    var left = 142, right = width - 30, top = 30, bottom = 242;
    var xFor = function (index) { return statuses.length === 1 ? (left + right) / 2 : left + index * (right - left) / (statuses.length - 1); };
    var html = '<section class="card noprint status-adjustment-chart"><h3>مجموع مبلغ تعدیل به تفکیک صورت‌وضعیت</h3>';
    html += '<div class="hint">مبالغ بر اساس نتیجهٔ محاسبهٔ هر صورت‌وضعیت، به ترتیب قرارداد (ریال) نمایش داده می‌شود.</div>';
    html += '<div class="adjustment-chart-scroll"><svg class="adjustment-chart-svg" viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height + '" role="img" aria-label="نمودار مجموع مبلغ تعدیل صورت‌وضعیت‌ها به ترتیب قرارداد">';
    html += '<title>مجموع مبلغ تعدیل به تفکیک صورت‌وضعیت</title>';
    if (validTotals.length) {
      var min = validTotals[0], max = validTotals[0];
      for (var i = 1; i < validTotals.length; i++) {
        if (validTotals[i] < min) min = validTotals[i];
        if (validTotals[i] > max) max = validTotals[i];
      }
      var range = max - min;
      var padding = range === 0n ? (max < 0n ? -max : max) / 10n : range / 10n;
      if (padding < 1n) padding = 1n;
      var domainMin = min - padding, domainMax = max + padding, domainRange = domainMax - domainMin;
      var yFor = function (value) {
        var scaled = Number((value - domainMin) * 100000n / domainRange) / 100000;
        return bottom - scaled * (bottom - top);
      };
      for (var tickIndex = 0; tickIndex <= 4; tickIndex++) {
        var tickValue = domainMax - domainRange * BigInt(tickIndex) / 4n;
        var tickY = top + tickIndex * (bottom - top) / 4;
        html += '<line class="chart-gridline" x1="' + left + '" y1="' + tickY + '" x2="' + right + '" y2="' + tickY + '"></line>';
        html += '<text class="chart-axis-value" x="' + (left - 12) + '" y="' + (tickY + 4) + '" text-anchor="end" direction="ltr">' + esc(rial(tickValue.toString())) + '</text>';
      }
      var run = [];
      function flushRun() {
        if (run.length > 1) {
          var points = run.map(function (point) { return point.x + ',' + point.y; }).join(' ');
          html += '<polyline class="chart-line" points="' + points + '"></polyline>';
        }
        run = [];
      }
      for (var p = 0; p < statuses.length; p++) {
        if (statuses[p].available) run.push({ x: xFor(p), y: yFor(statuses[p].total) });
        else flushRun();
      }
      flushRun();
    } else {
      html += '<text class="chart-empty" x="' + ((left + right) / 2) + '" y="' + ((top + bottom) / 2) + '" text-anchor="middle">هیچ نتیجهٔ محاسبهٔ معتبری برای نمایش وجود ندارد.</text>';
    }
    for (var j = 0; j < statuses.length; j++) {
      var point = statuses[j], x = xFor(j);
      if (point.available) {
        var cy = validTotals.length ? yFor(point.total) : bottom;
        html += '<circle class="chart-point" cx="' + x + '" cy="' + cy + '" r="5"><title>صورت‌وضعیت شماره ' + esc(point.no) + ': ' + esc(rial(point.total.toString())) + ' ریال</title></circle>';
      } else {
        html += '<text class="chart-unavailable-mark" x="' + x + '" y="' + (bottom + 5) + '" text-anchor="middle" aria-hidden="true">×</text>';
      }
      html += '<text class="chart-status-label" x="' + x + '" y="' + (bottom + 25) + '" text-anchor="middle">شماره ' + esc(point.no) + '</text>';
      if (!point.available) html += '<text class="chart-unavailable-label" x="' + x + '" y="' + (bottom + 47) + '" text-anchor="middle">در دسترس نیست</text>';
    }
    html += '</svg></div><div class="adjustment-chart-values" aria-label="مبالغ دقیق هر صورت‌وضعیت">';
    statuses.forEach(function (item) {
      html += '<div class="adjustment-chart-value' + (item.available ? '' : ' unavailable') + '"><strong>صورت‌وضعیت شماره ' + esc(item.no) + '</strong><span>' + (item.available ? esc(rial(item.total.toString())) + ' ریال' : 'در دسترس نیست') + '</span></div>';
    });
    html += '</div></section>';
    return html;
  }

  function statusAdjustmentComparisonHtml(selected, statusList) {
    if (!selected) return '';
    var contract = currentContract();
    var contractId = contract && contract.id;
    if (ui.comparisonContractId !== contractId || ui.comparisonStatusForId !== selected.st.id) {
      ui.comparisonContractId = contractId;
      ui.comparisonStatusForId = selected.st.id;
      ui.comparisonStatusId = null;
    }
    var earlierStatuses = statusList.filter(function (item) { return item.index < selected.index; });
    var previous = null;
    if (earlierStatuses.length) {
      for (var bi = 0; bi < earlierStatuses.length; bi++) {
        if (earlierStatuses[bi].st.id === ui.comparisonStatusId) previous = earlierStatuses[bi];
      }
      if (!previous) previous = earlierStatuses[earlierStatuses.length - 1];
      ui.comparisonStatusId = previous.st.id;
    } else ui.comparisonStatusId = null;

    var currentAmounts = Object.create(null), previousAmounts = Object.create(null), lists = [];
    function collect(summary, target) {
      (summary || []).forEach(function (item) {
        var name = String(item.list || '');
        target[name] = E.parseMoney(item.amount);
        if (lists.indexOf(name) < 0) lists.push(name);
      });
    }
    collect(selected.res.summary, currentAmounts);
    if (previous) collect(previous.res.summary, previousAmounts);
    if (!previous || (ui.comparisonSortMode !== 'change' && ui.comparisonSortMode !== 'alphabetical')) ui.comparisonSortMode = 'alphabetical';
    lists.sort(function (a, b) {
      if (ui.comparisonSortMode === 'change') {
        var aCurrent = currentAmounts[a] || 0n, aPrior = previousAmounts[a] || 0n;
        var bCurrent = currentAmounts[b] || 0n, bPrior = previousAmounts[b] || 0n;
        var aChange = aCurrent - aPrior, bChange = bCurrent - bPrior;
        if (aChange < 0n) aChange = -aChange;
        if (bChange < 0n) bChange = -bChange;
        if (aChange > bChange) return -1;
        if (aChange < bChange) return 1;
      }
      return a.localeCompare(b, 'fa');
    });

    var selectedLabel = 'صورت‌وضعیت ' + (selected.st.kind || '') + ' شماره ' + (selected.st.no || '');
    var previousLabel = previous ? 'صورت‌وضعیت ' + (previous.st.kind || '') + ' شماره ' + (previous.st.no || '') : 'صورت‌وضعیت قبلی';
    ui.statusComparisonExport = {
      contractId: contractId,
      selectedStatusId: selected.st.id,
      selectedLabel: selectedLabel,
      previousLabel: previous ? previousLabel : '',
      noPrevious: !previous,
      rows: []
    };
    var html = '<div class="card noprint status-adjustment-comparison"><h3>مقایسه مبلغ تعدیل به تفکیک فهرست بها</h3>';
    html += '<div class="row comparison-controls"><button type="button" id="btn-export-status-comparison" class="btn tiny">خروجی Excel مقایسه</button>';
    if (previous) {
      html += '<label class="comparison-sort" for="comparison-sort-select">ترتیب فهرست‌ها<select id="comparison-sort-select" class="input small" aria-label="ترتیب فهرست‌های مقایسه">';
      html += '<option value="alphabetical"' + (ui.comparisonSortMode === 'alphabetical' ? ' selected' : '') + '>الفبایی</option>';
      html += '<option value="change"' + (ui.comparisonSortMode === 'change' ? ' selected' : '') + '>تغییر مطلق؛ بیشترین ابتدا</option></select></label>';
    }
    html += '</div>';
    if (earlierStatuses.length) {
      html += '<label class="comparison-baseline" for="comparison-baseline-select">مقایسه با صورت‌وضعیت';
      html += '<select id="comparison-baseline-select" class="input small" aria-label="صورت‌وضعیت مبنای مقایسه">';
      for (var oi = 0; oi < earlierStatuses.length; oi++) {
        var optionStatus = earlierStatuses[oi].st;
        var optionLabel = 'صورت‌وضعیت ' + (optionStatus.kind || '') + ' شماره ' + (optionStatus.no || '');
        html += '<option value="' + esc(optionStatus.id) + '"' + (optionStatus.id === previous.st.id ? ' selected' : '') + '>' + esc(optionLabel) + '</option>';
      }
      html += '</select></label>';
    } else html += '<div class="msg info">' + esc(selectedLabel) + ' نخستین صورت‌وضعیت قرارداد است؛ هیچ صورت‌وضعیت قبلی برای مقایسه وجود ندارد.</div>';
    if (!lists.length) {
      html += '<div class="hint">برای ' + esc(selectedLabel) + (previous ? ' و ' + esc(previousLabel) : '') + ' مبلغ تعدیلی به تفکیک فهرست ثبت نشده است.</div></div>';
      return html;
    }
    html += '<div class="table-wrap"><table class="grid"><thead><tr><th>فهرست بها</th><th>' + esc(previousLabel) + ' (ریال)</th><th>' + esc(selectedLabel) + ' (ریال)</th><th>تغییر مطلق (ریال)</th></tr></thead><tbody>';
    for (var i = 0; i < lists.length; i++) {
      var name = lists[i], current = currentAmounts[name] || 0n;
      var exportRow = { list: name, baseline: null, selected: current, change: null };
      html += '<tr><td class="txt">' + esc(name) + '</td>';
      if (previous) {
        var prior = previousAmounts[name] || 0n;
        var change = current - prior;
        if (change < 0n) change = -change;
        exportRow.baseline = prior;
        exportRow.change = change;
        html += '<td dir="ltr">' + rial(prior.toString()) + '</td><td dir="ltr">' + rial(current.toString()) + '</td><td dir="ltr">' + rial(change.toString()) + '</td>';
      } else html += '<td>—</td><td dir="ltr">' + rial(current.toString()) + '</td><td>—</td>';
      ui.statusComparisonExport.rows.push(exportRow);
      html += '</tr>';
    }
    html += '</tbody></table></div></div>';
    return html;
  }

  function clearComputedResult() {
    ui.result = null;
    renderResults();
    buildPrintArea();
  }

  function renderResults() {
    var box = $('results');
    var c = currentContract(), s = currentStatus();
    if (!c || !s) { box.innerHTML = '<div class="hint">صورت‌وضعیت موجود نیست.</div>'; return; }
    if (!ui.result || ui.result.contractId !== c.id || ui.result.statusId !== s.id) { box.innerHTML = '<div class="hint">هنوز محاسبه‌ای انجام نشده است.</div>'; return; }
    var list = computeStatusList(c);
    var sel = null;
    for (var i = 0; i < list.length; i++) if (list[i].st.id === s.id) sel = list[i];
    if (!sel) { box.innerHTML = ''; return; }
    var html = '<div class="card noprint"><h2>پیام‌ها (صورت‌وضعیت ' + esc(s.kind) + ' شماره ' + esc(s.no) + ')</h2>' + msgHtml(sel.res.messages);
    html += '<label class="status-calculation-note-label">یادداشت این صورت‌وضعیت (اختیاری)<textarea class="input status-calculation-note" data-contract-id="' + esc(c.id) + '" data-status-id="' + esc(s.id) + '" rows="3" placeholder="یادداشت اختیاری">' + esc(s.note || '') + '</textarea></label></div>';
    html += statusAdjustmentChartHtml(list);
    html += statusAdjustmentComparisonHtml(sel, list);
    html += table1Html(c, list);
    if (sel.res.rows && sel.res.rows.length) html += table2Html(c, s, sel.res, false);
    else html += '<div class="hint">برای صورت‌وضعیت انتخاب‌شده ردیف قابل محاسبه‌ای وجود ندارد.</div>';
    html += equipmentFallbackAuditHtml(sel.res.equipmentFallback);
    box.innerHTML = html;
    buildPrintArea();
  }

  function statusSegs(st) {
    var f = E.parseDate(st.from), t = E.parseDate(st.to);
    if (!f || !t) return { ok: false, segs: [], days: 0 };
    if (E.dateToJdn(t) < E.dateToJdn(f)) return { ok: false, segs: [], days: 0 };
    var segs = splitDaysByPeriod(f, t);
    var days = 0;
    for (var i = 0; i < segs.length; i++) days += segs[i].days;
    return { ok: days > 0, segs: segs, days: days };
  }

  function signatureBlock(c) {
    var roles = [
      ['پیمانکار', c.contractor],
      ['ناظر', c.consultant],
      ['مشاور', c.consultant],
      ['کارفرما', c.employer]
    ];
    var h = '<div class="sig-grid">';
    for (var i = 0; i < roles.length; i++) {
      h += '<div class="sig-box">';
      h += '<div class="sig-role">' + esc(roles[i][0]) + '</div>';
      h += '<div class="sig-name">' + (roles[i][1] ? esc(roles[i][1]) : '&nbsp;') + '</div>';
      h += '<div class="sig-space"></div>';
      h += '<div class="sig-date">تاریخ و مهر: ........................</div>';
      h += '</div>';
    }
    h += '</div>';
    return h;
  }

  function basePeriodCaption(base) {
    if (!base) return '';
    if (base.kind === 'quarter') return 'دوره سه‌ماهه ' + base.quarter + ' سال ' + base.year;
    if (base.kind === 'month') return base.month + ' سال ' + base.year;
    if (base.kind === 'average') return 'میانگین ' + (base.months || []).join('، ') + ' سال ' + base.year;
    return base.label || '';
  }

  function printHeaderHtml(c, tableNo) {
    var title = tableNo === 1 ? 'جدول شماره ۱ — محاسبه تعدیل آحاد بهای پیمان' : 'جدول شماره ۲ — محاسبه تعدیل آحاد بهای پیمان';
    var h = '<div class="print-header">';
    h += '<div class="print-header-side contractor">';
    h += '<div class="print-logo-box">' + (c.contractorLogo ? '<img src="' + esc(c.contractorLogo) + '" alt="">' : '<span class="print-logo-empty">لوگوی پیمانکار</span>') + '</div>';
    h += '<div class="print-name-box"><span class="print-field-label">نام پیمانکار</span><span class="print-field-value">' + esc(c.contractor || '') + '</span></div>';
    h += '</div>';
    h += '<div class="print-header-center">';
    h += '<div class="print-title"><div class="print-title-small">بخش‌نامه تعدیل آحاد بهای پیمان · شماره ۱۰۱/۱۷۳۰۷۳</div><div class="print-title-main">' + title + '</div></div>';
    h += '<div class="print-contract-box"><span class="print-field-label">شماره قرارداد</span><span class="print-field-value">' + esc(c.contractNo || '') + '</span></div>';
    h += '</div>';
    h += '<div class="print-header-side employer">';
    h += '<div class="print-logo-box">' + (c.employerLogo ? '<img src="' + esc(c.employerLogo) + '" alt="">' : '<span class="print-logo-empty">لوگوی کارفرما</span>') + '</div>';
    h += '<div class="print-name-box"><span class="print-field-label">نام کارفرما</span><span class="print-field-value">' + esc(c.employer || '') + '</span></div>';
    h += '</div>';
    h += '</div>';
    return h;
  }

  function printRepeatHeaderRows(c, tableNo, colspan, title, statusNote) {
    var noteText = String(statusNote || '');
    var noteHtml = noteText.trim() ? '<div class="status-print-note"><strong>یادداشت صورت‌وضعیت:</strong> ' + esc(noteText) + '</div>' : '';
    return '<tr class="print-masthead-row"><th class="print-masthead-cell" colspan="' + colspan + '">' + printHeaderHtml(c, tableNo) + '</th></tr>' +
      '<tr class="print-title-row"><th colspan="' + colspan + '">' + esc(title) + noteHtml + '</th></tr>';
  }

  function amountTotals(rows) {
    var seen = {}, cur = 0n, prev = 0n, diff = 0n;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var key = r.chapterId || (r.list + '|' + r.code + '|' + r.title);
      if (seen[key]) continue;
      seen[key] = true;
      cur += E.parseMoney(r.cur);
      prev += E.parseMoney(r.prev);
      diff += E.parseMoney(r.diff);
    }
    return { cur: cur.toString(), prev: prev.toString(), diff: diff.toString() };
  }

  function table1Html(c, list) {
    var n = list.length;
    var lastIdx = n - 1;
    var lastSt = list[lastIdx].st;
    var lastRes = list[lastIdx].res;
    var prevDate = lastIdx === 0 ? (c.startDate || '') : (c.statuses[lastIdx - 1].to || '');
    var lastDays = lastRes.totalDays || statusSegs(lastSt).days || 0;
    var base = E.resolveBasePeriod(c);
    var baseLabel = base ? base.label : ('سه‌ماهه ' + c.baseQuarter + ' سال ' + c.baseYear);
    var title = 'جدول ۱: خلاصه اطلاعات تعدیل صورت‌وضعیت‌ها';
    var h = '<div class="card print-page"><h2 class="screen-only-title">' + title + '</h2>';
    h += '<table class="grid"><thead class="print-repeat-head">' + printRepeatHeaderRows(c, 1, 2, title) + '</thead><tbody>'; 
    h += '<tr><th colspan="2">۱. مشخصات پیمان</th></tr>';
    h += '<tr><td class="txt">۱-۱ موضوع پیمان</td><td>' + esc(c.title) + '</td></tr>';
    h += '<tr><td class="txt">۲-۱ نام کارفرما</td><td>' + esc(c.employer) + '</td></tr>';
    h += '<tr><td class="txt">۳-۱ نام مشاور یا دستگاه نظارت</td><td>' + esc(c.consultant) + '</td></tr>';
    h += '<tr><td class="txt">۴-۱ نام سازنده یا پیمانکار</td><td>' + esc(c.contractor) + '</td></tr>';
    h += '<tr><td class="txt">۵-۱ مدت مندرج در پیمان</td><td>' + esc(c.durationMonths || 0) + ' ماه</td></tr>';
    h += '<tr><td class="txt">۶-۱ مدت پیمان (مدت مندرج و تمدیدهای مجاز)</td><td>' + esc(c.durationMonths || 0) + ' ماه' + (Number(c.allowedDays) ? ' + ' + esc(c.allowedDays) + ' روز' : '') + '</td></tr>';
    h += '<tr><td class="txt">۷-۱ دوره مبنای پیمان</td><td>' + esc(baseLabel) + '</td></tr>';
    h += '<tr><td class="txt">۸-۱ تاریخ شروع به کار</td><td>' + esc(c.startDate) + '</td></tr>';
    h += '<tr><th colspan="2">۲. مشخصات صورت‌وضعیت‌ها و دوره‌ها</th></tr>';
    h += '<tr><td class="txt">۱-۲ تاریخ صورت‌وضعیت فعلی (' + esc(lastSt.kind) + ' شماره ' + esc(lastSt.no) + ')</td><td>' + esc(lastSt.to) + '</td></tr>';
    h += '<tr><td class="txt">۲-۲ تاریخ صورت‌وضعیت قبلی</td><td>' + esc(prevDate) + '</td></tr>';
    h += '<tr><td class="txt">۳-۲ مدت کارکرد (روز)</td><td>' + lastDays + '</td></tr>';
    var rowsCount = Math.max(4, n);
    var i, j, sg, parts, parts2;
    for (i = 0; i < rowsCount; i++) {
      var val = '';
      var lab = '';
      if (i < n) {
        lab = 'مدت کارکرد صورت‌وضعیت شماره ' + (list[i].st.no || (i + 1)) + ' در دوره‌های سه‌ماهه/ماهانه (روز)';
        sg = statusSegs(list[i].st);
        if (sg.ok) {
          parts = [];
          for (j = 0; j < sg.segs.length; j++) {
            var ps = sg.segs[j];
            parts.push((ps.month ? ps.pkey + ' سال ' + ps.y : 'سه‌ماهه ' + ps.q + ' سال ' + ps.y) + ': ' + ps.days + ' روز');
          }
          val = parts.join(' ؛ ');
        } else val = '—';
      }
      h += '<tr><td class="txt">' + (i + 1) + '-۴-۲ ' + lab + '</td><td>' + esc(val) + '</td></tr>';
    }
    for (i = 0; i < rowsCount; i++) {
      var val2 = '';
      var lab2 = '';
      if (i < n) {
        lab2 = 'نسبت مدت کارکرد هر دوره به مدت صورت‌وضعیت شماره ' + (list[i].st.no || (i + 1));
        sg = statusSegs(list[i].st);
        if (sg.ok) {
          parts2 = [];
          for (j = 0; j < sg.segs.length; j++) {
            var ps2 = sg.segs[j];
            parts2.push((ps2.month ? ps2.pkey + ' سال ' + ps2.y : 'سه‌ماهه ' + ps2.q + ' سال ' + ps2.y) + ': ' + (ps2.days / sg.days).toFixed(4));
          }
          val2 = parts2.join(' ؛ ');
        } else val2 = '—';
      }
      h += '<tr><td class="txt">' + (i + 1) + '-۵-۲ ' + lab2 + '</td><td>' + esc(val2) + '</td></tr>';
    }
    h += '<tr><th colspan="2">۳. خلاصه محاسبه تعدیل (مجموع همه صورت‌وضعیت‌ها)</th></tr>';
    h += '<tr><th class="txt">فهرست بهای منضم به پیمان</th><th>مبلغ تعدیل به ریال</th></tr>';
    var agg = {}, aggKeys = [], aggTotal = 0n;
    for (var k2 = 0; k2 < n; k2++) {
      var sm = list[k2].res.summary || [];
      for (var m = 0; m < sm.length; m++) {
        if (!agg[sm[m].list]) { agg[sm[m].list] = 0n; aggKeys.push(sm[m].list); }
        agg[sm[m].list] += E.parseMoney(sm[m].amount);
      }
      aggTotal += E.parseMoney(list[k2].res.total || '0');
    }
    for (var a = 0; a < aggKeys.length; a++) h += '<tr><td class="txt">' + esc(aggKeys[a]) + '</td><td>' + rial(agg[aggKeys[a]].toString()) + '</td></tr>';
    h += '<tr class="total"><td class="txt">جمع</td><td>' + rial(aggTotal.toString()) + '</td></tr>';
    h += '<tr><th colspan="2">۴. وضعیت تعدیل قرارداد تا این صورت‌وضعیت</th></tr>';
    var prior = E.parseMoney(c.prior || '0');
    for (var b = 0; b < n - 1; b++) prior += E.parseMoney(list[b].res.total || '0');
    var lastTotal = E.parseMoney(lastRes.total || '0');
    h += '<tr><td class="txt">جمع مبالغ تعدیل لغایت صورت‌وضعیت قبلی</td><td>' + rial(prior.toString()) + '</td></tr>';
    h += '<tr><td class="txt">تعدیل مابه‌التفاوت صورت‌وضعیت موقت و صورت‌وضعیت قبل از آن (نقل از جمع جدول ۲)</td><td>' + rial(lastTotal.toString()) + '</td></tr>';
    h += '<tr class="total"><td class="txt">جمع مبالغ تعدیل تا این صورت‌وضعیت</td><td>' + rial((prior + lastTotal).toString()) + '</td></tr>';
    h += '</tbody></table>';
    h += signatureBlock(c);
    h += '</div>';
    return h;
  }

  function rowLongLabel(r) {
    var mode = r.mode === 'normal' ? '' : (r.mode === 'star' ? ' [ستاره‌دار]' : (r.mode === 'material' ? ' [مصالح پای‌کار]' : (r.mode === 'equip' ? ' [تجهیز و برچیدن]' : ' [رشته‌ای]')));
    return (r.code === '*' ? r.title : (r.code + ' - ' + r.title)) + mode;
  }

  function indexSourceHtml(sources) {
    var unavailable = 'نام فایل منبع در پروژهٔ قدیمی ثبت نشده';
    if (!Array.isArray(sources) || !sources.length) sources = [{ label: '', filename: unavailable }];
    return '<div class="index-source-list">منبع: ' + sources.map(function (source) {
      var label = source && source.label ? esc(source.label) + ' — ' : '';
      var filename = source && source.filename ? source.filename : unavailable;
      return '<span>' + label + esc(filename) + '</span>';
    }).join('؛ ') + '</div>';
  }

  function excelIndexSources(sources) {
    var unavailable = 'نام فایل منبع در پروژهٔ قدیمی ثبت نشده';
    if (!Array.isArray(sources) || !sources.length) return unavailable;
    return sources.map(function (source) {
      source = source || {};
      var parts = [];
      if (source.role) parts.push(String(source.role));
      if (source.label) parts.push(String(source.label));
      parts.push(source.filename ? String(source.filename) : unavailable);
      return parts.join(' — ');
    }).join('\n');
  }

  function groupRowsByList(rows) {
    var groups = [], map = Object.create(null);
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i], listName = row.list || row.summaryList || '';
      if (!map[listName]) { map[listName] = { list: listName, rows: [] }; groups.push(map[listName]); }
      map[listName].rows.push(row);
    }
    return groups;
  }

  function groupTotal(rows) {
    var total = 0n;
    for (var i = 0; i < rows.length; i++) total += E.parseMoney(rows[i].adj);
    return total.toString();
  }

  function table2CaptionHtml(c, s, listName, base) {
    var baseText = basePeriodCaption(base);
    return '<div class="t2-caption">' +
      '<div class="t2-caption-right">جدول ۲: صورت‌وضعیت ' + esc(s.kind) + ' شماره ' + esc(s.no) + ' (' + esc(s.from) + ' تا ' + esc(s.to) + ')</div>' +
      '<div class="t2-caption-mid">فهرست بهای رشته: ' + esc(listName) + '</div>' +
      '<div class="t2-caption-left">شاخص مبنا: ' + esc(baseText) + '</div></div>';
  }

  function table2PrintBlockHtml(c, s, group) {
    var base = E.resolveBasePeriod(c);
    var title = 'جدول ۲: کاربرگ محاسبه تعدیل فصول — صورت‌وضعیت ' + s.kind + ' شماره ' + s.no + ' (از ' + s.from + ' تا ' + s.to + ')';
    var heads = ['فصل', 'مبلغ صورت‌وضعیت فعلی (کل کارکرد تاکنون)', 'مبلغ صورت‌وضعیت قبلی', 'مابه‌التفاوت دو صورت‌وضعیت', 'دوره کارکرد (سه‌ماهه / سال)', 'نسبت مدت کارکرد در دوره به مدت کارکرد', 'مبلغ کارکرد در دوره', 'شاخص مبنا', 'شاخص دوره کارکرد', 'ضریب تعدیل', 'مبلغ تعدیل'];
    var rowsPerPage = 5;
    var chunks = [];
    for (var start = 0; start < group.rows.length; start += rowsPerPage) chunks.push(group.rows.slice(start, start + rowsPerPage));
    if (!chunks.length) chunks.push([]);
    var totals = amountTotals(group.rows);
    var html = '';
    for (var chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      var chunkRows = chunks[chunkIndex];
      var isLastChunk = chunkIndex === chunks.length - 1;
      html += '<div class="card print-page table2-page" data-table2-page="' + (chunkIndex + 1) + '">';
      html += '<table class="grid table2-grid"><thead class="print-repeat-head">';
      html += printRepeatHeaderRows(c, 2, 11, title, s.note);
      html += '<tr class="t2-caption-row"><th colspan="11">' + table2CaptionHtml(c, s, group.list, base) + '</th></tr><tr class="t2-head-row">';
      for (var i = 0; i < heads.length; i++) html += '<th>' + heads[i] + '</th>';
      html += '</tr></thead><tbody>';
      for (var j = 0; j < chunkRows.length; j++) {
        var row = chunkRows[j], period = E.periodLabel(row);
        if (row.phase && row.phase !== 'normal' && row.phase !== 'initial') period += ' — ' + E.phaseLabel(row.phase);
        html += '<tr' + (row.pkind === 'month' ? ' class="sub"' : '') + '><td class="txt">' + esc(rowLongLabel(row)) + '</td>';
        html += '<td>' + rial(row.cur) + '</td><td>' + rial(row.prev) + '</td><td>' + rial(row.diff) + '</td>';
        html += '<td>' + esc(period) + '</td><td>' + Number(row.ratio).toFixed(4) + '</td><td>' + rial(row.work) + '</td>';
        html += '<td>' + esc(row.baseLabel) + indexSourceHtml(row.baseSources) + '</td><td>' + esc(row.indexLabel) + indexSourceHtml(row.indexSources) + '</td><td>' + esc(row.coeff) + '</td><td>' + rial(row.adj) + '</td></tr>';
      }
      if (isLastChunk) {
        html += '<tr class="total"><td>جمع کل</td><td>' + rial(totals.cur) + '</td><td>' + rial(totals.prev) + '</td><td>' + rial(totals.diff) + '</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>' + rial(groupTotal(group.rows)) + '</td></tr>';
      }
      html += '</tbody></table>';
      html += '<div class="table2-print-footer">' + signatureBlock(c) + '</div></div>';
    }
    return html;
  }

  function table2Html(c, s, res, forPrint) {
    var base = E.resolveBasePeriod(c);
    var baseLabel = base ? base.label : ('سه‌ماهه ' + c.baseQuarter + ' سال ' + c.baseYear);
    var title = 'جدول ۲: کاربرگ محاسبه تعدیل فصول — صورت‌وضعیت ' + esc(s.kind) + ' شماره ' + esc(s.no) + ' (از ' + esc(s.from) + ' تا ' + esc(s.to) + ')';
    if (forPrint) return groupRowsByList(res.rows || []).map(function (group) { return table2PrintBlockHtml(c, s, group); }).join('');
    var h = '<div class="card print-page"><h2 class="screen-only-title">' + title + '</h2>';
    var resultRows = res.rows || [], visibleRows = resultRows;
    if (!forPrint) {
      h += '<div class="hint">دوره مبنای پیمان: ' + esc(baseLabel) + ' — k = ' + esc(c.k) + ' — روش تأخیر: ' + (c.delayMode === 'onaccount' ? 'علی‌الحساب (بند ۳-۴)' : 'متوسط مدت پیمان (بند ۲-۴)') + '</div>';
      if (ui.adjustmentFilterContractId !== c.id || ui.adjustmentFilterStatusId !== s.id) {
        ui.adjustmentFilterContractId = c.id;
        ui.adjustmentFilterStatusId = s.id;
        ui.adjustmentListFilter = '';
        ui.adjustmentChapterFilter = '';
      }
      var listOptions = [];
      resultRows.forEach(function (row) {
        var listName = String(row.list || '');
        if (listOptions.indexOf(listName) < 0) listOptions.push(listName);
      });
      listOptions.sort(function (a, b) { return a.localeCompare(b, 'fa'); });
      if (ui.adjustmentListFilter && listOptions.indexOf(ui.adjustmentListFilter) < 0) ui.adjustmentListFilter = '';
      function rowChapterKey(row) { return String(row.chapterId || (String(row.list || '') + '|' + String(row.code || '') + '|' + String(row.title || ''))); }
      var chapterOptions = Object.create(null);
      resultRows.forEach(function (row) {
        if (ui.adjustmentListFilter && String(row.list || '') !== ui.adjustmentListFilter) return;
        var key = rowChapterKey(row);
        if (!chapterOptions[key]) chapterOptions[key] = { label: String(row.list || '') + ' — ' + rowLongLabel(row) };
      });
      var chapterKeys = Object.keys(chapterOptions).sort(function (a, b) { return chapterOptions[a].label.localeCompare(chapterOptions[b].label, 'fa'); });
      if (ui.adjustmentChapterFilter && !chapterOptions[ui.adjustmentChapterFilter]) ui.adjustmentChapterFilter = '';
      visibleRows = resultRows.filter(function (row) {
        if (ui.adjustmentListFilter && String(row.list || '') !== ui.adjustmentListFilter) return false;
        if (ui.adjustmentChapterFilter && rowChapterKey(row) !== ui.adjustmentChapterFilter) return false;
        return true;
      });
      h += '<div class="adjustment-row-filters noprint">';
      h += '<label>فهرست بها<select id="adjustment-list-filter" class="input small" aria-label="فیلتر بر اساس فهرست بها"><option value="">همهٔ فهرست‌ها</option>';
      for (var listIndex = 0; listIndex < listOptions.length; listIndex++) {
        var listOption = listOptions[listIndex];
        h += '<option value="' + esc(listOption) + '"' + (listOption === ui.adjustmentListFilter ? ' selected' : '') + '>' + esc(listOption) + '</option>';
      }
      h += '</select></label><label>فصل<select id="adjustment-chapter-filter" class="input small" aria-label="فیلتر بر اساس فصل"><option value="">همهٔ فصل‌ها</option>';
      for (var chapterIndex = 0; chapterIndex < chapterKeys.length; chapterIndex++) {
        var chapterKey = chapterKeys[chapterIndex];
        h += '<option value="' + esc(chapterKey) + '"' + (chapterKey === ui.adjustmentChapterFilter ? ' selected' : '') + '>' + esc(chapterOptions[chapterKey].label) + '</option>';
      }
      h += '</select></label><button type="button" id="btn-clear-adjustment-filters" class="btn tiny"' + (ui.adjustmentListFilter || ui.adjustmentChapterFilter ? '' : ' disabled') + '>نمایش همهٔ ردیف‌ها</button>';
      h += '<span class="hint">نمایش ' + visibleRows.length + ' از ' + resultRows.length + ' ردیف' + (ui.adjustmentListFilter || ui.adjustmentChapterFilter ? '؛ جمع کل محاسبه بر اساس همهٔ ردیف‌هاست' : '') + '</span></div>';
    }
    h += '<table class="grid"><thead>';
    if (forPrint) h += printRepeatHeaderRows(c, 2, 11, title, s.note);
    h += '<tr>';
    var heads = ['فصل', 'مبلغ صورت‌وضعیت فعلی (کل کارکرد تاکنون)', 'مبلغ صورت‌وضعیت قبلی', 'مابه‌التفاوت دو صورت‌وضعیت', 'دوره کارکرد (سه‌ماهه / سال)', 'نسبت مدت کارکرد در دوره به مدت کارکرد', 'مبلغ کارکرد در دوره', 'شاخص مبنا', 'شاخص دوره کارکرد', 'ضریب تعدیل', 'مبلغ تعدیل'];
    for (var i = 0; i < heads.length; i++) h += '<th>' + heads[i] + '</th>';
    h += '</tr></thead><tbody>';
    for (var j = 0; j < visibleRows.length; j++) {
      var r = visibleRows[j];

      var cls = r.pkind === 'month' ? 'sub' : '';
      var pl = E.periodLabel(r);
      if (r.phase && r.phase !== 'normal' && r.phase !== 'initial') pl += ' — ' + E.phaseLabel(r.phase);
      h += '<tr class="' + cls + '">';
      h += '<td class="txt">' + esc(rowLongLabel(r)) + '</td>';
      h += '<td>' + rial(r.cur) + '</td><td>' + rial(r.prev) + '</td><td>' + rial(r.diff) + '</td>';
      h += '<td>' + esc(pl) + '</td><td>' + Number(r.ratio).toFixed(4) + '</td><td>' + rial(r.work) + '</td>';
      h += '<td>' + esc(r.baseLabel) + indexSourceHtml(r.baseSources) + '</td><td>' + esc(r.indexLabel) + indexSourceHtml(r.indexSources) + '</td><td>' + esc(r.coeff) + '</td><td>' + rial(r.adj) + '</td>';
      h += '</tr>';
    }
    var totals = amountTotals(res.rows);
    var totalLabel = ui.adjustmentListFilter || ui.adjustmentChapterFilter ? 'جمع کل محاسبه (همهٔ ردیف‌ها)' : 'جمع کل';
    h += '<tr class="total"><td>' + totalLabel + '</td><td>' + rial(totals.cur) + '</td><td>' + rial(totals.prev) + '</td><td>' + rial(totals.diff) + '</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>' + rial(res.total) + '</td></tr>';
    h += '</tbody></table>';
    h += signatureBlock(c);
    h += '</div>';
    return h;
  }

  // ---------- exports ----------
  function buildStatusComparisonExcel() {
    var comparison = ui.statusComparisonExport;
    var contract = currentContract(), status = currentStatus();
    if (!comparison || !contract || !status || comparison.contractId !== contract.id || comparison.selectedStatusId !== status.id) return null;
    var rows = [
      ['مقایسه مبلغ تعدیل به تفکیک فهرست بها', ''],
      ['صورت‌وضعیت منتخب', comparison.selectedLabel],
      ['صورت‌وضعیت مبنا', comparison.noPrevious ? 'هیچ صورت‌وضعیت قبلی برای مقایسه وجود ندارد' : comparison.previousLabel],
      ['فهرست بها', comparison.noPrevious ? 'بدون مبنا (ریال)' : comparison.previousLabel + ' (ریال)', comparison.selectedLabel + ' (ریال)', 'تغییر مطلق (ریال)']
    ];
    comparison.rows.forEach(function (item) {
      rows.push([
        item.list,
        item.baseline === null ? '—' : Number(item.baseline),
        Number(item.selected),
        item.change === null ? '—' : Number(item.change)
      ]);
    });
    return {
      fileName: 'tadil-status-comparison.xlsx',
      sheets: [{ name: 'مقایسه صورت‌وضعیت‌ها', rows: rows, cols: [34, 34, 34, 24], bold: [1, 2, 3, 4], hdr: [4], freeze: 4, numFmt: { 2: '#,##0', 3: '#,##0', 4: '#,##0' } }]
    };
  }

  function exportStatusComparison() {
    var payload = buildStatusComparisonExcel();
    if (!payload) { alert('ابتدا محاسبه را انجام دهید.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function safeSheetName(name, used) {
    var s = String(name || 'Sheet').replace(/[\\/?*\[\]:]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) s = 'Sheet';
    if (s.length > 31) s = s.slice(0, 31);
    var base = s, i = 2;
    while (used[s]) {
      var suffix = ' (' + i + ')';
      s = base.slice(0, 31 - suffix.length) + suffix;
      i++;
    }
    used[s] = true;
    return s;
  }

  function table2Sheet(c, s, group, baseLabel, sheetName) {
    var rows2 = [];
    rows2.push(['جدول ۲: کاربرگ محاسبه تعدیل فصول — صورت‌وضعیت ' + s.kind + ' شماره ' + s.no + ' (از ' + s.from + ' تا ' + s.to + ')', '', '', '', '', '', '', '', '', '', '', '']);
    rows2.push(['k', Number(c.k), 'دوره مبنا', baseLabel, 'فهرست بهای رشته', group.list, '', '', '', '', '', '']);
    rows2.push(['فصل', 'مبلغ صورت‌وضعیت فعلی (کل کارکرد تاکنون)', 'مبلغ صورت‌وضعیت قبلی', 'مابه‌التفاوت دو صورت‌وضعیت', 'دوره کارکرد', 'نسبت مدت کارکرد در دوره', 'مبلغ کارکرد در دوره', 'شاخص مبنا', 'شاخص دوره کارکرد', 'ضریب تعدیل', 'مبلغ تعدیل', 'توضیح']);
    for (var i = 0; i < group.rows.length; i++) {
      var row = group.rows[i];
      var rn = 4 + i;
      var raw = '$B$2*(I' + rn + '/H' + rn + '-1)';
      var jf = '=IFERROR(SIGN(' + raw + ')*(INT(INT(ABS(' + raw + ')*10000)/10)+IF(MOD(INT(ABS(' + raw + ')*10000),10)>=5,1,0))/1000,0)';
      var pl = E.periodLabel(row);
      if (row.phase && row.phase !== 'normal' && row.phase !== 'initial') pl += ' — ' + E.phaseLabel(row.phase);
      rows2.push([rowLongLabel(row), Number(row.cur), Number(row.prev), { f: '=B' + rn + '-C' + rn, v: Number(row.diff) }, pl, Number(row.ratio.toFixed(6)), Number(row.work), Number(row.baseValue), Number(row.indexValue.toFixed(4)), { f: jf, v: Number(row.coeff) }, { f: '=ROUND(G' + rn + '*J' + rn + ',0)', v: Number(row.adj) }, E.phaseLabel(row.phase)]);
    }
    var last = 3 + group.rows.length;
    var totals = amountTotals(group.rows);
    rows2.push(['جمع کل', Number(totals.cur), Number(totals.prev), Number(totals.diff), '', '', '', '', '', '', { f: '=SUM(K4:K' + last + ')', v: Number(groupTotal(group.rows)) }, '']);
    return {
      name: sheetName, rows: rows2, cols: [30, 18, 18, 18, 26, 14, 18, 12, 14, 12, 16, 14],
      bold: [1, 3, last + 1], hdr: [3], numFmt: { 2: '#,##0', 3: '#,##0', 4: '#,##0', 7: '#,##0', 8: '0.0', 9: '0.0000', 10: '0.000', 11: '#,##0' },
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true, printArea: 'A1:L' + (last + 1), printTitlesRow: '1:3' }
    };
  }

  function buildExcelSheets() {
    var r = ui.result; if (!r) return null;
    var c = currentContract(), s = currentStatus(), res = r.res;
    var base = E.resolveBasePeriod(c);
    var baseLabel = base ? base.label : ('سه‌ماهه ' + c.baseQuarter + ' سال ' + c.baseYear);
    var sheets = [];
    var usedNames = {};
    // جدول‌های ۲: برای هر صورت‌وضعیت و هر فهرست بها یک شیت مستقل
    var all = computeStatusList(c);
    for (var ai = 0; ai < all.length; ai++) {
      var it = all[ai];
      if (!it.res || !it.res.rows || !it.res.rows.length) continue;
      var groups = groupRowsByList(it.res.rows);
      for (var gi = 0; gi < groups.length; gi++) {
        var g = groups[gi];
        var nm = safeSheetName('ج۲-' + (it.st.no || (ai + 1)) + '-' + g.list, usedNames);
        sheets.push(table2Sheet(c, it.st, g, baseLabel, nm));
      }
    }
    // جدول 1
    var from = E.parseDate(s.from), to = E.parseDate(s.to);
    var qs = (from && to) ? splitDaysByPeriod(from, to) : [];
    var rows1 = [];
    rows1.push(['جدول ۱: خلاصه اطلاعات تعدیل صورت‌وضعیت شماره ' + s.no, '']);
    rows1.push(['۱. مشخصات پیمان', '']);
    rows1.push(['۱-۱ موضوع پیمان', c.title]); rows1.push(['۲-۱ نام کارفرما', c.employer]);
    rows1.push(['۳-۱ نام مشاور یا دستگاه نظارت', c.consultant]); rows1.push(['۴-۱ نام سازنده یا پیمانکار', c.contractor]);
    rows1.push(['۵-۱ مدت مندرج در پیمان', (c.durationMonths || 0) + ' ماه']);
    rows1.push(['۶-۱ مدت پیمان (مدت مندرج و تمدیدهای مجاز)', (c.durationMonths || 0) + ' ماه' + (Number(c.allowedDays) ? ' + ' + c.allowedDays + ' روز' : '')]);
    rows1.push(['۷-۱ دوره مبنای پیمان', baseLabel]); rows1.push(['۸-۱ تاریخ شروع به کار', c.startDate]);
    rows1.push(['۲. مشخصات صورت‌وضعیت‌ها و دوره‌ها', '']);
    rows1.push(['۱-۲ تاریخ صورت‌وضعیت فعلی (' + s.kind + ' شماره ' + s.no + ')', s.to]);
    rows1.push(['۲-۲ تاریخ صورت‌وضعیت قبلی', '']);
    rows1.push(['۳-۲ مدت کارکرد (روز)', res.totalDays]);
    for (var q = 0; q < qs.length; q++) rows1.push(['۴-۲-' + (q + 1) + ' مدت کارکرد در دوره ' + (qs[q].month ? qs[q].pkey + ' سال ' + qs[q].y : 'سه‌ماهه ' + qs[q].q + ' سال ' + qs[q].y), qs[q].days]);
    for (var q2 = 0; q2 < qs.length; q2++) rows1.push(['۵-۲-' + (q2 + 1) + ' نسبت کارکرد در دوره ' + (qs[q2].month ? qs[q2].pkey + ' سال ' + qs[q2].y : 'سه‌ماهه ' + qs[q2].q + ' سال ' + qs[q2].y), Number((qs[q2].days / (res.totalDays || 1)).toFixed(4))]);
    rows1.push(['۳. خلاصه محاسبه تعدیل', '']);
    rows1.push(['فهرست بهای منضم به پیمان', 'مبلغ تعدیل به ریال']);
    for (var k = 0; k < res.summary.length; k++) rows1.push([res.summary[k].list, Number(res.summary[k].amount)]);
    rows1.push(['جمع', Number(res.total)]);
    var statusNote = String(s.note || '');
    if (statusNote.trim()) rows1.push(['یادداشت صورت‌وضعیت شماره ' + (s.no || ''), statusNote]);
    rows1.push(['۴. وضعیت تعدیل قرارداد تا این صورت‌وضعیت', '']);
    var prior = Number(E.parseMoney(c.prior || '0'));
    rows1.push(['جمع مبالغ تعدیل لغایت صورت‌وضعیت قبلی', prior]);
    rows1.push(['تعدیل مابه‌التفاوت صورت‌وضعیت موقت و صورت‌وضعیت قبل از آن', Number(res.total)]);
    rows1.push(['جمع مبالغ تعدیل تا این صورت‌وضعیت', prior + Number(res.total)]);
    sheets.push({ name: safeSheetName('جدول 1', usedNames), rows: rows1, cols: [56, 34], bold: [1, 2, 11, rows1.length - 3, rows1.length - 1], hdr: [2, 11], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true, printArea: 'A1:B' + rows1.length } });
    // خلاصه
    var rows3 = [['فهرست بهای منضم به پیمان', 'مبلغ تعدیل به ریال']];
    for (var m = 0; m < res.summary.length; m++) rows3.push([res.summary[m].list, Number(res.summary[m].amount)]);
    rows3.push(['جمع', Number(res.total)]);
    sheets.push({ name: safeSheetName('خلاصه تعدیل', usedNames), rows: rows3, cols: [46, 24], bold: [1, rows3.length], hdr: [1], numFmt: { 2: '#,##0' }, pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true, printArea: 'A1:B' + rows3.length } });
    // گزارش روزبه‌روز
    var rows4 = [['فصل', 'سال', 'دوره', 'نوع دوره', 'فاز', 'از', 'به', 'روز', 'نسبت', 'شاخص مبنا', 'شاخص دوره', 'k', 'ضریب خام', 'ضریب', 'مبلغ کارکرد در دوره', 'مبلغ تعدیل', 'شناسه سری', 'منابع شاخص مبنا', 'منابع شاخص کارکرد']];
    for (var n = 0; n < res.rows.length; n++) {
      var x = res.rows[n];
      rows4.push([rowLongLabel(x), x.year, x.pkey, x.pkind === 'month' ? 'ماه مستقل' : 'سه‌ماهه رسمی', E.phaseLabel(x.phase), E.fmtDate(E.jdnToDate(x.fromJ)), E.fmtDate(E.jdnToDate(x.toJ)), x.days, Number(x.ratio.toFixed(6)), Number(x.baseValue), Number(x.indexValue.toFixed(4)), Number(x.k), Number(x.coeffRaw), Number(x.coeff), Number(x.work), Number(x.adj), x.seriesKey, excelIndexSources(x.baseSources), excelIndexSources(x.indexSources)]);
    }
    sheets.push({ name: safeSheetName('گزارش روزبه‌روز', usedNames), rows: rows4, cols: [30, 8, 12, 14, 14, 12, 12, 8, 8, 10, 12, 8, 12, 10, 18, 16, 36, 48, 48], bold: [1], hdr: [1], freeze: 1, numFmt: { 15: '#,##0', 16: '#,##0' }, pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true, printArea: 'A1:S' + rows4.length, printTitlesRow: '1:1' } });
    // شاخص‌های استفاده‌شده
    var used = {};
    for (var u = 0; u < res.rows.length; u++) {
      var rr = res.rows[u];
      var key = rr.seriesKey + '|' + rr.year + '|' + rr.pkey + '|' + rr.indexLabel;
      used[key] = [rr.list, rr.seriesKey, rr.year, rr.pkey, rr.pkind === 'month' ? 'ماه مستقل' : 'سه‌ماهه رسمی', rr.indexLabel, E.fmtDate(E.jdnToDate(rr.fromJ)), E.fmtDate(E.jdnToDate(rr.toJ)), excelIndexSources(rr.baseSources), excelIndexSources(rr.indexSources)];
    }
    var rows5 = [['فهرست', 'شناسه سری', 'سال', 'دوره', 'نوع دوره', 'شاخص استفاده‌شده', 'از', 'به', 'منابع شاخص مبنا', 'منابع شاخص کارکرد']];
    Object.keys(used).forEach(function (k) { rows5.push(used[k]); });
    sheets.push({ name: safeSheetName('شاخص های استفاده شده', usedNames), rows: rows5, cols: [26, 44, 8, 12, 14, 24, 12, 12, 48, 48], bold: [1], hdr: [1], freeze: 1, pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true, printArea: 'A1:J' + rows5.length, printTitlesRow: '1:1' } });
    if (res.equipmentFallback) {
      var audit = res.equipmentFallback;
      var auditStatusLabels = { applied: 'جانشین اعمال شد', blocked: 'جانشین مسدود شد', not_enabled: 'جانشین فعال نیست', not_used_total_available: 'شاخص کلی موجود است؛ جانشین استفاده نشد' };
      var auditRows = [
        ['ممیزی شاخص تجهیز و برچیدن', ''],
        ['وضعیت', auditStatusLabels[audit.status] || audit.status],
        ['نتیجه / علت', audit.reason || ''],
        ['رشتهٔ دارای بیشترین برآورد', audit.selectedDiscipline || '—'],
        ['مبلغ برآورد اولیه (ریال)', audit.selectedEstimate ? E.fmtRial(audit.selectedEstimate) : ''],
        ['مرجع برآورد اولیه', audit.selectedReference || '—'],
        ['رشتهٔ عمرانی', audit.civilDiscipline || '—'],
        ['مبلغ کل تجهیز و برچیدن کارگاه (ریال)', audit.totalEquipmentAmount ? E.fmtRial(String(audit.totalEquipmentAmount).replace(/[^\d-]/g, '')) : ''],
        ['شاخص مبنای جانشین', audit.baseValue || ''],
        ['فرمول', audit.formula || ''],
        ['فایل‌های رشتهٔ منتخب', (audit.selectedSourceFiles || []).join('، ')],
        ['فایل‌های رشتهٔ عمرانی', (audit.civilSourceFiles || []).join('، ')],
        ['دورهٔ منتشرشده', 'شاخص رشتهٔ منتخب', 'منبع منتخب', 'شاخص رشتهٔ عمرانی', 'منبع عمرانی', 'میانگین دقیق']
      ];
      (audit.periods || []).forEach(function (p) {
        auditRows.push([p.label, p.selectedValue, p.selectedSource, p.civilValue, p.civilSource, p.meanValue]);
      });
      sheets.push({ name: 'ممیزی شاخص تجهیز', rows: auditRows, cols: [24, 24, 34, 24, 34, 24], bold: [1, 13], hdr: [13], freeze: 13 });
    }
    return { fileName: 'tadil-' + (s.no || 'status') + '.xlsx', sheets: sheets };
  }

  function buildIndexInventory(seriesKeys) {
    var series = state.catalog.series || {};
    var keys = seriesKeys ? seriesKeys.slice() : Object.keys(series).sort(function (a, b) {
      var left = series[a], right = series[b];
      return (left.kind + left.list + left.code).localeCompare(right.kind + right.list + right.code, 'fa');
    });
    var rows = [['نوع سری', 'فهرست بها / رشته', 'کد', 'عنوان', 'سال', 'سه‌ماهه موجود', 'سه‌ماهه مفقود', 'ماه مستقل موجود', 'ماه مستقل مفقود', 'فایل‌های منبع', 'پرچم‌های کیفیت', 'مشاهدات با منبع ثبت‌شده', 'مشاهدات بدون منبع ثبت‌شده', 'مشاهدات سال با منبع ثبت‌شده', 'مشاهدات سال بدون منبع ثبت‌شده']];
    for (var i = 0; i < keys.length; i++) {
      var item = series[keys[i]];
      var kindLabel = item.kind === 'group' ? 'فصلی (گروهی)' : (item.kind === 'field' ? 'رشته‌ای' : 'کلی');
      var recordedSourceCount = 0, unrecordedSourceCount = 0;
      var observationsByYear = item.obs || {};
      Object.keys(observationsByYear).forEach(function (observationYear) {
        var observationsByPeriod = observationsByYear[observationYear] || {};
        var sourcesByPeriod = item.obsSources && item.obsSources[String(observationYear)] || {};
        Object.keys(observationsByPeriod).forEach(function (observationPeriod) {
          if (hasRecordedIndexSource(sourcesByPeriod[observationPeriod])) recordedSourceCount++;
          else unrecordedSourceCount++;
        });
      });
      var coverage = E.seriesCoverage(item);
      if (!coverage.length) coverage.push({ year: '', quarterlyAvailable: [], quarterlyMissing: [], monthlyAvailable: [], monthlyMissing: [] });
      var qualityFlags = item.flagText && item.flagText.length ? item.flagText.slice() : [];
      if (!qualityFlags.length && item.flags) {
        if (item.flags.zero) qualityFlags.push('صفر');
        if (item.flags.suspect) qualityFlags.push('مشکوک/ساختگی');
        if (item.flags.jump) qualityFlags.push('جهش >۲ برابر');
      }
      var quality = qualityFlags.length ? qualityFlags.join('، ') : 'سالم';
      for (var j = 0; j < coverage.length; j++) {
        var year = String(coverage[j].year);
        var observationsInYear = observationsByYear[year] || {};
        var yearSources = item.obsSources && item.obsSources[year] ? item.obsSources[year] : {};
        var yearlyRecordedSourceCount = 0, yearlyUnrecordedSourceCount = 0;
        Object.keys(observationsInYear).forEach(function (period) {
          if (hasRecordedIndexSource(yearSources[period])) yearlyRecordedSourceCount++;
          else yearlyUnrecordedSourceCount++;
        });
        var sourceNames = [];
        Object.keys(yearSources).forEach(function (period) {
          var sourceName = yearSources[period];
          if (sourceName && sourceNames.indexOf(sourceName) < 0) sourceNames.push(sourceName);
        });
        sourceNames.sort();
        rows.push([
          kindLabel, item.list === '*' ? '—' : item.list, item.code === '*' ? '—' : item.code,
          (item.titles && item.titles[year]) || item.title || '', year,
          coverage[j].quarterlyAvailable.join('، '), coverage[j].quarterlyMissing.join('، '),
          coverage[j].monthlyAvailable.join('، '), coverage[j].monthlyMissing.join('، '),
          sourceNames.join('، ') || 'نام فایل منبع ثبت نشده', quality, recordedSourceCount, unrecordedSourceCount,
          yearlyRecordedSourceCount, yearlyUnrecordedSourceCount
        ]);
      }
    }
    return {
      fileName: 'tadil-index-inventory.xlsx',
      sheets: [{ name: 'فهرست شاخص‌ها', rows: rows, cols: [18, 26, 14, 38, 10, 20, 20, 28, 28, 42, 24, 24, 26, 30, 32], bold: [1], hdr: [1], freeze: 1 }]
    };
  }

  function exportIndexInventory() {
    if (!Object.keys(state.catalog.series || {}).length) { alert('شاخصی برای خروجی گرفتن بارگذاری نشده است.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(buildIndexInventory()).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function exportFilteredIndexCatalog() {
    renderCatalog();
    var matchingKeys = ui.filteredCatalogKeys || [];
    if (!matchingKeys.length) { alert('سری منطبقی برای خروجی گرفتن وجود ندارد.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    var payload = buildIndexInventory(matchingKeys);
    payload.fileName = 'tadil-index-catalog-filtered.xlsx';
    payload.sheets[0].name = 'کاتالوگ فیلترشده';
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function buildFilteredCatalogObservationsExport(seriesKeys) {
    var series = state.catalog.series || {};
    var rows = [['نوع سری', 'فهرست بها / رشته', 'کد', 'عنوان', 'سال', 'دوره', 'مقدار شاخص', 'فایل منبع']];
    for (var i = 0; i < seriesKeys.length; i++) {
      var item = series[seriesKeys[i]];
      if (!item) continue;
      var kindLabel = item.kind === 'group' ? 'فصلی (گروهی)' : (item.kind === 'field' ? 'رشته‌ای' : 'کلی');
      var observationsByYear = item.obs || {};
      var years = Object.keys(observationsByYear).sort(function (a, b) {
        var yearOrder = Number(E.enDigits(a)) - Number(E.enDigits(b));
        return yearOrder || a.localeCompare(b, 'fa');
      });
      for (var j = 0; j < years.length; j++) {
        var year = years[j], observationsByPeriod = observationsByYear[year] || {};
        var periods = Object.keys(observationsByPeriod).sort(function (a, b) {
          return seriesPeriodOrder(a) - seriesPeriodOrder(b) || a.localeCompare(b, 'fa');
        });
        var sourcesByPeriod = item.obsSources && item.obsSources[String(year)] || {};
        for (var k = 0; k < periods.length; k++) {
          var period = periods[k];
          rows.push([
            kindLabel, item.list === '*' ? '—' : (item.list || ''), item.code === '*' ? '—' : (item.code || ''),
            (item.titles && item.titles[String(year)]) || item.title || '', String(year),
            /^[1-4]$/.test(period) ? 'سه‌ماهه ' + period : period,
            Number(observationsByPeriod[period]) / 10,
            hasRecordedIndexSource(sourcesByPeriod[period]) ? sourcesByPeriod[period] : SOURCE_UNAVAILABLE_LABEL
          ]);
        }
      }
    }
    return {
      fileName: 'tadil-index-filtered-series-observations.xlsx',
      sheets: [{ name: 'مشاهدات سری‌های منطبق', rows: rows, cols: [18, 26, 14, 38, 10, 20, 18, 42], bold: [1], hdr: [1], freeze: 1, numFmt: { 7: '#,##0.0' } }]
    };
  }

  function exportFilteredCatalogObservations() {
    renderCatalog();
    var matchingKeys = ui.filteredCatalogKeys || [];
    if (!matchingKeys.length) { alert('سری منطبقی برای خروجی گرفتن وجود ندارد.'); return; }
    var payload = buildFilteredCatalogObservationsExport(matchingKeys);
    if (payload.sheets[0].rows.length === 1) { alert('برای سری‌های منطبق مشاهده‌ای برای خروجی وجود ندارد.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function buildLatestValueComparisonsExport(seriesKeys) {
    var series = state.catalog.series || {};
    var latestUnavailableLabel = 'آخرین مشاهده در داده‌های بارگذاری‌شده موجود نیست';
    var previousUnavailableLabel = 'مشاهدهٔ قبلی در داده‌های بارگذاری‌شده موجود نیست';
    var previousZeroPercentLabel = 'قابل محاسبه نیست؛ مقدار مشاهدهٔ قبلی صفر است';
    var rows = [[
      'نوع سری', 'فهرست بها / رشته', 'کد', 'عنوان',
      'دورهٔ آخرین مشاهده', 'مقدار آخرین مشاهده', 'فایل منبع آخرین مشاهده',
      'دورهٔ مشاهدهٔ قبلی', 'مقدار مشاهدهٔ قبلی', 'فایل منبع مشاهدهٔ قبلی',
      'تغییر مطلق', 'تغییر درصدی'
    ]];
    function observationPeriodLabel(observation) {
      var period = /^[1-4]$/.test(String(observation.period)) ? 'سه‌ماهه ' + observation.period : observation.period;
      return String(observation.year) + ' — ' + period;
    }
    for (var i = 0; i < seriesKeys.length; i++) {
      var item = series[seriesKeys[i]];
      if (!item) continue;
      var pair = latestSeriesObservationPair(item);
      var latest = pair.latest, previous = pair.previous;
      var latestSourceByPeriod = latest && item.obsSources && item.obsSources[String(latest.year)] || {};
      var previousSourceByPeriod = previous && item.obsSources && item.obsSources[String(previous.year)] || {};
      var latestSource = latest ? (hasRecordedIndexSource(latestSourceByPeriod[String(latest.period)]) ? latestSourceByPeriod[String(latest.period)] : SOURCE_UNAVAILABLE_LABEL) : latestUnavailableLabel;
      var previousSource = previous ? (hasRecordedIndexSource(previousSourceByPeriod[String(previous.period)]) ? previousSourceByPeriod[String(previous.period)] : SOURCE_UNAVAILABLE_LABEL) : previousUnavailableLabel;
      var absoluteChange = latest && previous ? latest.value - previous.value : null;
      var percentageChange = latest && previous && previous.value !== 0 ? absoluteChange / previous.value : null;
      var kindLabel = item.kind === 'group' ? 'فصلی (گروهی)' : (item.kind === 'field' ? 'رشته‌ای' : 'کلی');
      rows.push([
        kindLabel, item.list === '*' ? '—' : (item.list || ''), item.code === '*' ? '—' : (item.code || ''), item.title || '',
        latest ? observationPeriodLabel(latest) : latestUnavailableLabel,
        latest ? latest.value : latestUnavailableLabel,
        latestSource,
        previous ? observationPeriodLabel(previous) : previousUnavailableLabel,
        previous ? previous.value : previousUnavailableLabel,
        previousSource,
        absoluteChange === null ? previousUnavailableLabel : absoluteChange,
        percentageChange === null ? (previous ? previousZeroPercentLabel : previousUnavailableLabel) : percentageChange
      ]);
    }
    return {
      fileName: 'tadil-index-latest-value-comparisons.xlsx',
      sheets: [{ name: 'مقایسهٔ آخرین مقادیر', rows: rows, cols: [18, 26, 14, 38, 36, 20, 44, 36, 20, 44, 18, 18], bold: [1], hdr: [1], freeze: 1, numFmt: { 6: '#,##0.0', 9: '#,##0.0', 11: '#,##0.0', 12: '0.0%' } }]
    };
  }

  function exportLatestValueComparisons() {
    renderCatalog();
    var matchingKeys = ui.filteredCatalogKeys || [];
    if (!matchingKeys.length) { alert('سری منطبقی برای خروجی گرفتن وجود ندارد.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(buildLatestValueComparisonsExport(matchingKeys)).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function buildUnavailableSourceObservationsExport() {
    var series = state.catalog.series || {};
    var keys = Object.keys(series).sort(function (a, b) {
      var left = series[a], right = series[b];
      return String(left.kind || '').localeCompare(String(right.kind || ''), 'fa') || String(left.list || '').localeCompare(String(right.list || ''), 'fa') || String(left.code || '').localeCompare(String(right.code || ''), 'fa');
    });
    var rows = [['نوع سری', 'فهرست بها / رشته', 'کد', 'عنوان', 'سال', 'دوره', 'مقدار شاخص']];
    for (var i = 0; i < keys.length; i++) {
      var item = series[keys[i]], observationsByYear = item.obs || {};
      var years = Object.keys(observationsByYear).sort(function (a, b) { return Number(E.enDigits(a)) - Number(E.enDigits(b)); });
      var kindLabel = item.kind === 'group' ? 'فصلی (گروهی)' : (item.kind === 'field' ? 'رشته‌ای' : 'کلی');
      for (var j = 0; j < years.length; j++) {
        var year = years[j], observationsByPeriod = observationsByYear[year] || {};
        var periods = Object.keys(observationsByPeriod).sort(function (a, b) { return seriesPeriodOrder(a) - seriesPeriodOrder(b) || a.localeCompare(b, 'fa'); });
        var sourcesByPeriod = item.obsSources && item.obsSources[String(year)] || {};
        for (var k = 0; k < periods.length; k++) {
          var period = periods[k];
          if (hasRecordedIndexSource(sourcesByPeriod[period])) continue;
          rows.push([
            kindLabel, item.list === '*' ? '—' : (item.list || ''), item.code === '*' ? '—' : (item.code || ''),
            (item.titles && item.titles[String(year)]) || item.title || '', String(year),
            /^[1-4]$/.test(period) ? 'سه‌ماهه ' + period : period, Number(observationsByPeriod[period]) / 10
          ]);
        }
      }
    }
    return {
      fileName: 'tadil-index-observations-without-provenance.xlsx',
      sheets: [{ name: 'مشاهدات بدون منبع', rows: rows, cols: [18, 26, 14, 38, 10, 20, 18], bold: [1], hdr: [1], freeze: 1, numFmt: { 7: '#,##0.0' } }]
    };
  }

  function exportUnavailableSourceObservations() {
    var payload = buildUnavailableSourceObservationsExport();
    if (payload.sheets[0].rows.length === 1) { alert('مشاهده‌ای بدون فایل منبع ثبت‌شده برای خروجی وجود ندارد.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function buildSourceFileObservationsExport(filename) {
    var series = state.catalog.series || {};
    var keys = Object.keys(series).sort(function (a, b) {
      var left = series[a], right = series[b];
      return String(left.kind || '').localeCompare(String(right.kind || ''), 'fa') || String(left.list || '').localeCompare(String(right.list || ''), 'fa') || String(left.code || '').localeCompare(String(right.code || ''), 'fa');
    });
    var rows = [['نوع سری', 'فهرست بها / رشته', 'کد', 'عنوان', 'سال', 'دوره', 'مقدار شاخص']];
    for (var i = 0; i < keys.length; i++) {
      var item = series[keys[i]], observationsByYear = item.obs || {};
      var years = Object.keys(observationsByYear).sort(function (a, b) {
        var yearOrder = Number(E.enDigits(a)) - Number(E.enDigits(b));
        return yearOrder || a.localeCompare(b, 'fa');
      });
      var kindLabel = item.kind === 'group' ? 'فصلی (گروهی)' : (item.kind === 'field' ? 'رشته‌ای' : 'کلی');
      for (var j = 0; j < years.length; j++) {
        var year = years[j], observationsByPeriod = observationsByYear[year] || {};
        var periods = Object.keys(observationsByPeriod).sort(function (a, b) { return seriesPeriodOrder(a) - seriesPeriodOrder(b) || a.localeCompare(b, 'fa'); });
        var sourcesByPeriod = item.obsSources && item.obsSources[String(year)] || {};
        for (var k = 0; k < periods.length; k++) {
          var period = periods[k];
          if (!hasRecordedIndexSource(sourcesByPeriod[period]) || sourcesByPeriod[period] !== filename) continue;
          rows.push([
            kindLabel, item.list === '*' ? '—' : (item.list || ''), item.code === '*' ? '—' : (item.code || ''),
            (item.titles && item.titles[String(year)]) || item.title || '', String(year),
            /^[1-4]$/.test(period) ? 'سه‌ماهه ' + period : period, Number(observationsByPeriod[period]) / 10
          ]);
        }
      }
    }
    return {
      fileName: 'tadil-source-observations.xlsx',
      sheets: [{ name: 'مشاهدات فایل منبع', rows: rows, cols: [18, 26, 14, 38, 10, 20, 18], bold: [1], hdr: [1], freeze: 1, numFmt: { 7: '#,##0.0' } }]
    };
  }

  function exportSourceFileObservations() {
    var sourceFilterValue = $('idx-source').value || 'all';
    if (sourceFilterValue.indexOf('file:') !== 0) { alert('ابتدا یک فایل منبع ثبت‌شده را از فیلتر کاتالوگ انتخاب کنید.'); return; }
    var filename = sourceFilterValue.slice(5);
    var payload = buildSourceFileObservationsExport(filename);
    if (payload.sheets[0].rows.length === 1) { alert('برای فایل منبع انتخاب‌شده مشاهده‌ای برای خروجی وجود ندارد.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function buildSelectedSeriesObservationsExport() {
    var series = ui.selectedSeriesKey && state.catalog.series && state.catalog.series[ui.selectedSeriesKey];
    if (!series) return null;
    var rows = [['سال', 'دوره', 'نوع انتشار', 'مقدار شاخص', 'نام فایل منبع', 'یادداشت']];
    var years = Object.keys(series.obs || {}).sort(function (a, b) { return Number(a) - Number(b); });
    for (var i = 0; i < years.length; i++) {
      var periods = Object.keys(series.obs[years[i]] || {}).sort(function (a, b) {
        return seriesPeriodOrder(a) - seriesPeriodOrder(b) || a.localeCompare(b, 'fa');
      });
      var sourceByYear = series.obsSources && series.obsSources[String(years[i])];
      var notesByYear = series.obsNotes && series.obsNotes[String(years[i])];
      for (var j = 0; j < periods.length; j++) {
        var period = periods[j];
        var quarterly = /^[1-4]$/.test(period);
        rows.push([
          String(years[i]), quarterly ? 'سه‌ماهه ' + period : period,
          quarterly ? 'سه‌ماهه رسمی' : 'ماه مستقل', Number(series.obs[years[i]][period]) / 10,
          sourceByYear && sourceByYear[period] || SOURCE_UNAVAILABLE_LABEL,
          notesByYear && notesByYear[period] || ''
        ]);
      }
    }
    return {
      fileName: 'tadil-index-series.xlsx',
      sheets: [{ name: 'مشاهدات سری منتخب', rows: rows, cols: [10, 20, 20, 16, 48, 50], bold: [1], hdr: [1], freeze: 1, numFmt: { 4: '#,##0.0' } }]
    };
  }

  function exportSelectedSeriesObservations() {
    var payload = buildSelectedSeriesObservationsExport();
    if (!payload) return;
    if (payload.sheets[0].rows.length === 1) { alert('برای سری منتخب داده‌ای برای خروجی وجود ندارد.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function buildSeriesChangeHistoryRows(series) {
    var observations = seriesObservationRows(series);
    var previousUnavailable = 'مشاهدهٔ قبلی در دسترس نیست';
    var zeroBasePercentageUnavailable = 'درصد ناموجود؛ مقدار قبلی صفر';
    var rows = [[
      'سال مشاهده قبلی', 'دوره مشاهده قبلی', 'مقدار شاخص قبلی', 'فایل منبع قبلی',
      'سال مشاهده فعلی', 'دوره مشاهده فعلی', 'مقدار شاخص فعلی', 'فایل منبع فعلی',
      'تغییر مطلق', 'تغییر درصدی'
    ]];
    function periodLabel(observation) {
      return /^[1-4]$/.test(String(observation.period)) ? 'سه‌ماهه ' + observation.period : String(observation.period);
    }
    function sourceLabel(observation) {
      return observation && observation.sourceRecorded && hasRecordedIndexSource(observation.source) ? observation.source : SOURCE_UNAVAILABLE_LABEL;
    }
    for (var i = 0; i < observations.length; i++) {
      var previous = i > 0 ? observations[i - 1] : null;
      var current = observations[i];
      var absoluteChange = previous ? Number(current.value) - Number(previous.value) : null;
      var percentageChange = !previous ? previousUnavailable : (Number(previous.value) === 0 ? zeroBasePercentageUnavailable : absoluteChange / Number(previous.value));
      rows.push([
        previous ? String(previous.year) : previousUnavailable,
        previous ? periodLabel(previous) : previousUnavailable,
        previous ? Number(previous.value) : previousUnavailable,
        previous ? sourceLabel(previous) : previousUnavailable,
        String(current.year), periodLabel(current), Number(current.value), sourceLabel(current),
        previous ? absoluteChange : previousUnavailable,
        percentageChange
      ]);
    }
    return rows;
  }

  function seriesChangeHistoryExportSheet(series, sheetName, includeSeriesTitle) {
    var rows = buildSeriesChangeHistoryRows(series);
    var titleRow = includeSeriesTitle ? [['سری: ' + seriesDisplayName(series)]] : [];
    return {
      name: sheetName,
      rows: titleRow.concat(rows),
      cols: [16, 28, 18, 44, 16, 28, 18, 44, 18, 20],
      bold: includeSeriesTitle ? [1, 2] : [1],
      hdr: [includeSeriesTitle ? 2 : 1],
      freeze: includeSeriesTitle ? 2 : 1,
      numFmt: { 3: '#,##0.0', 7: '#,##0.0', 9: '#,##0.0', 10: '0.0%' }
    };
  }

  function buildSelectedSeriesChangeHistoryExport() {
    var series = ui.selectedSeriesKey && state.catalog.series && state.catalog.series[ui.selectedSeriesKey];
    if (!series) return null;
    return {
      fileName: 'tadil-index-series-change-history.xlsx',
      sheets: [seriesChangeHistoryExportSheet(series, 'تاریخچه تغییر سری', false)]
    };
  }

  function buildSelectedSeriesComparisonChangeHistoriesExport() {
    var selectedSeries = ui.selectedSeriesKey && state.catalog.series && state.catalog.series[ui.selectedSeriesKey];
    var comparisonSeries = ui.seriesComparisonKey && state.catalog.series && state.catalog.series[ui.seriesComparisonKey];
    if (!selectedSeries || !comparisonSeries) return null;
    return {
      fileName: 'tadil-index-two-series-change-histories.xlsx',
      sheets: [
        seriesChangeHistoryExportSheet(selectedSeries, 'تاریخچه سری منتخب', true),
        seriesChangeHistoryExportSheet(comparisonSeries, 'تاریخچه سری دوم', true)
      ]
    };
  }

  function exportSelectedSeriesChangeHistory() {
    var payload = buildSelectedSeriesChangeHistoryExport();
    if (!payload) return;
    if (payload.sheets[0].rows.length === 1) { alert('برای سری منتخب مشاهده‌ای برای تاریخچه تغییر وجود ندارد.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function exportSelectedSeriesComparisonChangeHistories() {
    var payload = buildSelectedSeriesComparisonChangeHistoriesExport();
    if (!payload) return;
    if (payload.sheets.every(function (sheet) { return sheet.rows.length === 2; })) { alert('برای هیچ‌یک از دو سری مشاهده‌ای برای تاریخچه تغییر وجود ندارد.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function buildAlignedSelectedSeriesChangeComparisonExport() {
    var selectedSeries = ui.selectedSeriesKey && state.catalog.series && state.catalog.series[ui.selectedSeriesKey];
    var comparisonSeries = ui.seriesComparisonKey && state.catalog.series && state.catalog.series[ui.seriesComparisonKey];
    if (!selectedSeries || !comparisonSeries) return null;

    var aligned = Object.create(null), periods = [];
    function collect(series, field) {
      var observations = seriesObservationRows(series);
      for (var i = 0; i < observations.length; i++) {
        var current = observations[i];
        var previous = i > 0 ? observations[i - 1] : null;
        var key = JSON.stringify([String(current.year), String(current.period)]);
        if (!aligned[key]) {
          aligned[key] = { year: String(current.year), period: String(current.period) };
          periods.push(aligned[key]);
        }
        var absoluteChange = previous ? Number(current.value) - Number(previous.value) : null;
        var percentageChange = !previous || Number(previous.value) === 0 ? null : absoluteChange / Number(previous.value);
        aligned[key][field] = { previous: previous, current: current, absoluteChange: absoluteChange, percentageChange: percentageChange };
      }
    }
    collect(selectedSeries, 'selected');
    collect(comparisonSeries, 'comparison');
    periods.sort(function (a, b) {
      var yearOrder = Number(E.enDigits(a.year)) - Number(E.enDigits(b.year));
      return yearOrder || seriesPeriodOrder(a.period) - seriesPeriodOrder(b.period) || a.period.localeCompare(b.period, 'fa');
    });

    var previousUnavailable = 'مشاهدهٔ قبلی در دسترس نیست';
    var zeroBasePercentageUnavailable = 'درصد ناموجود؛ مقدار قبلی صفر';
    var noObservationLabel = 'مشاهده‌ای از این سری در این دوره موجود نیست';
    function periodLabel(observation) {
      return /^[1-4]$/.test(String(observation.period)) ? 'سه‌ماهه ' + observation.period : String(observation.period);
    }
    function sourceLabel(observation) {
      return observation && observation.sourceRecorded && hasRecordedIndexSource(observation.source) ? observation.source : SOURCE_UNAVAILABLE_LABEL;
    }
    function pointCells(point) {
      if (!point) return [noObservationLabel, noObservationLabel, noObservationLabel, noObservationLabel, noObservationLabel, noObservationLabel, noObservationLabel, noObservationLabel, noObservationLabel, noObservationLabel];
      var previous = point.previous, current = point.current;
      var percentageChange = !previous ? previousUnavailable : (Number(previous.value) === 0 ? zeroBasePercentageUnavailable : point.percentageChange);
      return [
        previous ? String(previous.year) : previousUnavailable,
        previous ? periodLabel(previous) : previousUnavailable,
        previous ? Number(previous.value) : previousUnavailable,
        previous ? sourceLabel(previous) : previousUnavailable,
        String(current.year), periodLabel(current), Number(current.value), sourceLabel(current),
        previous ? point.absoluteChange : previousUnavailable,
        percentageChange
      ];
    }
    var groupHeader = new Array(20).fill('');
    groupHeader[0] = 'سری منتخب — ' + seriesDisplayName(selectedSeries);
    groupHeader[10] = 'سری دوم — ' + seriesDisplayName(comparisonSeries);
    var seriesHeaders = [
      'سال مشاهده قبلی', 'دوره مشاهده قبلی', 'مقدار شاخص قبلی', 'فایل منبع قبلی',
      'سال مشاهده فعلی', 'دوره مشاهده فعلی', 'مقدار شاخص فعلی', 'فایل منبع فعلی', 'تغییر مطلق', 'تغییر درصدی'
    ];
    var rows = [groupHeader, seriesHeaders.concat(seriesHeaders)];
    for (var periodIndex = 0; periodIndex < periods.length; periodIndex++) {
      var item = periods[periodIndex];
      rows.push(pointCells(item.selected).concat(pointCells(item.comparison)));
    }
    return {
      fileName: 'tadil-index-aligned-change-comparison.xlsx',
      sheets: [{
        name: 'تاریخچه تغییر هم‌تراز', rows: rows,
        cols: [12, 20, 16, 36, 12, 20, 16, 36, 16, 18, 12, 20, 16, 36, 12, 20, 16, 36, 16, 18],
        bold: [1, 2], hdr: [2], freeze: 2,
        numFmt: { 3: '#,##0.0', 7: '#,##0.0', 9: '#,##0.0', 10: '0.0%', 13: '#,##0.0', 17: '#,##0.0', 19: '#,##0.0', 20: '0.0%' }
      }]
    };
  }

  function exportAlignedSelectedSeriesChangeComparison() {
    var payload = buildAlignedSelectedSeriesChangeComparisonExport();
    if (!payload) return;
    if (payload.sheets[0].rows.length === 2) { alert('برای هیچ‌یک از دو سری مشاهده‌ای برای مقایسهٔ تغییر وجود ندارد.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function buildSelectedSeriesComparisonExport() {
    var selectedSeries = ui.selectedSeriesKey && state.catalog.series && state.catalog.series[ui.selectedSeriesKey];
    var comparisonSeries = ui.seriesComparisonKey && state.catalog.series && state.catalog.series[ui.seriesComparisonKey];
    if (!selectedSeries || !comparisonSeries) return null;

    var selectedRows = seriesObservationRows(selectedSeries);
    var comparisonRows = seriesObservationRows(comparisonSeries);
    var aligned = Object.create(null), periods = [];
    function collect(rows, field) {
      rows.forEach(function (observation) {
        var year = String(observation.year), period = String(observation.period);
        var key = JSON.stringify([year, period]);
        if (!aligned[key]) {
          aligned[key] = { year: year, period: period, selectedValue: null, comparisonValue: null };
          periods.push(aligned[key]);
        }
        aligned[key][field] = Number(observation.value);
      });
    }
    collect(selectedRows, 'selectedValue');
    collect(comparisonRows, 'comparisonValue');
    periods.sort(function (a, b) {
      return Number(a.year) - Number(b.year) || seriesPeriodOrder(a.period) - seriesPeriodOrder(b.period) || a.period.localeCompare(b.period, 'fa');
    });

    var rows = [[
      'سال', 'دوره', 'نوع انتشار',
      'شاخص سری منتخب — ' + seriesDisplayName(selectedSeries),
      'شاخص سری دوم — ' + seriesDisplayName(comparisonSeries),
      'تفاوت (سری دوم منهای سری منتخب)'
    ]];
    periods.forEach(function (item) {
      var quarterly = /^[1-4]$/.test(item.period);
      var difference = item.selectedValue === null || item.comparisonValue === null ? '' : item.comparisonValue - item.selectedValue;
      rows.push([
        item.year,
        quarterly ? 'سه‌ماهه ' + item.period : item.period,
        quarterly ? 'سه‌ماهه رسمی' : 'ماه مستقل',
        item.selectedValue === null ? '' : item.selectedValue,
        item.comparisonValue === null ? '' : item.comparisonValue,
        difference
      ]);
    });
    return {
      fileName: 'tadil-index-comparison.xlsx',
      sheets: [{ name: 'مقایسه دو سری شاخص', rows: rows, cols: [12, 22, 20, 48, 48, 34], bold: [1], hdr: [1], freeze: 1, numFmt: { 4: '#,##0.0', 5: '#,##0.0', 6: '#,##0.0' } }]
    };
  }

  function exportSelectedSeriesComparison() {
    var payload = buildSelectedSeriesComparisonExport();
    if (!payload) return;
    if (payload.sheets[0].rows.length === 1) { alert('برای این مقایسه داده‌ای برای خروجی وجود ندارد.'); return; }
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  function exportSelectedSeriesChart(button) {
    var chart = button && button.closest('.series-observation-chart');
    var sourceSvg = chart && chart.querySelector('svg.series-chart-svg');
    if (!sourceSvg) return;
    var isChangeChart = chart.classList.contains('series-change-chart');
    var viewBoxParts = String(sourceSvg.getAttribute('viewBox') || '').trim().split(/[ ,]+/).map(Number);
    var width = viewBoxParts.length === 4 ? viewBoxParts[2] : Number(sourceSvg.getAttribute('width'));
    var plotHeight = viewBoxParts.length === 4 ? viewBoxParts[3] : Number(sourceSvg.getAttribute('height'));
    if (!width || !plotHeight) { alert('اندازهٔ نمودار برای ذخیره‌سازی قابل خواندن نیست.'); return; }

    var legendItems = Array.prototype.slice.call(chart.querySelectorAll('.series-chart-legend span'));
    var heading = chart.querySelector('h3');
    var plotOffset = (isChangeChart ? 102 : 82) + legendItems.length * 20;
    var exportHeight = plotHeight + plotOffset;
    var svgNamespace = 'http://www.w3.org/2000/svg';
    var exportSvg = document.createElementNS(svgNamespace, 'svg');
    exportSvg.setAttribute('xmlns', svgNamespace);
    exportSvg.setAttribute('viewBox', '0 0 ' + width + ' ' + exportHeight);
    exportSvg.setAttribute('width', width);
    exportSvg.setAttribute('height', exportHeight);
    exportSvg.setAttribute('style', 'font-family:' + window.getComputedStyle(sourceSvg).fontFamily + ';');

    var background = document.createElementNS(svgNamespace, 'rect');
    background.setAttribute('x', '0'); background.setAttribute('y', '0');
    background.setAttribute('width', width); background.setAttribute('height', exportHeight);
    background.setAttribute('fill', '#ffffff');
    exportSvg.appendChild(background);

    function addSvgText(text, x, y, size, weight) {
      var node = document.createElementNS(svgNamespace, 'text');
      node.setAttribute('x', x); node.setAttribute('y', y);
      node.setAttribute('text-anchor', 'end'); node.setAttribute('direction', 'rtl');
      node.setAttribute('unicode-bidi', 'plaintext'); node.setAttribute('font-size', size);
      node.setAttribute('font-weight', weight || '400'); node.setAttribute('font-family', window.getComputedStyle(sourceSvg).fontFamily);
      node.setAttribute('fill', '#142d50'); node.textContent = text;
      exportSvg.appendChild(node);
      return node;
    }
    addSvgText(heading ? heading.textContent.trim() : 'نمودار شاخص', width - 16, 25, 16, '700');
    var startSelect = chart.querySelector('[data-series-chart-year="start"]');
    var endSelect = chart.querySelector('[data-series-chart-year="end"]');
    var startYear = startSelect ? startSelect.value : (isChangeChart ? ui.seriesChartYearStart : '');
    var endYear = endSelect ? endSelect.value : (isChangeChart ? ui.seriesChartYearEnd : '');
    if (startYear && endYear) addSvgText('بازهٔ سال ' + startYear + ' تا ' + endYear, width - 16, 46, 12, '400');
    if (isChangeChart) {
      var minBound = chart.querySelector('[data-series-change-absolute-bound="min"]');
      var maxBound = chart.querySelector('[data-series-change-absolute-bound="max"]');
      var boundsLabel = 'محدودهٔ تغییر مطلق: حداقل ' + (minBound && minBound.value ? minBound.value : 'بدون حد') + '؛ حداکثر ' + (maxBound && maxBound.value ? maxBound.value : 'بدون حد');
      addSvgText(boundsLabel, width - 16, 67, 12, '400');
    }

    legendItems.forEach(function (item, index) {
      var icon = item.querySelector('i');
      var label = item.textContent.trim();
      var color = icon && icon.classList.contains('secondary') ? '#a3417b' : '#315f9d';
      var y = (isChangeChart ? 88 : 67) + index * 20;
      var markerX = width - 18;
      if (icon && icon.classList.contains('series-chart-series-key')) {
        var line = document.createElementNS(svgNamespace, 'line');
        line.setAttribute('x1', markerX - 12); line.setAttribute('x2', markerX + 2);
        line.setAttribute('y1', y - 4); line.setAttribute('y2', y - 4);
        line.setAttribute('stroke', color); line.setAttribute('stroke-width', '3');
        exportSvg.appendChild(line);
      } else if (icon && icon.classList.contains('series-chart-zero-key')) {
        var zeroLine = document.createElementNS(svgNamespace, 'line');
        zeroLine.setAttribute('x1', markerX - 12); zeroLine.setAttribute('x2', markerX + 2);
        zeroLine.setAttribute('y1', y - 4); zeroLine.setAttribute('y2', y - 4);
        zeroLine.setAttribute('stroke', '#7d6a45'); zeroLine.setAttribute('stroke-width', '2');
        exportSvg.appendChild(zeroLine);
      } else if (icon && icon.classList.contains('series-chart-unavailable-key')) {
        var cross = document.createElementNS(svgNamespace, 'text');
        cross.setAttribute('x', markerX - 5); cross.setAttribute('y', y + 1);
        cross.setAttribute('text-anchor', 'middle'); cross.setAttribute('font-size', '16');
        cross.setAttribute('font-weight', '700'); cross.setAttribute('fill', '#a3417b'); cross.textContent = '×';
        exportSvg.appendChild(cross);
      } else if (icon && icon.classList.contains('quarterly')) {
        var circle = document.createElementNS(svgNamespace, 'circle');
        circle.setAttribute('cx', markerX - 5); circle.setAttribute('cy', y - 4);
        circle.setAttribute('r', '4'); circle.setAttribute('fill', '#ffffff');
        circle.setAttribute('stroke', color); circle.setAttribute('stroke-width', '2');
        exportSvg.appendChild(circle);
      } else {
        var square = document.createElementNS(svgNamespace, 'rect');
        square.setAttribute('x', markerX - 9); square.setAttribute('y', y - 8);
        square.setAttribute('width', '7'); square.setAttribute('height', '7'); square.setAttribute('fill', color);
        exportSvg.appendChild(square);
      }
      var labelNode = addSvgText(label, width - 30, y, 12, '400');
      labelNode.setAttribute('fill', '#46566b');
    });

    var plotClone = sourceSvg.cloneNode(true);
    var sourceNodes = [sourceSvg].concat(Array.prototype.slice.call(sourceSvg.querySelectorAll('*')));
    var cloneNodes = [plotClone].concat(Array.prototype.slice.call(plotClone.querySelectorAll('*')));
    var styleProperties = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'direction', 'dominant-baseline'];
    for (var nodeIndex = 0; nodeIndex < sourceNodes.length && nodeIndex < cloneNodes.length; nodeIndex++) {
      var computed = window.getComputedStyle(sourceNodes[nodeIndex]);
      var inlineStyles = [];
      for (var styleIndex = 0; styleIndex < styleProperties.length; styleIndex++) {
        var property = styleProperties[styleIndex], value = computed.getPropertyValue(property);
        if (value) inlineStyles.push(property + ':' + value);
      }
      if (inlineStyles.length) cloneNodes[nodeIndex].setAttribute('style', inlineStyles.join(';'));
    }
    var plotGroup = document.createElementNS(svgNamespace, 'g');
    plotGroup.setAttribute('transform', 'translate(0 ' + plotOffset + ')');
    while (plotClone.firstChild) plotGroup.appendChild(plotClone.firstChild);
    exportSvg.appendChild(plotGroup);

    var serialized = new XMLSerializer().serializeToString(exportSvg);
    var svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    var svgUrl = URL.createObjectURL(svgBlob);
    var image = new Image();
    image.onload = function () {
      URL.revokeObjectURL(svgUrl);
      var canvas = document.createElement('canvas');
      var scale = 2;
      canvas.width = Math.round(width * scale); canvas.height = Math.round(exportHeight * scale);
      var context = canvas.getContext('2d');
      if (!context) { alert('ساخت تصویر نمودار ممکن نشد.'); return; }
      context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      var filename = (isChangeChart ? 'index-change-chart-' + (ui.seriesChangeMode === 'percentage' ? 'percentage' : 'absolute') : 'index-chart') + '-' + (startYear || '') + '-' + (endYear || '') + '.png';
      function download(url, revokeUrl) {
        var anchor = document.createElement('a');
        anchor.href = url; anchor.download = filename; anchor.style.display = 'none';
        document.body.appendChild(anchor); anchor.click(); document.body.removeChild(anchor);
        if (revokeUrl) setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      }
      if (canvas.toBlob) {
        canvas.toBlob(function (pngBlob) {
          if (!pngBlob) { download(canvas.toDataURL('image/png'), false); return; }
          var pngUrl = URL.createObjectURL(pngBlob);
          download(pngUrl, true);
        }, 'image/png');
      } else download(canvas.toDataURL('image/png'), false);
    };
    image.onerror = function () {
      URL.revokeObjectURL(svgUrl);
      alert('تصویر نمودار ساخته نشد. دوباره تلاش کنید.');
    };
    image.src = svgUrl;
  }

  function exportExcel() {
    if (!ui.result) { alert('ابتدا محاسبه را انجام دهید.'); return; }
    var payload = buildExcelSheets();
    if (!api) { alert('خروجی Excel فقط در نسخه دسکتاپ فعال است.'); return; }
    api.exportExcel(payload).then(function (r) {
      if (r && r.ok) alert('فایل Excel ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  }

  // ---------- persistence ----------
  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' بایت';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' کیلوبایت';
    return (n / (1024 * 1024)).toFixed(2) + ' مگابایت';
  }
  function updateDbInfoBox() {
    var box = $('db-info-box');
    if (!box) return;
    if (!(api && api.dbLoadState)) {
      box.innerHTML = '<div class="msg info">در این محیط (بدون Electron) ذخیره‌سازی موقت مرورگر فعال است. در نسخهٔ دسکتاپ ویندوز، پایگاه دادهٔ محلی SQLite جایگزین آن می‌شود.</div>';
      return;
    }
    var info = storage.info || {};
    var html = '';
    if (storage.error) html += '<div class="msg warn">خطای پایگاه داده: ' + esc(storage.error) + '</div>';
    html += '<div class="db-info-grid">';
    html += '<span><b>مسیر فایل:</b><code dir="ltr">' + esc(info.path || '—') + '</code></span>';
    html += '<span><b>حالت ژورنال:</b>' + esc(info.journalMode || '—') + '</span>';
    html += '<span><b>کلید خارجی:</b>' + esc(info.foreignKeys ? 'فعال' : 'غیرفعال') + '</span>';
    html += '<span><b>Busy timeout:</b>' + esc(info.busyTimeout == null ? '—' : info.busyTimeout + 'ms') + '</span>';
    html += '<span><b>همگام‌سازی:</b>' + esc(info.synchronous === 1 ? 'NORMAL' : (info.synchronous === 2 ? 'FULL' : String(info.synchronous || '—'))) + '</span>';
    html += '<span><b>یکپارچگی:</b>' + esc(info.integrity || '—') + '</span>';
    html += '<span><b>قراردادها:</b>' + esc(info.contracts == null ? '—' : info.contracts) + '</span>';
    html += '<span><b>سری شاخص:</b>' + esc(info.series == null ? '—' : info.series) + '</span>';
    html += '<span><b>مقادیر شاخص:</b>' + esc(info.observations == null ? '—' : info.observations) + '</span>';
    html += '<span><b>حجم فایل:</b>' + esc(formatBytes(info.size)) + '</span>';
    html += '</div>';
    box.innerHTML = html;
  }
  function flushDbSave() {
    if (!(api && api.dbSaveState) || !storage.pending || storage.saving) return;
    storage.saving = true;
    storage.pending = false;
    api.dbSaveState(state).then(function (res) {
      storage.saving = false;
      if (res && res.ok) { storage.error = ''; storage.info = res.info || storage.info; }
      else storage.error = (res && res.error) || 'ذخیره‌سازی پایگاه داده ناموفق بود.';
      updateDbInfoBox();
      if (storage.pending) flushDbSave();
    }).catch(function (err) {
      storage.saving = false;
      storage.error = (err && err.message) ? err.message : String(err);
      updateDbInfoBox();
      if (storage.pending) flushDbSave();
    });
  }
  function saveLocalNow() {
    if (!storage.ready) return;
    if (api && api.dbSaveState) {
      if (storage.timer) { clearTimeout(storage.timer); storage.timer = null; }
      storage.pending = true;
      flushDbSave();
    } else saveLocal();
  }
  function saveLocal() {
    if (!storage.ready) return;
    if (api && api.dbSaveState) {
      storage.pending = true;
      if (storage.timer) clearTimeout(storage.timer);
      storage.timer = setTimeout(function () { storage.timer = null; flushDbSave(); }, 220);
      return;
    }
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { }
  }
  function loadLocal() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return false;
      var o = normalizeStateForLoad(JSON.parse(raw));
      if (o && o.catalog) { state = o; return true; }
    } catch (e) { }
    return false;
  }

  function refreshContractActionButtons() {
    var hasContract = !!currentContract();
    if ($('btn-save-contract')) $('btn-save-contract').disabled = !hasContract;
  }

  function deepCopy(value) { return JSON.parse(JSON.stringify(value)); }

  function activeContractIndicatorKeys(c) {
    var keys = [], seen = Object.create(null);
    function add(key) { if (!seen[key]) { seen[key] = true; keys.push(key); } }
    (c.chapters || []).forEach(function (ch) {
      if (!ch) return;
      if (ch.mode === 'equip') add(E.seriesKey('total', '*', '*'));
      else if (ch.mode === 'field') add(E.seriesKey('field', ch.list, '*'));
      else if (ch.mode === 'material' && ch.materialTarget) add(E.seriesKey('group', ch.list, ch.materialTarget));
      else if (ch.list && ch.code) add(E.seriesKey('group', ch.list, ch.code));
    });
    var settings = ensureEquipmentSettings(c);
    if (settings.civilDiscipline) add(E.seriesKey('field', settings.civilDiscipline, '*'));
    (settings.estimates || []).forEach(function (item) { if (item && item.discipline) add(E.seriesKey('field', item.discipline, '*')); });
    return keys;
  }
  function buildContractExportPayload(c, filename) {
    var catalog = state.catalog || { sources: [], series: {}, lists: {} };
    var neededKeys = activeContractIndicatorKeys(c);
    var neededSeries = Object.create(null);
    neededKeys.forEach(function (key) {
      if (catalog.series && catalog.series[key]) neededSeries[key] = deepCopy(catalog.series[key]);
    });
    var sourceNames = Object.create(null);
    Object.keys(neededSeries).forEach(function (key) {
      var item = neededSeries[key] || {}, sourcesByYear = item.obsSources || {};
      Object.keys(sourcesByYear).forEach(function (year) {
        var byPeriod = sourcesByYear[year] || {};
        Object.keys(byPeriod).forEach(function (period) {
          if (hasRecordedIndexSource(byPeriod[period])) sourceNames[byPeriod[period]] = true;
        });
      });
    });
    var neededLists = Object.create(null);
    (c.chapters || []).forEach(function (ch) {
      if (ch && ch.list && catalog.lists && catalog.lists[ch.list]) neededLists[ch.list] = deepCopy(catalog.lists[ch.list]);
    });
    Object.keys(neededSeries).forEach(function (key) {
      var item = neededSeries[key] || {};
      if (item.list && item.list !== '*' && catalog.lists && catalog.lists[item.list] && !neededLists[item.list]) neededLists[item.list] = deepCopy(catalog.lists[item.list]);
    });
    var contractCopy = deepCopy(c);
    E.syncPreviousAmounts(contractCopy);
    var adjustmentStatuses = [];
    (contractCopy.statuses || []).forEach(function (st) {
      var result;
      try { result = E.computeSheet(catalog, contractCopy, st); }
      catch (err) { result = { ok: false, messages: [{ level: 'error', text: 'خطای محاسبه: ' + err.message }], rows: [], summary: [], total: '0', totalDays: 0 }; }
      adjustmentStatuses.push({ statusId: st.id, no: st.no, kind: st.kind, from: st.from, to: st.to, ok: result.ok, total: result.total, totalDays: result.totalDays, summary: result.summary, messages: result.messages, rows: result.rows, equipmentFallback: result.equipmentFallback || null });
    });
    return {
      format: 'tadil-contract', formatVersion: 1, appVersion: '1.6.0',
      exportedAt: new Date().toISOString(),
      title: c.title || c.contractNo || 'قرارداد',
      contract: deepCopy(c),
      catalog: {
        version: catalog.version || 1,
        sources: (catalog.sources || []).filter(function (source) { return source && sourceNames[source.name]; }).map(deepCopy),
        series: neededSeries,
        lists: neededLists
      },
      adjustmentSheet: { generatedAt: new Date().toISOString(), statuses: adjustmentStatuses }
    };
  }
  function mergeImportedCatalog(importedCatalog, sourceName) {
    var result = { addedSeries: 0, mergedSeries: 0, addedObservations: 0, skippedDuplicates: 0 };
    if (!importedCatalog || !importedCatalog.series) return result;
    state.catalog = state.catalog || { sources: [], series: {}, lists: {} };
    state.catalog.series = state.catalog.series || {};
    state.catalog.lists = state.catalog.lists || {};
    state.catalog.sources = state.catalog.sources || [];
    var importedSeries = importedCatalog.series || {};
    Object.keys(importedSeries).forEach(function (key) {
      var incoming = importedSeries[key];
      if (!incoming) return;
      var existing = state.catalog.series[key];
      if (!existing) {
        existing = deepCopy(incoming);
        existing.key = key;
        existing.obs = existing.obs || {};
        existing.obsSources = existing.obsSources || {};
        state.catalog.series[key] = existing;
        result.addedSeries++;
        return;
      }
      result.mergedSeries++;
      var incomingObs = incoming.obs || {};
      var incomingSources = incoming.obsSources || {};
      existing.obs = existing.obs || {};
      existing.obsSources = existing.obsSources || {};
      existing.titles = existing.titles || {};
      Object.keys(incoming.titles || {}).forEach(function (year) { if (!existing.titles[year]) existing.titles[year] = incoming.titles[year]; });
      Object.keys(incomingObs).forEach(function (year) {
        if (!existing.obs[year]) existing.obs[year] = {};
        if (!existing.obsSources[year]) existing.obsSources[year] = {};
        Object.keys(incomingObs[year] || {}).forEach(function (period) {
          if (Object.prototype.hasOwnProperty.call(existing.obs[year], period)) {
            result.skippedDuplicates++;
            return;
          }
          existing.obs[year][period] = incomingObs[year][period];
          if (incomingSources[year] && incomingSources[year][period]) existing.obsSources[year][period] = incomingSources[year][period];
          result.addedObservations++;
        });
      });
      if (incoming.obsNotes) {
        existing.obsNotes = existing.obsNotes || {};
        Object.keys(incoming.obsNotes).forEach(function (year) {
          if (!existing.obsNotes[year]) existing.obsNotes[year] = {};
          Object.keys(incoming.obsNotes[year] || {}).forEach(function (period) { if (!Object.prototype.hasOwnProperty.call(existing.obsNotes[year], period)) existing.obsNotes[year][period] = incoming.obsNotes[year][period]; });
        });
      }
    });
    Object.keys(importedCatalog.lists || {}).forEach(function (listName) {
      var incomingList = importedCatalog.lists[listName];
      if (!incomingList) return;
      if (!state.catalog.lists[listName]) state.catalog.lists[listName] = { name: listName, codes: {} };
      state.catalog.lists[listName].codes = state.catalog.lists[listName].codes || {};
      Object.keys(incomingList.codes || {}).forEach(function (code) { if (!Object.prototype.hasOwnProperty.call(state.catalog.lists[listName].codes, code)) state.catalog.lists[listName].codes[code] = incomingList.codes[code]; });
    });
    (importedCatalog.sources || []).forEach(function (source) {
      if (!source) return;
      state.catalog.sources.push({ kind: source.kind || '', name: source.name || sourceName || 'فایل قرارداد', date: source.date || new Date().toISOString(), rows: source.rows || 0 });
    });
    return result;
  }
  function remapImportedContract(importedContract) {
    var c = normalizeContractForLoad(deepCopy(importedContract || {}));
    c.id = uid('c');
    var chapterMap = Object.create(null);
    c.chapters = (c.chapters || []).map(function (ch) {
      var oldId = ch.id || '';
      var newId = uid('ch');
      chapterMap[oldId] = newId;
      ch.id = newId;
      return ch;
    });
    c.statuses = (c.statuses || []).map(function (st, index) {
      st.id = uid('s');
      if (st.no == null || st.no === '') st.no = String(index + 1);
      var newLines = {};
      var oldLines = st.lines || {};
      Object.keys(oldLines).forEach(function (oldChapterId) {
        var newChapterId = chapterMap[oldChapterId];
        if (newChapterId) newLines[newChapterId] = oldLines[oldChapterId];
      });
      c.chapters.forEach(function (ch) {
        if (!newLines[ch.id]) newLines[ch.id] = { current: '', prev: '' };
      });
      st.lines = newLines;
      return st;
    });
    var baseTitle = String(c.title || c.contractNo || 'قرارداد').trim();
    var title = baseTitle + ' (فراخوانی‌شده)';
    var counter = 2;
    var existingTitles = state.contracts.map(function (item) { return String((item && item.title) || ''); });
    while (existingTitles.indexOf(title) >= 0) {
      title = baseTitle + ' (فراخوانی‌شده ' + counter + ')';
      counter++;
    }
    c.title = title;
    return c;
  }
  function parseContractFile(json) {
    var o = JSON.parse(json);
    var contract = null, catalog = null;
    if (o && o.format === 'tadil-contract' && o.contract) {
      contract = o.contract;
      catalog = o.catalog || null;
    } else if (o && Array.isArray(o.contracts) && o.contracts.length) {
      contract = o.contracts[0];
      catalog = o.catalog || null;
    } else if (o && o.id && (o.chapters || o.statuses || o.contractNo)) {
      contract = o;
    }
    if (!contract) throw new Error('فایل انتخاب‌شده حاوی قرارداد معتبر نیست.');
    return { contract: contract, catalog: catalog || { sources: [], series: {}, lists: {} } };
  }

  function doSaveContract() {
    var c = currentContract();
    if (!c) { alert('قرارداد فعالی برای ذخیره وجود ندارد. ابتدا یک قرارداد انتخاب یا بسازید.'); return; }
    var payload = buildContractExportPayload(c);
    var safeName = String(c.title || c.contractNo || 'contract').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60) || 'contract';
    var filePayload = { json: JSON.stringify(payload, null, 1), suggestedName: safeName + '.tadilcontract.json' };
    if (api && api.saveContract) {
      api.saveContract(filePayload).then(function (r) { if (r && r.ok) alert('قرارداد جاری ذخیره شد: ' + r.filePath); else if (r && r.error) alert('خطا: ' + r.error); });
    } else {
      var blob = new Blob([filePayload.json], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filePayload.suggestedName; a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    }
  }
  function applyImportedContract(r, filePath, info) {
    try {
      var parsed = parseContractFile(r.json);
      var before = stateSnapshot();
      var merged = mergeImportedCatalog(parsed.catalog, (info && info.name) || filePath || 'فایل قرارداد');
      var newContract = remapImportedContract(parsed.contract);
      state.contracts.push(newContract);
      ui.activeContractId = newContract.id;
      ui.activeStatusId = null; ui.result = null;
      ui.selectedSeriesKey = null; ui.seriesComparisonKey = null;
      renderAll(); resetHistory();
      recordHistoryChange(before);
      saveLocalNow();
      alert('قرارداد «' + newContract.title + '» به انتهای فهرست اضافه شد. شاخص‌های تکراری بدون خطا کنار داده‌های موجود حفظ شدند (' + merged.addedSeries + ' سری جدید، ' + merged.addedObservations + ' مشاهدهٔ جدید، ' + merged.skippedDuplicates + ' مقدار تکراری حفظ‌شده).');
    } catch (e) { alert('خطا در فراخوانی قرارداد: ' + e.message); }
  }
  function doLoadContract() {
    if (api && api.openContract) {
      api.openContract().then(function (r) { if (!r || !r.ok) return; applyImportedContract(r, r.filePath, r.info); });
      return;
    }
    var input = document.createElement('input');
    input.type = 'file'; input.accept = '.tadilcontract,.json,application/json';
    input.onchange = function () {
      var f = input.files && input.files[0]; if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { applyImportedContract({ json: String(reader.result || '') }, f.name, { name: f.name }); };
      reader.readAsText(f, 'utf-8');
    };
    input.click();
  }

  function doSave() {
    var c = currentContract();
    var payload = { json: JSON.stringify(state, null, 1), suggestedName: (c && c.title ? c.title : 'tadil') + '.tadilproj' };
    saveLocalNow();
    if (api) {
      api.saveProject(payload).then(function (r) { if (r && r.ok) alert('ذخیره شد: ' + r.filePath); else if (r && r.error) alert('خطا: ' + r.error); });
    } else {
      var blob = new Blob([payload.json], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = payload.suggestedName; a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    }
  }

  function doOpen() {
    if (!api) return;
    api.openProject().then(function (r) {
      if (!r || !r.ok) return;
      var info = r.info || {};
      var name = info.name || String(r.filePath || '').split(/[\\/]/).pop() || 'فایل پروژه';
      var dateLabel = info.modifiedAt ? new Date(info.modifiedAt).toLocaleString('fa-IR') : 'نامشخص';
      if (!confirm('پروژهٔ فعلی کامل جایگزین شود؟\nنام بکاپ: ' + name + '\nتاریخ بکاپ: ' + dateLabel)) return;
      try {
        var o = normalizeStateForLoad(JSON.parse(r.json));
        if (!o || !o.catalog) throw new Error('فایل پروژه معتبر نیست.');
        state = o;
        state.contracts = state.contracts || [];
        if (state.contracts.length) ui.activeContractId = state.contracts[0].id; else ui.activeContractId = null;
        ui.activeStatusId = null; ui.result = null;
        ui.selectedSeriesKey = null; ui.seriesComparisonKey = null; ui.seriesDetailsExpanded = false;
        $('series-detail-search').value = '';
        renderAll();
        resetHistory();
        saveLocalNow();
      } catch (e) { alert('خطا در بازکردن پروژه: ' + e.message); }
    });
  }

  function bindDatabaseSettings() {
    if ($('btn-db-change-path')) $('btn-db-change-path').addEventListener('click', function () {
      if (!(api && api.dbChangePath)) { alert('این امکان فقط در نسخه دسکتاپ فعال است.'); return; }
      if (!confirm('فایل پایگاه دادهٔ مقصد انتخاب می‌شود. اگر فایل موجود باشد داده‌های آن بارگذاری می‌شود و در غیر این صورت پایگاه دادهٔ فعلی به آن مسیر منتقل می‌شود. ادامه؟')) return;
      api.dbChangePath(state).then(function (r) {
        if (!r || !r.ok) { if (r && r.error) alert('خطا: ' + r.error); return; }
        storage.info = r.info || storage.info;
        if (r.state) {
          var loaded = normalizeStateForLoad(r.state);
          if (loaded) { state = loaded; ui.activeContractId = state.contracts.length ? state.contracts[0].id : null; ui.activeStatusId = null; ui.result = null; renderAll(); resetHistory(); }
        } else saveLocalNow();
        updateDbInfoBox();
        alert('مسیر پایگاه داده تغییر کرد: ' + (r.path || ''));
      }).catch(function (err) { alert('خطا در تغییر مسیر: ' + (err && err.message ? err.message : err)); });
    });
    if ($('btn-db-backup')) $('btn-db-backup').addEventListener('click', function () {
      if (!(api && api.dbBackup)) { alert('این امکان فقط در نسخه دسکتاپ فعال است.'); return; }
      saveLocalNow();
      setTimeout(function () {
        api.dbBackup().then(function (r) {
          if (r && r.ok) { alert('پشتیبان پایگاه داده ذخیره شد: ' + r.path + (r.size ? ' (' + formatBytes(r.size) + ')' : '')); updateDbInfoBox(); }
          else if (r && r.error) alert('خطا: ' + r.error);
        });
      }, 350);
    });
    if ($('btn-db-restore')) $('btn-db-restore').addEventListener('click', function () {
      if (!(api && api.dbRestore)) { alert('این امکان فقط در نسخه دسکتاپ فعال است.'); return; }
      if (!confirm('بازیابی پایگاه داده، وضعیت فعلی را با فایل پشتیبان جایگزین می‌کند. ادامه؟')) return;
      api.dbRestore().then(function (r) {
        if (!r || !r.ok) { if (r && r.error) alert('خطا: ' + r.error); return; }
        storage.info = r.info || storage.info;
        if (r.state) {
          var loaded = normalizeStateForLoad(r.state);
          if (loaded) { state = loaded; ui.activeContractId = state.contracts.length ? state.contracts[0].id : null; ui.activeStatusId = null; ui.result = null; renderAll(); resetHistory(); saveLocalNow(); }
        }
        updateDbInfoBox();
        alert('پایگاه داده با موفقیت بازیابی شد.');
      }).catch(function (err) { alert('خطا در بازیابی: ' + (err && err.message ? err.message : err)); });
    });
    if ($('btn-db-reveal')) $('btn-db-reveal').addEventListener('click', function () { if (api && api.dbReveal) api.dbReveal(); });
    if ($('btn-db-audit')) $('btn-db-audit').addEventListener('click', function () {
      if (!(api && api.dbAuditLogs)) return;
      var box = $('db-audit-box');
      if (!box) return;
      api.dbAuditLogs({ limit: 25 }).then(function (r) {
        box.hidden = false;
        if (!r || !r.ok || !r.logs || !r.logs.length) { box.innerHTML = '<div class="hint">گزارش ممیزی خالی است.</div>'; return; }
        var html = '<h3>۲۵ رویداد آخر ممیزی پایگاه داده</h3><div class="table-wrap"><table class="grid"><thead><tr><th>زمان</th><th>موجودیت</th><th>شناسه</th><th>عملیات</th><th>جزئیات</th></tr></thead><tbody>';
        r.logs.forEach(function (log) {
          html += '<tr><td dir="ltr">' + esc(log.createdAt || '') + '</td><td>' + esc(log.entityType || '') + '</td><td dir="ltr">' + esc(log.entityId || '') + '</td><td>' + esc(log.action || '') + '</td><td class="txt" dir="ltr">' + esc(JSON.stringify(log.details || {})) + '</td></tr>';
        });
        box.innerHTML = html + '</tbody></table></div>';
      });
    });
  }

  function finishInitialRender(restored, sourceLabel) {
    renderAll();
    resetHistory();
    refreshContractActionButtons();
    updateDbInfoBox();
    if (sourceLabel === 'sqlite') {
      setImportMsg('<div class="msg info">آخرین وضعیت به‌صورت خودکار از پایگاه دادهٔ محلی SQLite بازیابی شد. «ذخیره پروژه» بکاپ کامل پروژه است و «ذخیره قرارداد جاری» فقط قرارداد انتخاب‌شده را جدا می‌کند.</div>');
    } else if (sourceLabel === 'migrated') {
      setImportMsg('<div class="msg info">داده‌های نسخهٔ قبلی از حافظهٔ مرورگر به پایگاه دادهٔ محلی SQLite منتقل شد. «ذخیره پروژه» بکاپ کامل پروژه است و «ذخیره قرارداد جاری» فقط قرارداد انتخاب‌شده را جدا می‌کند.</div>');
    } else if (restored) {
      setImportMsg('<div class="msg info">آخرین وضعیت از حافظهٔ محلی بازیابی شد. «ذخیره پروژه» بکاپ کامل پروژه است و «ذخیره قرارداد جاری» فقط قرارداد انتخاب‌شده را جدا می‌کند.</div>');
    }
  }
  function initStorage() {
    if (api && api.dbLoadState) {
      api.dbLoadState().then(function (res) {
        storage.ready = true;
        storage.mode = 'sqlite';
        storage.info = res && res.info ? res.info : null;
        if (res && res.ok && res.state) {
          state = normalizeStateForLoad(res.state) || state;
          finishInitialRender(true, 'sqlite');
        } else {
          var legacyRestored = loadLocal();
          finishInitialRender(legacyRestored, legacyRestored ? 'migrated' : '');
          if (legacyRestored) { saveLocalNow(); try { localStorage.removeItem(LS_KEY); } catch (e) { } }
          if (res && !res.ok) {
            storage.error = res.error || 'پایگاه داده در دسترس نیست.';
            updateDbInfoBox();
          }
        }
      }).catch(function (err) {
        storage.ready = true; storage.mode = 'local'; storage.error = err && err.message ? err.message : String(err);
        var restored = loadLocal();
        finishInitialRender(restored, '');
        setImportMsg('<div class="msg warn">دسترسی به پایگاه داده SQLite ممکن نشد؛ ذخیره‌سازی موقت مرورگر استفاده شد: ' + esc(storage.error) + '</div>');
      });
    } else {
      storage.ready = true; storage.mode = 'local';
      var restoredLocal = loadLocal();
      finishInitialRender(restoredLocal, '');
    }
  }

  function renderAll() {
    renderStats(); renderCatalog(); renderSeriesDetails(); renderContractSelect();
    if (!state.contracts.length) { state.contracts.push(newContract()); ui.activeContractId = state.contracts[0].id; }
    if (!ui.activeContractId) ui.activeContractId = state.contracts[0].id;
    renderContractForm(); renderChapters(); renderStatusSelect(); renderStatusForm(); renderLines(); renderResults();
    refreshContractActionButtons();
  }

  // ---------- init ----------
  handleFile($('file-fasli'), 'group');
  handleFile($('file-reshte'), 'field');
  handleFile($('file-kolli'), 'total');
  $('import-msg').addEventListener('click', function (event) {
    var button = event.target.closest('button[data-import-action]');
    if (!button || !this.contains(button) || !pendingIndexImport) return;
    var action = button.getAttribute('data-import-action');
    var staged = pendingIndexImport;
    pendingIndexImport = null;
    if (action === 'cancel') {
      setImportMsg('<div class="msg info">واردسازی فایل ' + esc(staged.filename) + ' لغو شد؛ کاتالوگ بدون تغییر باقی ماند.</div>');
      return;
    }
    if (action === 'continue') {
      try { mergeIndexImport(staged.parsed, staged.kind, staged.filename); }
      catch (err) { setImportMsg('<div class="msg error">خطا در خواندن فایل: ' + esc(err.message) + '</div>'); }
    }
  });
  $('idx-search').addEventListener('input', renderCatalog);
  $('idx-kind').addEventListener('change', renderCatalog);
  $('idx-bookmarked').addEventListener('change', renderCatalog);
  $('idx-year').addEventListener('change', renderCatalog);
  $('idx-coverage-gaps').addEventListener('change', renderCatalog);
  $('idx-source').addEventListener('change', renderCatalog);
  $('idx-provenance').addEventListener('change', renderCatalog);
  $('idx-quality').addEventListener('change', renderCatalog);
  $('catalog-source-compare-a').addEventListener('change', function () { ui.catalogSourceRowLimit = 5; renderCatalog(); });
  $('catalog-source-compare-b').addEventListener('change', function () { ui.catalogSourceRowLimit = 5; renderCatalog(); });
  $('catalog-source-comparison-toggle').addEventListener('click', function () { ui.catalogSourceCompareExpanded = !ui.catalogSourceCompareExpanded; renderCatalog(); });
  $('catalog-source-page-size').addEventListener('change', function () { ui.catalogSourceRowLimit = Number(this.value) || 5; renderCatalog(); });
  $('idx-sort').addEventListener('change', renderCatalog);
  $('idx-observation-count-min').addEventListener('input', renderCatalog);
  $('idx-observation-count-max').addEventListener('input', renderCatalog);
  $('idx-latest-value-min').addEventListener('input', renderCatalog);
  $('idx-latest-value-max').addEventListener('input', renderCatalog);
  $('idx-latest-absolute-change-min').addEventListener('input', renderCatalog);
  $('idx-latest-absolute-change-max').addEventListener('input', renderCatalog);
  $('idx-latest-percent-change-min').addEventListener('input', renderCatalog);
  $('idx-latest-percent-change-max').addEventListener('input', renderCatalog);
  $('catalog-toggle').addEventListener('click', function () {
    ui.catalogExpanded = !ui.catalogExpanded;
    ui.catalogSourceCompareExpanded = ui.catalogExpanded;
    if (ui.catalogExpanded) ui.catalogSourceRowLimit = 5;
    renderCatalog();
  });
  $('catalog-wrap').addEventListener('dblclick', function (event) {
    var row = event.target.closest('tr[data-series-key]');
    if (!row || !this.contains(row)) return;
    var key = row.getAttribute('data-series-key');
    if (!state.catalog.series || !state.catalog.series[key]) return;
    ui.selectedSeriesKey = key;
    seriesChangeHistorySearch = '';
    ui.seriesComparisonKey = null;
    ui.seriesChartYearStart = null;
    ui.seriesChartYearEnd = null;
    ui.seriesChangeAbsoluteMin = '';
    ui.seriesChangeAbsoluteMax = '';
    ui.seriesDetailsExpanded = false;
    ui.seriesSectionOpen = { history: true, statistics: true, provenance: true, coverage: true, chart: true, changeChart: true, observations: true };
    $('series-detail-search').value = '';
    $('series-detail-year-start').value = 'all';
    $('series-detail-year-end').value = 'all';
    $('series-detail-value-min').value = '';
    $('series-detail-value-max').value = '';
    $('series-detail-source-filter').value = 'all';
    renderCatalog();
    renderSeriesDetails();
  });
  $('series-detail-search').addEventListener('input', renderSeriesDetails);
  $('series-details-root').addEventListener('input', function (event) {
    var noteInput = event.target && event.target.closest('[data-index-observation-note]');
    if (noteInput && this.contains(noteInput)) {
      var series = ui.selectedSeriesKey && state.catalog.series && state.catalog.series[ui.selectedSeriesKey];
      if (!series) return;
      var noteYear = noteInput.getAttribute('data-year'), notePeriod = noteInput.getAttribute('data-period');
      var noteValue = noteInput.value;
      if (noteValue.trim()) {
        if (!series.obsNotes) series.obsNotes = {};
        if (!series.obsNotes[noteYear]) series.obsNotes[noteYear] = {};
        series.obsNotes[noteYear][notePeriod] = noteValue;
      } else if (series.obsNotes && series.obsNotes[noteYear]) {
        delete series.obsNotes[noteYear][notePeriod];
        if (!Object.keys(series.obsNotes[noteYear]).length) delete series.obsNotes[noteYear];
        if (!Object.keys(series.obsNotes).length) delete series.obsNotes;
      }
      var marker = noteInput.parentNode.querySelector('[data-index-note-marker]');
      if (marker) marker.hidden = !noteValue.trim();
      saveLocal();
      return;
    }
    var input = event.target && event.target.closest('[data-series-change-history-search]');
    if (!input || !this.contains(input)) return;
    updateSeriesChangeHistorySearch(input.closest('.series-change-history'));
  });
  $('series-detail-year-start').addEventListener('change', renderSeriesDetails);
  $('series-detail-year-end').addEventListener('change', renderSeriesDetails);
  $('series-detail-value-min').addEventListener('input', renderSeriesDetails);
  $('series-detail-value-max').addEventListener('input', renderSeriesDetails);
  $('series-detail-source-filter').addEventListener('change', renderSeriesDetails);
  $('series-detail-publication-filter').addEventListener('change', renderSeriesDetails);
  $('series-detail-sort').addEventListener('change', renderSeriesDetails);
  $('series-comparison-control').addEventListener('change', function (event) {
    if (!event.target || event.target.id !== 'series-comparison-select') return;
    ui.seriesComparisonKey = event.target.value || null;
    ui.seriesChartYearStart = null;
    ui.seriesChartYearEnd = null;
    renderSeriesDetails();
  });
  $('series-details-root').addEventListener('change', function (event) {
    var historySort = event.target && event.target.closest('[data-series-change-history-sort]');
    if (historySort && this.contains(historySort)) {
      seriesChangeHistorySort = historySort.value === 'absolute-desc' || historySort.value === 'percentage-desc' ? historySort.value : 'chronological';
      renderSeriesDetails();
      return;
    }
    var modeSelect = event.target && event.target.closest('[data-series-change-mode]');
    if (modeSelect) {
      ui.seriesChangeMode = modeSelect.value === 'percentage' ? 'percentage' : 'absolute';
      renderSeriesDetails();
      return;
    }
    var changeBound = event.target && event.target.getAttribute('data-series-change-absolute-bound');
    if (changeBound === 'min' || changeBound === 'max') {
      if (changeBound === 'min') ui.seriesChangeAbsoluteMin = event.target.value;
      else ui.seriesChangeAbsoluteMax = event.target.value;
      renderSeriesDetails();
      return;
    }
    var rangeField = event.target && event.target.getAttribute('data-series-chart-year');
    if (!rangeField) return;
    if (rangeField === 'start') {
      ui.seriesChartYearStart = event.target.value;
      if (Number(ui.seriesChartYearStart) > Number(ui.seriesChartYearEnd)) ui.seriesChartYearEnd = ui.seriesChartYearStart;
    } else if (rangeField === 'end') {
      ui.seriesChartYearEnd = event.target.value;
      if (Number(ui.seriesChartYearEnd) < Number(ui.seriesChartYearStart)) ui.seriesChartYearStart = ui.seriesChartYearEnd;
    }
    renderSeriesDetails();
  });
  $('series-details-root').addEventListener('click', function (event) {
    var sectionToggle = event.target.closest('[data-series-section-toggle]');
    if (sectionToggle && this.contains(sectionToggle)) {
      var sectionKey = sectionToggle.getAttribute('data-series-section-toggle');
      if (sectionKey && Object.prototype.hasOwnProperty.call(ui.seriesSectionOpen, sectionKey)) {
        ui.seriesSectionOpen[sectionKey] = ui.seriesSectionOpen[sectionKey] === false;
        renderSeriesDetails();
      }
      return;
    }
    var rowLimitToggle = event.target.closest('#series-observation-row-toggle');
    if (rowLimitToggle && this.contains(rowLimitToggle)) {
      ui.seriesDetailsExpanded = !ui.seriesDetailsExpanded;
      renderSeriesDetails();
      return;
    }
    var clearHistorySearch = event.target.closest('[data-series-change-history-clear]');
    if (clearHistorySearch && this.contains(clearHistorySearch)) {
      var historySection = clearHistorySearch.closest('.series-change-history');
      var historySearchInput = historySection && historySection.querySelector('[data-series-change-history-search]');
      if (historySearchInput) { historySearchInput.value = ''; historySearchInput.focus(); }
      updateSeriesChangeHistorySearch(historySection);
      return;
    }
    var button = event.target.closest('#btn-save-series-chart, #btn-save-series-change-chart');
    if (!button || !this.contains(button) || button.disabled) return;
    exportSelectedSeriesChart(button);
  });
  $('series-detail-export').addEventListener('click', exportSelectedSeriesObservations);
  $('series-bookmark-toggle').addEventListener('click', function () {
    var key = ui.selectedSeriesKey;
    var series = key && state.catalog.series && state.catalog.series[key];
    if (!series) return;
    var before = stateSnapshot();
    series.bookmarked = series.bookmarked !== true;
    recordHistoryChange(before);
    saveLocal();
    renderCatalog();
    renderSeriesDetails();
  });
  $('series-print').addEventListener('click', function () {
    if (!buildSelectedSeriesPrintArea()) return;
    window.print();
  });
  $('series-pdf').addEventListener('click', function () {
    if (!buildSelectedSeriesPrintArea()) return;
    if (!api) { window.print(); return; }
    api.printPdf().then(function (r) {
      if (r && r.ok) alert('PDF ذخیره شد: ' + r.filePath);
      else if (r && r.error) alert('خطا: ' + r.error);
    });
  });
  $('series-change-history-export').addEventListener('click', exportSelectedSeriesChangeHistory);
  $('series-comparison-change-history-export').addEventListener('click', exportSelectedSeriesComparisonChangeHistories);
  $('series-aligned-change-export').addEventListener('click', exportAlignedSelectedSeriesChangeComparison);
  $('series-comparison-export').addEventListener('click', exportSelectedSeriesComparison);
  bindContractFields();
  bindEquipmentFallback();
  bindEquipmentBreakdownSection();
  bindDatabaseSettings();
  bindContractLogos();
  bindStatusFields();
  $('contract-select').addEventListener('change', function () {
    ui.activeContractId = this.value; ui.activeStatusId = null; ui.result = null;
    renderContractForm(); renderChapters(); renderStatusSelect(); renderStatusForm(); renderLines(); renderResults();
    refreshContractActionButtons();
  });
  $('btn-new-contract').addEventListener('click', function () {
    var before = stateSnapshot();
    var c = newContract(); state.contracts.push(c); ui.activeContractId = c.id; ui.activeStatusId = null; ui.result = null;
    renderContractSelect(); renderContractForm(); renderChapters(); renderStatusSelect(); renderStatusForm(); renderLines(); renderResults();
    recordHistoryChange(before);
    saveLocal();
  });
  $('btn-del-contract').addEventListener('click', function () {
    var c = currentContract(); if (!c) return;
    if (!confirm('قرارداد «' + (c.title || '') + '» حذف شود؟')) return;
    var before = stateSnapshot();
    state.contracts = state.contracts.filter(function (x) { return x.id !== c.id; });
    ui.activeContractId = state.contracts.length ? state.contracts[0].id : null; ui.activeStatusId = null; ui.result = null;
    renderAll();
    recordHistoryChange(before);
    saveLocal();
  });
  $('btn-add-chapter').addEventListener('click', addChapter);
  $('status-select').addEventListener('change', function () {
    ui.activeStatusId = this.value; ui.result = null;
    renderStatusForm(); renderLines(); renderResults();
  });
  $('results').addEventListener('click', function (event) {
    var button = event.target.closest('#btn-export-status-comparison');
    if (button && this.contains(button)) { exportStatusComparison(); return; }
    var clearFilters = event.target.closest('#btn-clear-adjustment-filters');
    if (!clearFilters || !this.contains(clearFilters)) return;
    ui.adjustmentListFilter = '';
    ui.adjustmentChapterFilter = '';
    renderResults();
  });
  $('results').addEventListener('change', function (event) {
    if (event.target.id === 'comparison-baseline-select') {
      ui.comparisonStatusId = event.target.value;
      renderResults();
      return;
    }
    if (event.target.id === 'comparison-sort-select') {
      ui.comparisonSortMode = event.target.value === 'change' ? 'change' : 'alphabetical';
      renderResults();
      return;
    }
    if (event.target.id === 'adjustment-list-filter') {
      ui.adjustmentListFilter = event.target.value;
      ui.adjustmentChapterFilter = '';
      renderResults();
      return;
    }
    if (event.target.id === 'adjustment-chapter-filter') {
      ui.adjustmentChapterFilter = event.target.value;
      renderResults();
    }
  });
  $('results').addEventListener('focusin', function (event) {
    var noteField = event.target.closest('.status-calculation-note');
    if (!noteField || !this.contains(noteField)) return;
    statusNoteHistoryBefore = stateSnapshot();
    statusNoteHistoryRecorded = false;
  });
  $('results').addEventListener('input', function (event) {
    var noteField = event.target.closest('.status-calculation-note');
    if (!noteField || !this.contains(noteField)) return;
    var contract = currentContract(), status = currentStatus();
    if (!contract || !status || noteField.getAttribute('data-contract-id') !== contract.id || noteField.getAttribute('data-status-id') !== status.id) return;
    status.note = noteField.value;
    if (!statusNoteHistoryRecorded && statusNoteHistoryBefore !== null) {
      recordHistoryChange(statusNoteHistoryBefore);
      statusNoteHistoryRecorded = true;
    }
    saveLocal();
  });
  $('results').addEventListener('focusout', function (event) {
    if (!event.target.closest('.status-calculation-note')) return;
    statusNoteHistoryBefore = null;
    statusNoteHistoryRecorded = false;
  });
  $('btn-new-status').addEventListener('click', function () {
    var c = currentContract(); if (!c) { alert('ابتدا قرارداد بسازید.'); return; }
    var before = stateSnapshot();
    var st = { id: uid('s'), no: String(c.statuses.length + 1), kind: 'موقت', from: '', to: '', fromAuto: true, lines: {} };
    c.chapters.forEach(function (ch) { st.lines[ch.id] = { current: '', prev: '' }; });
    c.statuses.push(st);
    syncSuggestedFrom(c);
    syncPrev(c);
    ui.activeStatusId = st.id; ui.result = null;
    renderStatusSelect(); renderStatusForm(); renderLines(); renderResults();
    recordHistoryChange(before);
    saveLocal();
  });
  $('btn-del-status').addEventListener('click', function () {
    var c = currentContract(), s = currentStatus(); if (!c || !s) return;
    if (c.statuses.length <= 1) { alert('حداقل یک صورت‌وضعیت لازم است.'); return; }
    if (!confirm('صورت‌وضعیت حذف شود؟')) return;
    var before = stateSnapshot();
    c.statuses = c.statuses.filter(function (x) { return x.id !== s.id; });
    ui.activeStatusId = null; ui.result = null;
    renderStatusSelect(); renderStatusForm(); renderLines(); renderResults();
    recordHistoryChange(before);
    saveLocal();
  });
  $('btn-compute').addEventListener('click', showCalculationPreflight);
  $('calculation-preflight').addEventListener('click', function (event) {
    var navButton = event.target.closest('button[data-preflight-tab]');
    if (navButton) {
      var tabName = navButton.getAttribute('data-preflight-tab');
      activateTab(tabName);
      var targetTab = $('tab-' + tabName);
      if (targetTab) targetTab.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (!event.target.closest('#btn-preflight-continue')) return;
    var c = currentContract(), s = currentStatus();
    if (!preflightState || !preflightState.canContinue || preflightState.snapshot !== stateSnapshot() || preflightState.contractId !== (c && c.id) || preflightState.statusId !== (s && s.id)) {
      showCalculationPreflight();
      return;
    }
    performCalculation();
  });
  $('btn-print').addEventListener('click', function () { buildPrintArea(); window.print(); });
  $('btn-pdf').addEventListener('click', function () {
    if (!ui.result) { alert('ابتدا محاسبه را انجام دهید.'); return; }
    buildPrintArea();
    if (!api) { window.print(); return; }
    api.printPdf().then(function (r) { if (r && r.ok) alert('PDF ذخیره شد: ' + r.filePath); });
  });
  $('btn-excel').addEventListener('click', exportExcel);
  $('btn-export-index-inventory').addEventListener('click', exportIndexInventory);
  $('btn-export-filtered-index-catalog').addEventListener('click', exportFilteredIndexCatalog);
  $('btn-export-filtered-index-observations').addEventListener('click', exportFilteredCatalogObservations);
  $('btn-export-latest-value-comparisons').addEventListener('click', exportLatestValueComparisons);
  $('btn-export-unavailable-sources').addEventListener('click', exportUnavailableSourceObservations);
  $('btn-export-source-observations').addEventListener('click', exportSourceFileObservations);
  $('btn-save').addEventListener('click', doSave);
  $('btn-open').addEventListener('click', doOpen);
  $('btn-save-contract').addEventListener('click', doSaveContract);
  $('btn-load-contract').addEventListener('click', doLoadContract);
  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);
  document.addEventListener('keydown', function (event) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    var key = event.key.toLowerCase();
    if (key === 's') { event.preventDefault(); doSave(); }
    else if (key === 'o') { event.preventDefault(); doOpen(); }
    else if (key === 'z' && event.shiftKey) { event.preventDefault(); redo(); }
    else if (key === 'z') { event.preventDefault(); undo(); }
    else if (key === 'y') { event.preventDefault(); redo(); }
  });
  window.addEventListener('beforeunload', function () {
    if (api && api.dbSaveState && storage.pending) { try { api.dbSaveState(state); } catch (e) { } }
  });
  if (api && api.onDbChanged) {
    api.onDbChanged(function (payload) {
      if (payload && payload.info) { storage.info = payload.info; storage.error = ''; updateDbInfoBox(); }
    });
  }

  initStorage();
})();
