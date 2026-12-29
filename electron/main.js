const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { openDatabase } = require('./database');

let win = null;
let database = null;
let databasePath = null;

function databaseConfigFile() {
  return path.join(app.getPath('userData'), 'database-path.json');
}

function normalizeDatabasePath() {
  try {
    const configured = JSON.parse(fs.readFileSync(databaseConfigFile(), 'utf8'));
    if (configured && typeof configured.path === 'string' && configured.path.trim()) return configured.path;
  } catch (e) { }
  return path.join(app.getPath('userData'), 'tadil.sqlite');
}

function persistDatabasePath(filePath) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(databaseConfigFile(), JSON.stringify({ path: filePath }, null, 2), 'utf8');
  } catch (e) { }
}

function attachDatabaseListeners(db) {
  if (!db || db.tadilChangeAttached) return;
  db.tadilChangeAttached = true;
  db.onChange(function (meta) {
    if (win && !win.isDestroyed()) win.webContents.send('db:changed', Object.assign({}, meta, { info: databaseInfoPayload(false) }));
  });
}

function getDatabase() {
  if (database) return database;
  databasePath = normalizeDatabasePath();
  database = openDatabase(databasePath);
  attachDatabaseListeners(database);
  return database;
}

function databaseInfoPayload(checkIntegrity) {
  try { return getDatabase().info({ checkIntegrity: !!checkIntegrity }); } catch (e) { return { ok: false, error: e.message, path: databasePath || normalizeDatabasePath() }; }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    title: 'تعدیل آحادبهای پیمان',
    icon: path.join(__dirname, '..', 'src', 'renderer', 'icon.png'),
    backgroundColor: '#e9eff8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('ir.tadil.baha');
  getDatabase();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => {
  if (database) { try { database.close(); } catch (e) { } database = null; }
});

function rotateBackups(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    for (let i = 4; i >= 1; i--) {
      const src = i === 1 ? filePath : filePath + '.bak' + (i - 1);
      const dst = filePath + '.bak' + i;
      if (fs.existsSync(src)) { try { fs.copyFileSync(src, dst); } catch (e) { } }
    }
  } catch (e) { }
}

