const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

let win = null;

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
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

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

ipcMain.handle('project:open', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'باز کردن پروژه', properties: ['openFile'], filters: [{ name: 'Tadil Project', extensions: ['tadilproj', 'json'] }] });
  if (r.canceled || !r.filePaths.length) return { ok: false };
  const filePath = r.filePaths[0];
  return { ok: true, filePath: filePath, json: fs.readFileSync(filePath, 'utf8') };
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
