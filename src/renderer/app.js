(function () {
  'use strict';
  var E = window.TadilEngine;
  var api = window.api || null;
  var LS_KEY = 'tadil-autosave-v1';

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function uid(p) { return p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3); }
  function rial(v) { return E.fmtRial(v); }

  var state = { version: 1, catalog: { sources: [], series: {}, lists: {} }, contracts: [] };
  var ui = { activeContractId: null, activeStatusId: null, result: null };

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
  document.querySelectorAll('.tab-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.remove('active'); });
      document.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); });
      btn.classList.add('active');
      var sec = $('tab-' + btn.getAttribute('data-tab'));
      if (sec) sec.classList.add('active');
    });
  });

  function setImportMsg(html) { $('import-msg').innerHTML = html; }

  // ---------- index import ----------
  function handleFile(input, kind) {
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = E.parseIndexCsv(String(reader.result), kind, f.name);
          if (parsed.errors && parsed.errors.length) {
            setImportMsg('<div class="msg error">خطا در فایل ' + esc(f.name) + ': ' + esc(parsed.errors.join(' ؛ ')) + '</div>');
            return;
          }
          E.addCatalog(state.catalog, parsed, kind, { name: f.name, date: new Date().toISOString() });
          setImportMsg('<div class="msg ok">فایل ' + esc(f.name) + ' خوانده شد: ' + parsed.observations.length + ' ردیف.</div>');
          renderStats(); renderCatalog(); renderChapterTables();
          saveLocal();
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
    var q = E.norm($('idx-search').value || '');
    var kind = $('idx-kind').value;
    var ser = state.catalog.series || {};
    var keys = Object.keys(ser);
    var rows = [], i;
    for (i = 0; i < keys.length; i++) {
      var s = ser[keys[i]];
      if (kind !== 'all' && s.kind !== kind) continue;
      if (q) {
        var hay = (s.list + ' ' + s.code + ' ' + s.title).toLowerCase();
        if (hay.indexOf(q.toLowerCase()) < 0) continue;
      }
      rows.push(s);
    }
    rows.sort(function (a, b) { return a.kind === b.kind ? (a.list + a.code).localeCompare(b.list + b.code, 'fa') : (a.kind < b.kind ? -1 : 1); });
    rows = rows.slice(0, 300);
    var html = '<table class="grid"><thead><tr><th>نوع</th><th>فهرست بها</th><th>کد فصل</th><th>عنوان فصل</th><th>بازه سال</th><th>تعداد مقدار</th><th>کیفیت</th></tr></thead><tbody>';
    for (i = 0; i < rows.length; i++) {
      var r = rows[i];
      var nObs = 0; for (var y in r.obs) nObs += Object.keys(r.obs[y]).length;
      var flagHtml = (r.flagText && r.flagText.length) ? r.flagText.map(function (t) { return '<span class="flag' + (t === 'صفر' ? ' err' : '') + '">' + esc(t) + '</span>'; }).join('') : '<span class="badge">سالم</span>';
      var kindLabel = r.kind === 'group' ? 'فصلی' : (r.kind === 'field' ? 'رشته‌ای' : 'کلی');
      html += '<tr><td>' + kindLabel + '</td><td class="txt">' + esc(r.list) + '</td><td>' + esc(r.code) + '</td><td class="txt">' + esc(r.title) + '</td><td>' + esc(seriesYears(r)) + '</td><td>' + nObs + '</td><td>' + flagHtml + '</td></tr>';
    }
    html += '</tbody></table>';
    $('catalog-wrap').innerHTML = html;
    $('catalog-count').textContent = 'نمایش تا ۳۰۰ سری از ' + keys.length + ' سری — برای دیدن بقیه از جست‌وجو استفاده کنید.';
  }

  // ---------- contract ----------
  function newContract() {
    var c = {
      id: uid('c'), title: '', employer: '', consultant: '', contractor: '',
      tenderType: 'monazese', tenderDate: '', startDate: '', durationMonths: 12, allowedDays: 0, handoverDate: '',
      baseYear: 1403, baseQuarter: 1, k: '0.95', delayMode: 'average', allowSuspect: false, prior: '0',
      chapters: [], statuses: []
    };
    c.statuses.push({ id: uid('s'), no: '1', kind: 'موقت', from: '', to: '', lines: {} });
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
  }

  var CONTRACT_FIELDS = [
    ['c-title', 'title', 'text'], ['c-employer', 'employer', 'text'], ['c-consultant', 'consultant', 'text'], ['c-contractor', 'contractor', 'text'],
    ['c-tenderType', 'tenderType', 'text'], ['c-tenderDate', 'tenderDate', 'text'], ['c-startDate', 'startDate', 'text'],
    ['c-durationMonths', 'durationMonths', 'num'], ['c-allowedDays', 'allowedDays', 'num'], ['c-handoverDate', 'handoverDate', 'text'],
    ['c-baseYear', 'baseYear', 'num'], ['c-baseQuarter', 'baseQuarter', 'num'], ['c-k', 'k', 'text'], ['c-delayMode', 'delayMode', 'text'],
    ['c-prior', 'prior', 'text'], ['c-allowSuspect', 'allowSuspect', 'bool']
  ];

  function renderContractForm() {
    var c = currentContract();
    CONTRACT_FIELDS.forEach(function (f) {
      var el = $(f[0]); if (!el) return;
      if (f[2] === 'bool') el.checked = !!(c && c[f[1]]);
      else el.value = c ? (c[f[1]] == null ? '' : c[f[1]]) : '';
    });
    updateKHint();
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
        if (f[2] === 'bool') c[f[1]] = el.checked;
        else if (f[2] === 'num') c[f[1]] = Number(E.enDigits(el.value)) || 0;
        else c[f[1]] = el.value;
        if (f[1] === 'tenderDate') {
          var bq = E.baseQuarterFromTenderDate(el.value);
          if (bq) { c.baseYear = bq.y; c.baseQuarter = bq.q; $('c-baseYear').value = bq.y; $('c-baseQuarter').value = String(bq.q); }
        }
        renderContractSelect();
        updateKHint();
        saveLocal();
      });
    });
  }

  function listNames() { return Object.keys(state.catalog.lists || {}).sort(function (a, b) { return a.localeCompare(b, 'fa'); }); }
  function codesOf(list) {
    var l = (state.catalog.lists || {})[list];
    return l ? Object.keys(l.codes).sort(function (a, b) { return a.localeCompare(b); }) : [];
  }

  function renderChapters() {
    var c = currentContract();
    var wrap = $('chapters-wrap');
    if (!c) { wrap.innerHTML = '<div class="hint">ابتدا قرارداد بسازید.</div>'; $('lines-wrap').innerHTML = ''; return; }
    var lists = listNames();
    if (!lists.length) { wrap.innerHTML = '<div class="hint">ابتدا فایل‌های شاخص را بارگذاری کنید.</div>'; return; }
    var html = '<table class="grid"><thead><tr><th>#</th><th>فهرست بها</th><th>کد فصل</th><th>عنوان</th><th>نوع ردیف</th><th>شاخص مصالح (برای مصالح پای‌کار)</th><th></th></tr></thead><tbody>';
    for (var i = 0; i < c.chapters.length; i++) {
      var ch = c.chapters[i];
      var lOpts = lists.map(function (l) { return '<option value="' + esc(l) + '"' + (l === ch.list ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('');
      var codes = codesOf(ch.list);
      if (ch.mode !== 'field' && ch.mode !== 'equip' && codes.indexOf(ch.code) < 0) ch.code = codes[0] || '';
      var cOpts = codes.map(function (cd) {
        var t = (state.catalog.lists[ch.list].codes[cd] || '').slice(0, 28);
        return '<option value="' + esc(cd) + '"' + (cd === ch.code ? ' selected' : '') + '>' + esc(cd + ' - ' + t) + '</option>';
      }).join('');
      var modes = [['normal', 'عادی (شاخص گروهی)'], ['star', 'ستاره‌دار'], ['material', 'مصالح پای‌کار'], ['equip', 'تجهیز و برچیدن کارگاه (شاخص کلی)'], ['field', 'رشته‌ای (تبصره ۲)']];
      var mOpts = modes.map(function (m) { return '<option value="' + m[0] + '"' + (m[0] === ch.mode ? ' selected' : '') + '>' + m[1] + '</option>'; }).join('');
      var tOpts = '<option value="">— انتخاب —</option>' + codes.map(function (cd) {
        var t = (state.catalog.lists[ch.list].codes[cd] || '').slice(0, 28);
        return '<option value="' + esc(cd) + '"' + (cd === ch.materialTarget ? ' selected' : '') + '>' + esc(cd + ' - ' + t) + '</option>';
      }).join('');
      html += '<tr data-idx="' + i + '">';
      html += '<td>' + (i + 1) + '</td>';
      html += '<td><select data-f="list">' + lOpts + '</select></td>';
      html += '<td><select data-f="code"' + ((ch.mode === 'field' || ch.mode === 'equip') ? ' disabled' : '') + '>' + cOpts + '</select></td>';
      html += '<td><input data-f="title" value="' + esc(ch.title || '') + '"></td>';
      html += '<td><select data-f="mode">' + mOpts + '</select></td>';
      html += '<td><select data-f="materialTarget"' + (ch.mode === 'material' ? '' : ' disabled') + '>' + tOpts + '</select></td>';
      html += '<td><button class="btn tiny danger" data-act="del">حذف</button></td>';
      html += '</tr>';
    }
    html += '</tbody></table>';
    wrap.innerHTML = html;
    wrap.querySelectorAll('select[data-f], input[data-f]').forEach(function (inp) {
      var evt = inp.tagName === 'SELECT' ? 'change' : 'input';
      inp.addEventListener(evt, function () {
        var tr = inp.closest('tr'); var idx = Number(tr.getAttribute('data-idx')); var f = inp.getAttribute('data-f');
        var cc = currentContract(); var chh = cc.chapters[idx]; if (!chh) return;
        chh[f] = inp.value;
        if (f === 'list') { chh.code = ''; chh.materialTarget = ''; } else if (f === 'code') { var l = state.catalog.lists[chh.list]; chh.title = (l && l.codes[chh.code]) || chh.title; }
        if (f === 'list' || f === 'mode') renderChapters();
        renderStatusForm(); renderLines();
        saveLocal();
      });
    });
    wrap.querySelectorAll('button[data-act="del"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.closest('tr').getAttribute('data-idx'));
        var cc = currentContract(); cc.chapters.splice(idx, 1);
        renderChapters(); renderLines(); saveLocal();
      });
    });
  }

  function addChapter() {
    var c = currentContract(); if (!c) { alert('ابتدا قرارداد بسازید.'); return; }
    var lists = listNames(); if (!lists.length) { alert('ابتدا فایل‌های شاخص را بارگذاری کنید.'); return; }
    var list = lists[0]; var codes = codesOf(list);
    var code = codes[0] || '';
    var title = (state.catalog.lists[list].codes[code] || '');
    c.chapters.push({ id: uid('ch'), list: list, code: code, title: title, mode: 'normal', materialTarget: '' });
    renderChapters(); renderLines(); saveLocal();
  }

  // ---------- statuses ----------
  function renderStatusSelect() {
    var c = currentContract();
    var sel = $('status-select');
    if (!c) { sel.innerHTML = ''; return; }
    if (!c.statuses.length) { c.statuses.push({ id: uid('s'), no: '1', kind: 'موقت', from: '', to: '', lines: {} }); }
    if (!ui.activeStatusId || !c.statuses.some(function (s) { return s.id === ui.activeStatusId; })) ui.activeStatusId = c.statuses[0].id;
    var html = '';
    for (var i = 0; i < c.statuses.length; i++) {
      var s = c.statuses[i];
      html += '<option value="' + s.id + '"' + (s.id === ui.activeStatusId ? ' selected' : '') + '>صورت‌وضعیت ' + esc(s.kind) + ' شماره ' + esc(s.no) + ' (' + esc(s.from || '?') + ' تا ' + esc(s.to || '?') + ')</option>';
    }
    sel.innerHTML = html;
  }

  function renderStatusForm() {
    var s = currentStatus();
    $('s-no').value = s ? s.no : '';
    $('s-kind').value = s ? s.kind : 'موقت';
    $('s-from').value = s ? s.from : '';
    $('s-to').value = s ? s.to : '';
  }

  function renderLines() {
    var c = currentContract(), s = currentStatus();
    var wrap = $('lines-wrap');
    if (!c || !s) { wrap.innerHTML = ''; return; }
    if (!c.chapters.length) { wrap.innerHTML = '<div class="hint">ابتدا فصول قرارداد را در صفحه قرارداد اضافه کنید.</div>'; return; }
    s.lines = s.lines || {};
    var html = '<table class="grid"><thead><tr><th>فصل</th><th>نوع</th><th>مبلغ صورت‌وضعیت فعلی (ریال)</th><th>مبلغ صورت‌وضعیت قبلی (ریال)</th></tr></thead><tbody>';
    for (var i = 0; i < c.chapters.length; i++) {
      var ch = c.chapters[i];
      var ln = s.lines[ch.id] || { current: '', prev: '' };
      var modeLabel = ch.mode === 'normal' ? 'عادی' : (ch.mode === 'star' ? 'ستاره‌دار' : (ch.mode === 'material' ? 'مصالح پای‌کار' : (ch.mode === 'equip' ? 'تجهیز و برچیدن' : 'رشته‌ای')));
      html += '<tr><td class="txt">' + esc((ch.code === '*' ? '' : ch.code + ' - ') + (ch.title || '')) + ' <span class="badge">' + esc(ch.list) + '</span></td>';
      html += '<td>' + modeLabel + '</td>';
      html += '<td><input data-ch="' + ch.id + '" data-f="current" value="' + esc(ln.current) + '" placeholder="0"></td>';
      html += '<td><input data-ch="' + ch.id + '" data-f="prev" value="' + esc(ln.prev) + '" placeholder="0"></td></tr>';
    }
    html += '</tbody></table>';
    wrap.innerHTML = html;
    wrap.querySelectorAll('input[data-ch]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var st = currentStatus(); if (!st) return;
        st.lines = st.lines || {};
        var id = inp.getAttribute('data-ch');
        if (!st.lines[id]) st.lines[id] = { current: '', prev: '' };
        st.lines[id][inp.getAttribute('data-f')] = inp.value;
        saveLocal();
      });
    });
  }

  function bindStatusFields() {
    [['s-no', 'no'], ['s-kind', 'kind'], ['s-from', 'from'], ['s-to', 'to']].forEach(function (f) {
      $(f[0]).addEventListener('change', function () {
        var s = currentStatus(); if (!s) return;
        s[f[1]] = $(f[0]).value;
        renderStatusSelect(); saveLocal();
      });
    });
  }

  // ---------- compute ----------
  function splitDaysByQuarter(from, to) {
    var a = E.dateToJdn(from), b = E.dateToJdn(to), out = [];
    var y = from.y, q = E.quarterOfMonth(from.m), guard = 0;
    while (guard++ < 400) {
      var qs = E.dateToJdn(E.quarterStart(y, q)), qe = E.dateToJdn(E.quarterEnd(y, q));
      if (qs > b) break;
      var x1 = Math.max(a, qs), x2 = Math.min(b, qe);
      if (x1 <= x2) out.push({ y: y, q: q, days: x2 - x1 + 1 });
      if (q === 4) { y++; q = 1; } else q++;
    }
    return out;
  }

  function compute() {
    var c = currentContract(), s = currentStatus();
    if (!c) { alert('ابتدا در صفحه قرارداد، قرارداد را بسازید.'); return; }
    if (!s) { alert('صورت‌وضعیت موجود نیست.'); return; }
    if (!c.chapters.length) { alert('هیچ فصلی به قرارداد اضافه نشده است.'); return; }
    var res;
    try { res = E.computeSheet(state.catalog, c, s); }
    catch (err) { alert('خطای محاسبه: ' + err.message); return; }
    ui.result = { contractId: c.id, statusId: s.id, res: res };
    renderResults();
  }

  function msgHtml(messages) {
    if (!messages || !messages.length) return '<div class="msg ok">محاسبه بدون هشدار انجام شد.</div>';
    return messages.map(function (m) { return '<div class="msg ' + (m.level === 'error' ? 'error' : 'warn') + '">' + esc(m.text) + '</div>'; }).join('');
  }

  function renderResults() {
    var box = $('results');
    var r = ui.result; var c = currentContract(); var s = currentStatus();
    if (!r || !c || !s || r.contractId !== c.id || r.statusId !== s.id) { box.innerHTML = '<div class="hint">هنوز محاسبه‌ای انجام نشده است.</div>'; return; }
    var res = r.res;
    var html = '<div class="card"><h2>پیام‌ها</h2>' + msgHtml(res.messages) + '</div>';
    if (res.rows && res.rows.length) {
      html += table1Html(c, s, res);
      html += table2Html(c, s, res);
    }
    box.innerHTML = html;
  }

  function table1Html(c, s, res) {
    var from = E.parseDate(s.from), to = E.parseDate(s.to);
    var qs = (from && to) ? splitDaysByQuarter(from, to) : [];
    var totalDays = res.totalDays || 0;
    var h = '<div class="card print-page"><h2>جدول ۱: خلاصه اطلاعات تعدیل صورت‌وضعیت شماره ' + esc(s.no) + '</h2>';
    h += '<table class="grid"><tbody>';
    h += '<tr><th colspan="2">۱. مشخصات پیمان</th></tr>';
    h += '<tr><td class="txt">۱-۱ موضوع پیمان</td><td>' + esc(c.title) + '</td></tr>';
    h += '<tr><td class="txt">۲-۱ نام کارفرما</td><td>' + esc(c.employer) + '</td></tr>';
    h += '<tr><td class="txt">۳-۱ نام مشاور یا دستگاه نظارت</td><td>' + esc(c.consultant) + '</td></tr>';
    h += '<tr><td class="txt">۴-۱ نام سازنده یا پیمانکار</td><td>' + esc(c.contractor) + '</td></tr>';
    h += '<tr><td class="txt">۵-۱ مدت مندرج در پیمان</td><td>' + esc(c.durationMonths || 0) + ' ماه</td></tr>';
    h += '<tr><td class="txt">۶-۱ مدت پیمان (مدت مندرج و تمدیدهای مجاز)</td><td>' + esc(c.durationMonths || 0) + ' ماه' + (Number(c.allowedDays) ? ' + ' + esc(c.allowedDays) + ' روز' : '') + '</td></tr>';
    h += '<tr><td class="txt">۷-۱ دوره مبنای پیمان</td><td>سه‌ماهه ' + esc(c.baseQuarter) + ' سال ' + esc(c.baseYear) + '</td></tr>';
    h += '<tr><td class="txt">۸-۱ تاریخ شروع به کار</td><td>' + esc(c.startDate) + '</td></tr>';
    h += '<tr><th colspan="2">۲. مشخصات صورت‌وضعیت‌ها و دوره‌ها</th></tr>';
    h += '<tr><td class="txt">۱-۲ تاریخ صورت‌وضعیت فعلی (' + esc(s.kind) + ' شماره ' + esc(s.no) + ')</td><td>' + esc(s.to) + '</td></tr>';
    h += '<tr><td class="txt">۲-۲ تاریخ صورت‌وضعیت قبلی</td><td>' + (c.statuses.length > 1 ? 'صورت‌وضعیت پیشین' : '—') + '</td></tr>';
    h += '<tr><td class="txt">۳-۲ مدت کارکرد (روز)</td><td>' + totalDays + '</td></tr>';
    var n = Math.max(4, qs.length);
    for (var i = 0; i < n; i++) {
      var q = qs[i];
      h += '<tr><td class="txt">' + (i + 1) + '-۴-۲ مدت کارکرد در دوره سه‌ماهه ' + (q ? q.q : '...') + ' سال ' + (q ? q.y : '...') + '</td><td>' + (q ? q.days + ' روز' : '—') + '</td></tr>';
    }
    for (var j = 0; j < n; j++) {
      var q2 = qs[j];
      var ratio = (q2 && totalDays) ? (q2.days / totalDays).toFixed(4) : '—';
      h += '<tr><td class="txt">' + (j + 1) + '-۵-۲ نسبت مدت کارکرد در دوره سه‌ماهه ' + (q2 ? q2.q : '...') + ' سال ' + (q2 ? q2.y : '...') + ' به مدت کارکرد</td><td>' + ratio + '</td></tr>';
    }
    h += '<tr><th colspan="2">۳. خلاصه محاسبه تعدیل</th></tr>';
    h += '<tr><th class="txt">فهرست بهای منضم به پیمان</th><th>مبلغ تعدیل به ریال</th></tr>';
    for (var k = 0; k < res.summary.length; k++) {
      h += '<tr><td class="txt">' + esc(res.summary[k].list) + '</td><td>' + rial(res.summary[k].amount) + '</td></tr>';
    }
    h += '<tr class="total"><td class="txt">جمع</td><td>' + rial(res.total) + '</td></tr>';
    h += '<tr><th colspan="2">۴. وضعیت تعدیل قرارداد تا این صورت‌وضعیت</th></tr>';
    var prior = E.parseMoney(c.prior || '0');
    var tot = E.parseMoney(res.total || '0');
    h += '<tr><td class="txt">جمع مبالغ تعدیل لغایت صورت‌وضعیت قبلی</td><td>' + rial(prior.toString()) + '</td></tr>';
    h += '<tr><td class="txt">تعدیل مابه‌التفاوت صورت‌وضعیت موقت و صورت‌وضعیت قبل از آن (نقل از جمع جدول ۲)</td><td>' + rial(res.total) + '</td></tr>';
    h += '<tr class="total"><td class="txt">جمع مبالغ تعدیل تا این صورت‌وضعیت</td><td>' + rial((prior + tot).toString()) + '</td></tr>';
    h += '</tbody></table>';
    h += '<div class="sig-row">پیمانکار: .................. &nbsp; ناظر: .................. &nbsp; مشاور: .................. &nbsp; کارفرما: ..................</div>';
    h += '</div>';
    return h;
  }

  function rowLongLabel(r) {
    var mode = r.mode === 'normal' ? '' : (r.mode === 'star' ? ' [ستاره‌دار]' : (r.mode === 'material' ? ' [مصالح پای‌کار]' : (r.mode === 'equip' ? ' [تجهیز و برچیدن]' : ' [رشته‌ای]')));
    return (r.code === '*' ? r.title : (r.code + ' - ' + r.title)) + mode;
  }

  function table2Html(c, s, res) {
    var h = '<div class="card print-page"><h2>جدول ۲: کاربرگ محاسبه تعدیل فصول — صورت‌وضعیت ' + esc(s.kind) + ' شماره ' + esc(s.no) + ' (از ' + esc(s.from) + ' تا ' + esc(s.to) + ')</h2>';
    h += '<div class="hint">دوره مبنای پیمان: سه‌ماهه ' + esc(c.baseQuarter) + ' سال ' + esc(c.baseYear) + ' — k = ' + esc(c.k) + ' — روش تأخیر: ' + (c.delayMode === 'onaccount' ? 'علی‌الحساب (بند ۳-۴)' : 'متوسط مدت پیمان (بند ۲-۴)') + '</div>';
    h += '<table class="grid"><thead><tr>';
    var heads = ['فصل', 'مبلغ صورت‌وضعیت فعلی', 'مبلغ صورت‌وضعیت قبلی', 'مابه‌التفاوت دو صورت‌وضعیت', 'دوره کارکرد (سه‌ماهه / سال)', 'نسبت مدت کارکرد در دوره به مدت کارکرد', 'مبلغ کارکرد در دوره', 'شاخص مبنا', 'شاخص دوره کارکرد', 'ضریب تعدیل', 'مبلغ تعدیل'];
    for (var i = 0; i < heads.length; i++) h += '<th>' + heads[i] + '</th>';
    h += '</tr></thead><tbody>';
    for (var j = 0; j < res.rows.length; j++) {
      var r = res.rows[j];
      var cls = r.pkind === 'month' ? 'sub' : '';
      var pl = E.periodLabel(r);
      if (r.phase && r.phase !== 'normal' && r.phase !== 'initial') pl += ' — ' + E.phaseLabel(r.phase);
      h += '<tr class="' + cls + '">';
      h += '<td class="txt">' + esc(rowLongLabel(r)) + '</td>';
      h += '<td>' + rial(r.cur) + '</td><td>' + rial(r.prev) + '</td><td>' + rial(r.diff) + '</td>';
      h += '<td>' + esc(pl) + '</td><td>' + Number(r.ratio).toFixed(4) + '</td><td>' + rial(r.work) + '</td>';
      h += '<td>' + esc(r.baseLabel) + '</td><td>' + esc(r.indexLabel) + '</td><td>' + esc(r.coeff) + '</td><td>' + rial(r.adj) + '</td>';
      h += '</tr>';
    }
    h += '<tr class="total"><td>جمع</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>' + rial(res.total) + '</td></tr>';
    h += '</tbody></table>';
    h += '<div class="sig-row">پیمانکار: .................. &nbsp; ناظر: .................. &nbsp; مشاور: .................. &nbsp; کارفرما: ..................</div>';
    h += '</div>';
    return h;
  }

  // ---------- exports ----------
  function buildExcelSheets() {
    var r = ui.result; if (!r) return null;
    var c = currentContract(), s = currentStatus(), res = r.res;
    var sheets = [];
    // جدول 2 with live formulas
    var rows2 = [];
    rows2.push(['صورت‌وضعیت ' + s.kind + ' شماره ' + s.no + ' از ' + s.from + ' تا ' + s.to + ' — ' + (c.title || ''), '', '', '', '', '', '', '', '', '', '', '']);
    rows2.push(['k', Number(c.k), 'دوره مبنا', 'سه‌ماهه ' + c.baseQuarter + ' سال ' + c.baseYear, '', '', '', '', '', '', '', 'دوره مبنای پیمان']);
    rows2.push(['فصل', 'مبلغ صورت‌وضعیت فعلی', 'مبلغ صورت‌وضعیت قبلی', 'مابه‌التفاوت دو صورت‌وضعیت', 'دوره کارکرد', 'نسبت مدت کارکرد در دوره', 'مبلغ کارکرد در دوره', 'شاخص مبنا', 'شاخص دوره کارکرد', 'ضریب تعدیل', 'مبلغ تعدیل', 'توضیح']);
    for (var i = 0; i < res.rows.length; i++) {
      var row = res.rows[i];
      var rn = 4 + i;
      var raw = '$B$2*(I' + rn + '/H' + rn + '-1)';
      var jf = '=IFERROR(SIGN(' + raw + ')*(INT(INT(ABS(' + raw + ')*10000)/10)+IF(MOD(INT(ABS(' + raw + ')*10000),10)>=5,1,0))/1000,0)';
      var pl = E.periodLabel(row);
      if (row.phase && row.phase !== 'normal' && row.phase !== 'initial') pl += ' — ' + E.phaseLabel(row.phase);
      rows2.push([rowLongLabel(row), Number(row.cur), Number(row.prev), { f: '=B' + rn + '-C' + rn, v: Number(row.diff) }, pl, Number(row.ratio.toFixed(6)), Number(row.work), Number(row.baseValue), Number(row.indexValue.toFixed(4)), { f: jf, v: Number(row.coeff) }, { f: '=ROUND(G' + rn + '*J' + rn + ',0)', v: Number(row.adj) }, E.phaseLabel(row.phase)]);
    }
    var last = 3 + res.rows.length;
    rows2.push(['جمع', '', '', '', '', '', '', '', '', '', { f: '=SUM(K4:K' + last + ')', v: Number(res.total) }, '']);
    sheets.push({
      name: 'جدول 2', rows: rows2, cols: [30, 18, 18, 18, 26, 14, 18, 12, 14, 12, 16, 14],
      bold: [1, 3, last + 1], hdr: [3], numFmt: { 2: '#,##0', 3: '#,##0', 4: '#,##0', 7: '#,##0', 8: '0.0', 9: '0.0000', 10: '0.000', 11: '#,##0' }
    });
    // جدول 1
    var from = E.parseDate(s.from), to = E.parseDate(s.to);
    var qs = (from && to) ? splitDaysByQuarter(from, to) : [];
    var rows1 = [];
    rows1.push(['جدول ۱: خلاصه اطلاعات تعدیل صورت‌وضعیت شماره ' + s.no, '']);
    rows1.push(['۱. مشخصات پیمان', '']);
    rows1.push(['۱-۱ موضوع پیمان', c.title]); rows1.push(['۲-۱ نام کارفرما', c.employer]);
    rows1.push(['۳-۱ نام مشاور یا دستگاه نظارت', c.consultant]); rows1.push(['۴-۱ نام سازنده یا پیمانکار', c.contractor]);
    rows1.push(['۵-۱ مدت مندرج در پیمان', (c.durationMonths || 0) + ' ماه']);
    rows1.push(['۶-۱ مدت پیمان (مدت مندرج و تمدیدهای مجاز)', (c.durationMonths || 0) + ' ماه' + (Number(c.allowedDays) ? ' + ' + c.allowedDays + ' روز' : '')]);
    rows1.push(['۷-۱ دوره مبنای پیمان', 'سه‌ماهه ' + c.baseQuarter + ' سال ' + c.baseYear]); rows1.push(['۸-۱ تاریخ شروع به کار', c.startDate]);
    rows1.push(['۲. مشخصات صورت‌وضعیت‌ها و دوره‌ها', '']);
    rows1.push(['۱-۲ تاریخ صورت‌وضعیت فعلی (' + s.kind + ' شماره ' + s.no + ')', s.to]);
    rows1.push(['۲-۲ تاریخ صورت‌وضعیت قبلی', '']);
    rows1.push(['۳-۲ مدت کارکرد (روز)', res.totalDays]);
    for (var q = 0; q < qs.length; q++) rows1.push(['۴-۲-' + (q + 1) + ' مدت کارکرد در دوره سه‌ماهه ' + qs[q].q + ' سال ' + qs[q].y, qs[q].days]);
    for (var q2 = 0; q2 < qs.length; q2++) rows1.push(['۵-۲-' + (q2 + 1) + ' نسبت کارکرد در دوره سه‌ماهه ' + qs[q2].q + ' سال ' + qs[q2].y, Number((qs[q2].days / (res.totalDays || 1)).toFixed(4))]);
    rows1.push(['۳. خلاصه محاسبه تعدیل', '']);
    rows1.push(['فهرست بهای منضم به پیمان', 'مبلغ تعدیل به ریال']);
    for (var k = 0; k < res.summary.length; k++) rows1.push([res.summary[k].list, Number(res.summary[k].amount)]);
    rows1.push(['جمع', Number(res.total)]);
    rows1.push(['۴. وضعیت تعدیل قرارداد تا این صورت‌وضعیت', '']);
    var prior = Number(E.parseMoney(c.prior || '0'));
    rows1.push(['جمع مبالغ تعدیل لغایت صورت‌وضعیت قبلی', prior]);
    rows1.push(['تعدیل مابه‌التفاوت صورت‌وضعیت موقت و صورت‌وضعیت قبل از آن', Number(res.total)]);
    rows1.push(['جمع مبالغ تعدیل تا این صورت‌وضعیت', prior + Number(res.total)]);
    sheets.push({ name: 'جدول 1', rows: rows1, cols: [56, 34], bold: [1, 2, 11, rows1.length - 3, rows1.length - 1], hdr: [2, 11] });
    // خلاصه
    var rows3 = [['فهرست بهای منضم به پیمان', 'مبلغ تعدیل به ریال']];
    for (var m = 0; m < res.summary.length; m++) rows3.push([res.summary[m].list, Number(res.summary[m].amount)]);
    rows3.push(['جمع', Number(res.total)]);
    sheets.push({ name: 'خلاصه تعدیل', rows: rows3, cols: [46, 24], bold: [1, rows3.length], hdr: [1], numFmt: { 2: '#,##0' } });
    // گزارش روزبه‌روز
    var rows4 = [['فصل', 'سال', 'دوره', 'نوع دوره', 'فاز', 'از', 'به', 'روز', 'نسبت', 'شاخص مبنا', 'شاخص دوره', 'k', 'ضریب خام', 'ضریب', 'مبلغ کارکرد در دوره', 'مبلغ تعدیل', 'شناسه سری']];
    for (var n = 0; n < res.rows.length; n++) {
      var x = res.rows[n];
      rows4.push([rowLongLabel(x), x.year, x.pkey, x.pkind === 'month' ? 'ماه مستقل' : 'سه‌ماهه رسمی', E.phaseLabel(x.phase), E.fmtDate(E.jdnToDate(x.fromJ)), E.fmtDate(E.jdnToDate(x.toJ)), x.days, Number(x.ratio.toFixed(6)), Number(x.baseValue), Number(x.indexValue.toFixed(4)), Number(x.k), Number(x.coeffRaw), Number(x.coeff), Number(x.work), Number(x.adj), x.seriesKey]);
    }
    sheets.push({ name: 'گزارش روزبه‌روز', rows: rows4, cols: [30, 8, 12, 14, 14, 12, 12, 8, 8, 10, 12, 8, 12, 10, 18, 16, 36], bold: [1], hdr: [1], freeze: 1, numFmt: { 15: '#,##0', 16: '#,##0' } });
    // شاخص‌های استفاده‌شده
    var used = {};
    for (var u = 0; u < res.rows.length; u++) {
      var rr = res.rows[u];
      var key = rr.seriesKey + '|' + rr.year + '|' + rr.pkey + '|' + rr.indexLabel;
      used[key] = [rr.list, rr.seriesKey, rr.year, rr.pkey, rr.pkind === 'month' ? 'ماه مستقل' : 'سه‌ماهه رسمی', rr.indexLabel, E.fmtDate(E.jdnToDate(rr.fromJ)), E.fmtDate(E.jdnToDate(rr.toJ))];
    }
    var rows5 = [['فهرست', 'شناسه سری', 'سال', 'دوره', 'نوع دوره', 'شاخص استفاده‌شده', 'از', 'به']];
    Object.keys(used).forEach(function (k) { rows5.push(used[k]); });
    sheets.push({ name: 'شاخص های استفاده شده', rows: rows5, cols: [26, 44, 8, 12, 14, 24, 12, 12], bold: [1], hdr: [1], freeze: 1 });
    return { fileName: 'tadil-' + (s.no || 'status') + '.xlsx', sheets: sheets };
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
  function saveLocal() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { }
  }
  function loadLocal() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return false;
      var o = JSON.parse(raw);
      if (o && o.catalog) { state = o; return true; }
    } catch (e) { }
    return false;
  }

  function doSave() {
    var c = currentContract();
    var payload = { json: JSON.stringify(state, null, 1), suggestedName: (c && c.title ? c.title : 'tadil') + '.tadilproj' };
    if (api) {
      api.saveProject(payload).then(function (r) { if (r && r.ok) alert('ذخیره شد: ' + r.filePath); });
    } else {
      var blob = new Blob([payload.json], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = payload.suggestedName; a.click();
    }
  }

  function doOpen() {
    if (!api) return;
    api.openProject().then(function (r) {
      if (!r || !r.ok) return;
      try {
        var o = JSON.parse(r.json);
        if (!o.catalog) throw new Error('فایل پروژه معتبر نیست.');
        state = o;
        state.contracts = state.contracts || [];
        if (state.contracts.length) ui.activeContractId = state.contracts[0].id; else ui.activeContractId = null;
        ui.activeStatusId = null; ui.result = null;
        renderAll();
      } catch (e) { alert('خطا در بازکردن پروژه: ' + e.message); }
    });
  }

  function renderAll() {
    renderStats(); renderCatalog(); renderContractSelect();
    if (!state.contracts.length) { state.contracts.push(newContract()); ui.activeContractId = state.contracts[0].id; }
    if (!ui.activeContractId) ui.activeContractId = state.contracts[0].id;
    renderContractForm(); renderChapters(); renderStatusSelect(); renderStatusForm(); renderLines(); renderResults();
  }

  // ---------- init ----------
  handleFile($('file-fasli'), 'group');
  handleFile($('file-reshte'), 'field');
  handleFile($('file-kolli'), 'total');
  $('idx-search').addEventListener('input', renderCatalog);
  $('idx-kind').addEventListener('change', renderCatalog);
  bindContractFields();
  bindStatusFields();
  $('contract-select').addEventListener('change', function () {
    ui.activeContractId = this.value; ui.activeStatusId = null; ui.result = null;
    renderContractForm(); renderChapters(); renderStatusSelect(); renderStatusForm(); renderLines(); renderResults();
  });
  $('btn-new-contract').addEventListener('click', function () {
    var c = newContract(); state.contracts.push(c); ui.activeContractId = c.id; ui.activeStatusId = null; ui.result = null;
    renderContractSelect(); renderContractForm(); renderChapters(); renderStatusSelect(); renderStatusForm(); renderLines(); renderResults(); saveLocal();
  });
  $('btn-del-contract').addEventListener('click', function () {
    var c = currentContract(); if (!c) return;
    if (!confirm('قرارداد «' + (c.title || '') + '» حذف شود؟')) return;
    state.contracts = state.contracts.filter(function (x) { return x.id !== c.id; });
    ui.activeContractId = state.contracts.length ? state.contracts[0].id : null; ui.activeStatusId = null; ui.result = null;
    renderAll(); saveLocal();
  });
  $('btn-add-chapter').addEventListener('click', addChapter);
  $('status-select').addEventListener('change', function () {
    ui.activeStatusId = this.value; ui.result = null;
    renderStatusForm(); renderLines(); renderResults();
  });
  $('btn-new-status').addEventListener('click', function () {
    var c = currentContract(); if (!c) { alert('ابتدا قرارداد بسازید.'); return; }
    var prev = currentStatus();
    var st = { id: uid('s'), no: String(c.statuses.length + 1), kind: 'موقت', from: prev ? prev.to : '', to: '', lines: prev ? JSON.parse(JSON.stringify(prev.lines || {})) : {} };
    Object.keys(st.lines).forEach(function (k) { st.lines[k].prev = st.lines[k].current || ''; st.lines[k].current = ''; });
    c.statuses.push(st); ui.activeStatusId = st.id; ui.result = null;
    renderStatusSelect(); renderStatusForm(); renderLines(); renderResults(); saveLocal();
  });
  $('btn-del-status').addEventListener('click', function () {
    var c = currentContract(), s = currentStatus(); if (!c || !s) return;
    if (c.statuses.length <= 1) { alert('حداقل یک صورت‌وضعیت لازم است.'); return; }
    if (!confirm('صورت‌وضعیت حذف شود؟')) return;
    c.statuses = c.statuses.filter(function (x) { return x.id !== s.id; });
    ui.activeStatusId = null; ui.result = null;
    renderStatusSelect(); renderStatusForm(); renderLines(); renderResults(); saveLocal();
  });
  $('btn-compute').addEventListener('click', compute);
  $('btn-print').addEventListener('click', function () { window.print(); });
  $('btn-pdf').addEventListener('click', function () {
    if (!ui.result) { alert('ابتدا محاسبه را انجام دهید.'); return; }
    if (!api) { window.print(); return; }
    api.printPdf().then(function (r) { if (r && r.ok) alert('PDF ذخیره شد: ' + r.filePath); });
  });
  $('btn-excel').addEventListener('click', exportExcel);
  $('btn-save').addEventListener('click', doSave);
  $('btn-open').addEventListener('click', doOpen);

  var restored = loadLocal();
  renderAll();
  if (restored) setImportMsg('<div class="msg info">آخرین وضعیت به‌صورت خودکار از حافظه محلی بازیابی شد. برای نگهداری دائمی، «ذخیره پروژه» را بزنید.</div>');
})();