ipcMain.handle('db:info', async () => databaseInfoPayload(true));
ipcMain.handle('db:path', async () => { var info = databaseInfoPayload(); return info.path || normalizeDatabasePath(); });
ipcMain.handle('db:load', async () => {
  try { return { ok: true, state: getDatabase().getState(), info: databaseInfoPayload() }; }
  catch (e) { return { ok: false, error: e.message, info: databaseInfoPayload() }; }
});
ipcMain.handle('db:save', async (ev, state) => {
  try { return getDatabase().saveState(state); }
  catch (e) { return { ok: false, error: e.message, info: databaseInfoPayload() }; }
});
ipcMain.handle('db:save-contract', async (ev, contract) => {
  try { return { ok: true, contract: getDatabase().saveContract(contract), info: databaseInfoPayload() }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('db:delete-contract', async (ev, id) => {
  try { return getDatabase().deleteContract(id); }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('db:list-contracts', async (ev, options) => {
  try { return { ok: true, contracts: getDatabase().listContracts(options) }; }
  catch (e) { return { ok: false, error: e.message, contracts: [] }; }
});
ipcMain.handle('db:list-indicators', async (ev, options) => {
  try { return { ok: true, indicators: getDatabase().listIndicators(options) }; }
  catch (e) { return { ok: false, error: e.message, indicators: [] }; }
});
ipcMain.handle('db:get-indicator', async (ev, key) => {
  try { return { ok: true, indicator: getDatabase().getIndicatorSeries(key) }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('db:observations', async (ev, payload) => {
  try { return { ok: true, observations: getDatabase().listObservations(payload.key, payload.options), sources: getDatabase().listObservationSources(payload.key) }; }
  catch (e) { return { ok: false, error: e.message, observations: [], sources: [] }; }
});
ipcMain.handle('db:audit-logs', async (ev, options) => {
  try { return { ok: true, logs: getDatabase().getAuditLogs(options) }; }
  catch (e) { return { ok: false, error: e.message, logs: [] }; }
});
ipcMain.handle('db:change-path', async (ev, currentState) => {
  var r = await dialog.showSaveDialog(win, { title: 'انتخاب فایل پایگاه داده محلی', defaultPath: databasePath || normalizeDatabasePath(), filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  var targetPath = path.resolve(r.filePath);
  try {
    var oldDatabase = getDatabase();
    if (path.resolve(oldDatabase.dbPath) === targetPath) {
      return { ok: true, path: targetPath, state: oldDatabase.getState(), info: databaseInfoPayload() };
    }
    var destinationExists = fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0;
    if (!destinationExists) {
      await oldDatabase.backup(targetPath);
    }
    if (path.resolve(oldDatabase.dbPath) !== targetPath) oldDatabase.close();
    databasePath = targetPath;
    database = openDatabase(databasePath);
    attachDatabaseListeners(database);
    persistDatabasePath(databasePath);
    if (!destinationExists && currentState) database.saveState(currentState);
    return { ok: true, path: databasePath, state: database.getState(), info: databaseInfoPayload(true) };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('db:backup', async () => {
  var r = await dialog.showSaveDialog(win, { title: 'پشتیبان‌گیری پایگاه داده', defaultPath: (databasePath || normalizeDatabasePath()).replace(/\.sqlite$/i, '') + '-backup-' + new Date().toISOString().slice(0, 10) + '.sqlite', filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  try { return Object.assign({ ok: true }, await getDatabase().backup(r.filePath)); }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('db:restore', async () => {
  var r = await dialog.showOpenDialog(win, { title: 'بازیابی پایگاه داده', properties: ['openFile'], filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }] });
  if (r.canceled || !r.filePaths.length) return { ok: false };
  try {
    var restored = getDatabase().restore(r.filePaths[0]);
    restored.info = databaseInfoPayload(true);
    return restored;
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('db:reveal', async () => {
  try { shell.showItemInFolder(databasePath || normalizeDatabasePath()); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('project:save', async (ev, payload) => {
  const opts = { title: 'ذخیره پروژه', defaultPath: payload.suggestedName || 'project.tadilproj', filters: [{ name: 'Tadil Project', extensions: ['tadilproj', 'json'] }] };
  let filePath = payload.filePath;
  if (!filePath) {
    const r = await dialog.showSaveDialog(win, opts);
    if (r.canceled || !r.filePath) return { ok: false };
    filePath = r.filePath;
  }
  rotateBackups(filePath);
  fs.writeFileSync(filePath, payload.json, 'utf8');
  return { ok: true, filePath: filePath };
});

function fileInfo(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return { name: path.basename(filePath), modifiedAt: stat.mtime.toISOString(), size: stat.size };
  } catch (e) { return { name: path.basename(filePath), modifiedAt: '', size: 0 }; }
}

ipcMain.handle('project:open', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'باز کردن پروژه', properties: ['openFile'], filters: [{ name: 'Tadil Project', extensions: ['tadilproj', 'json'] }] });
  if (r.canceled || !r.filePaths.length) return { ok: false };
  const filePath = r.filePaths[0];
  return { ok: true, filePath: filePath, info: fileInfo(filePath), json: fs.readFileSync(filePath, 'utf8') };
});

ipcMain.handle('contract:save', async (ev, payload) => {
  const opts = { title: 'ذخیره قرارداد جاری', defaultPath: payload.suggestedName || 'contract.tadilcontract.json', filters: [{ name: 'Tadil Contract', extensions: ['tadilcontract', 'json'] }] };
  let filePath = payload.filePath;
  if (!filePath) {
    const r = await dialog.showSaveDialog(win, opts);
    if (r.canceled || !r.filePath) return { ok: false };
    filePath = r.filePath;
  }
  rotateBackups(filePath);
  fs.writeFileSync(filePath, payload.json, 'utf8');
  return { ok: true, filePath: filePath };
});

ipcMain.handle('contract:open', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'فراخوانی قرارداد', properties: ['openFile'], filters: [{ name: 'Tadil Contract', extensions: ['tadilcontract', 'json', 'tadilproj'] }] });
  if (r.canceled || !r.filePaths.length) return { ok: false };
  const filePath = r.filePaths[0];
  return { ok: true, filePath: filePath, info: fileInfo(filePath), json: fs.readFileSync(filePath, 'utf8') };
});

ipcMain.handle('export:excel', async (ev, payload) => {
  const r = await dialog.showSaveDialog(win, { title: 'ذخیره Excel', defaultPath: payload.fileName || 'tadil.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  let ExcelJS;
  try { ExcelJS = require('exceljs'); } catch (e) { return { ok: false, error: 'کتابخانه exceljs در برنامه نصب نشده است: ' + e.message }; }
  try {
    const wb = new ExcelJS.Workbook();
    for (const sh of payload.sheets) {
      const ws = wb.addWorksheet(sh.name, { views: [{ rightToLeft: true, state: 'frozen', ySplit: sh.freeze || 0 }] });
      ws.columns = (sh.cols || []).map(w => ({ width: w }));
      const bold = sh.bold || [];
      const hdr = sh.hdr || [];
      const numFmt = sh.numFmt || {};
      for (const row of sh.rows) {
        const cells = row.map(c => {
          if (c && typeof c === 'object' && c.f) return { formula: c.f, result: c.v };
          return c;
        });
        const rw = ws.addRow(cells);
        const idx = rw.number;
        rw.eachCell({ includeEmpty: true }, (cell, col) => {
          cell.font = { name: 'Tahoma', size: 10, bold: bold.includes(idx) };
          cell.border = { top: { style: 'thin', color: { argb: 'FFCCCCCC' } }, left: { style: 'thin', color: { argb: 'FFCCCCCC' } }, bottom: { style: 'thin', color: { argb: 'FFCCCCCC' } }, right: { style: 'thin', color: { argb: 'FFCCCCCC' } } };
          if (hdr.includes(idx)) { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE6F1' } }; }
          const nf = numFmt[col];
          if (nf && typeof cell.value === 'number') cell.numFmt = nf;
          cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        });
      }
      if (sh.pageSetup) {
        const ps = sh.pageSetup;
        ws.pageSetup.paperSize = ps.paperSize || 9;
        ws.pageSetup.orientation = ps.orientation || 'landscape';
        ws.pageSetup.fitToPage = true;
        ws.pageSetup.fitToWidth = ps.fitToWidth || 1;
        ws.pageSetup.fitToHeight = ps.fitToHeight || 1;
        ws.pageSetup.horizontalCentered = !!ps.horizontalCentered;
        ws.pageSetup.margins = { left: 0.25, right: 0.25, top: 0.35, bottom: 0.35, header: 0.15, footer: 0.15 };
        if (ps.printArea) ws.pageSetup.printArea = ps.printArea;
        if (ps.printTitlesRow) ws.pageSetup.printTitlesRow = ps.printTitlesRow;
      }
    }
    await wb.xlsx.writeFile(r.filePath);
    return { ok: true, filePath: r.filePath };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('print:pdf', async () => {
  const r = await dialog.showSaveDialog(win, { title: 'ذخیره PDF', defaultPath: 'tadil.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  const data = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', landscape: true, preferCSSPageSize: true });
  fs.writeFileSync(r.filePath, data);
  return { ok: true, filePath: r.filePath };
});
