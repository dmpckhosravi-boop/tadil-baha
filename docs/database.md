# پایگاه داده محلی SQLite — TadilBaha 1.6.0

## 1. معماری و ERD

پایگاه داده کاملاً محلی و آفلاین است. فایل پیش‌فرض در پوشهٔ دادهٔ برنامه (`app.getPath('userData')`) با نام `tadil.sqlite` ساخته می‌شود و مسیر آن از برگهٔ «راهنما» قابل تغییر است. هیچ کد پایگاه داده درخواست شبکه، API خارجی یا اتصال ابری ندارد.

روابط اصلی جداول:

```
app_state (1) ─────────────── snapshot کامل وضعیت برنامه (JSON) + هش کاتالوگ
contracts (1) ──< contract_chapters (N)
contracts (1) ──< contract_statuses (N) ──< status_lines (N)
indicator_series (1) ──< indicator_observations (N)
indicator_sources (logical import metadata)
audit_logs (entity_type, entity_id, action, details_json)
local_sync_queue (صف صرفاً محلی برای گردش‌کارهای آینده؛ بدون ارسال شبکه‌ای)
app_settings (key/value برای تنظیمات محلی)
schema_migrations (نسخه‌بندی Migration)
```

- `contracts`: مشخصات قرارداد، وضعیت، مبلغ قبلی، لوگوها (Data URL محلی)، `equipment_fallback_json`، برچسب‌ها، `data_json` کامل قرارداد، `created_at`/`updated_at` و حذف نرم (`deleted_at`).
- `contract_chapters`: فصول هر قرارداد با `contract_id` و حذف نرم.
- `contract_statuses` و `status_lines`: صورت‌وضعیت‌ها و مبالغ هر فصل با کلید ترکیبی `(status_id, chapter_id)`.
- `indicator_series` و `indicator_observations`: سری‌های فصلی/رشته‌ای/کلی، مقادیر سری زمانی با `value_tenths` (عدد صحیح ×۱۰)، نام فایل منبع، یادداشت، پرچم‌های کیفیت، نشانک و عنوان‌های نسخه‌به‌نسخه.
- `audit_logs`: هر درج، ویرایش، حذف، همگام‌سازی شاخص‌ها، پشتیبان‌گیری و بازیابی با جزئیات JSON.
- `app_state`: آخرین Snapshot کامل (شامل کاتالوگ، قراردادها، تنظیمات و برگه‌های تعدیل) برای بازیابی سریع و سازگاری کامل با ساختار برنامه.

## 2. اسکیما و Migration

اسکیمای کامل در [electron/database-schema.sql](../electron/database-schema.sql) است و شامل `CREATE TABLE IF NOT EXISTS` و ایندکس‌های جست‌وجو (عنوان/شمارهٔ قرارداد، فصول، صورت‌وضعیت‌ها، نوع/فهرست/کد سری، سال/دوره/منبع مشاهده و گزارش ممیزی) می‌شود. نسخه‌بندی در جدول `schema_migrations` نگهداری می‌شود و کلاس `TadilDatabase.migrate()` Migrationهای نسخه‌دار را اجرا می‌کند (`SCHEMA_VERSION = 1`).

## 3. لایهٔ اتصال زنده و تراکنش‌ها

فایل [electron/database.js](../electron/database.js) لایهٔ Repository/DAO را با `better-sqlite3` پیاده‌سازی می‌کند:

- `PRAGMA journal_mode = WAL` برای خواندن/نوشتن هم‌زمان
- `PRAGMA foreign_keys = ON`
- `PRAGMA busy_timeout = 5000`
- `PRAGMA synchronous = NORMAL`
- تمام عملیات نوشتن در `db.transaction(...)` (ACID) اجرا می‌شوند.
- تمام کوئری‌ها Prepared Statement و پارامتری هستند؛ در جست‌وجوها `%` و `_` با `ESCAPE` خنثی می‌شوند.

`saveState(state)` وضعیت کامل را در یک تراکنش ذخیره می‌کند:
1. همگام‌سازی قراردادها، فصول، صورت‌وضعیت‌ها و ردیف‌ها با تشخیص درج/ویرایش/حذف نرم و ثبت `audit_logs`.
2. اگر هش دادهٔ کاتالوگ تغییر کرده باشد، سری‌ها و مشاهدات شاخص جایگزین می‌شوند؛ در غیر این صورت فقط متادیتای سری (نشانک، یادداشت، پرچم، عنوان) به‌روزرسانی می‌شود.
3. به‌روزرسانی `app_state` و ثبت یک ردیف خلاصه در `local_sync_queue` (کاملاً محلی؛ هرگز ارسال نمی‌شود).

تغییرات UI بلافاصله پس از هر ویرایش با `saveLocal()` به `db:save` می‌روند (با Debounce کوتاه و Flush در رویدادهای حساس). لایهٔ داده دارای سازوکار Observer/Change Notification است: `TadilDatabase.onChange` پس از هر نوشتن رویداد می‌دهد و Main رویداد `db:changed` را به Renderer می‌فرستد؛ Renderer با `api.onDbChanged` اطلاعات پایگاه داده را به‌روز می‌کند. در شروع برنامه `db:load` وضعیت را از SQLite می‌خواند؛ `localStorage` فقط برای انتقال یک‌بارهٔ داده‌های نسخه‌های قبلی یا محیط بدون Electron استفاده می‌شود.

## 4. CRUD، جست‌وجو و ممیزی

متدهای اصلی `TadilDatabase`:

| موجودیت | متدها |
|---|---|
| قرارداد | `listContracts({search, limit})`، `getContract(id)`، `saveContract(contract)`، `deleteContract(id)` (حذف نرم) |
| شاخص | `listIndicators({kind, list, search, limit})`، `getIndicatorSeries(key)`، `upsertIndicatorSeries(series, observations)`، `deleteIndicatorSeries(key)` |
| مشاهده | `listObservations(seriesKey, {yearFrom, yearTo, source, limit})`، `listObservationSources(seriesKey)` |
| وضعیت/تنظیمات | `getState()`، `saveState(state)`، `getSetting(key, fallback)`، `setSetting(key, value)` |
| ممیزی | `getAuditLogs({entityType, limit})` |
| نگهداری | `info()`، `integrityCheck()`، `backup(destinationPath)`، `restore(sourcePath)` |

نمونهٔ اتصال لایو UI (در `electron/preload.js` و `src/renderer/app.js`):

```js
// Renderer: پس از هر تغییر
saveLocal(); // → window.api.dbSaveState(state) → IPC db:save → saveState(state) در تراکنش SQLite

// Main: بارگذاری اولیه
ipcMain.handle('db:load', async () => ({ ok: true, state: getDatabase().getState(), info: getDatabase().info() }));
```

## 5. مسیر، پشتیبان‌گیری و بازیابی

در برگهٔ «راهنما» → «پایگاه داده محلی SQLite (آفلاین)»:

- **تغییر مسیر پایگاه داده:** فایل مقصد انتخاب می‌شود؛ اگر فایل موجود نباشد پایگاه دادهٔ فعلی به آن مسیر پشتیبان/منتقل می‌شود و اگر موجود باشد داده‌های آن بارگذاری می‌شود. مسیر در فایل `database-path.json` در پوشهٔ دادهٔ برنامه ذخیره می‌شود.
- **پشتیبان‌گیری محلی:** با `db.backup()` یک فایل SQLite منسجم (شامل محتویات WAL) ساخته می‌شود؛ نیازی به کپی دستی فایل‌های `-wal`/`-shm` نیست.
- **بازیابی از پشتیبان:** ابتدا `PRAGMA integrity_check` و وجود جداول اصلی بررسی می‌شود، سپس فایل جاری و فایل‌های `-wal`/`-shm` جایگزین و پایگاه داده دوباره باز می‌شود.
- **نمایش فایل:** مسیر فایل را در File Explorer باز می‌کند.
- **گزارش ممیزی:** ۲۵ رویداد آخر `audit_logs` را نشان می‌دهد.

## 6. آزمون یکپارچگی و قطع کامل اینترنت

1. اینترنت دستگاه را قطع کنید (Wi‑Fi/Ethernet خاموش یا حالت هواپیما).
2. برنامه را اجرا کنید؛ باید بدون هیچ خطای شبکه یا درخواست خارجی باز شود.
3. در برگهٔ «شاخص‌ها» یک CSV بارگذاری کنید، یک قرارداد و فصل بسازید و یک صورت‌وضعیت را محاسبه کنید.
4. برنامه را ببندید و دوباره باز کنید؛ همهٔ داده‌ها باید از پایگاه دادهٔ محلی بازیابی شوند.
5. در برگهٔ «راهنما» مسیر فایل، `journal_mode=wal`، `foreign_keys=فعال` و `یکپارچگی=ok` را ببینید.
6. «پشتیبان‌گیری محلی» بگیرید، یک تغییر بدهید، سپس «بازیابی از پشتیبان» را اجرا کنید؛ وضعیت قبلی باید برگردد.
7. برای آزمون خودکار:

```bash
npm test
# یا فقط آزمون پایگاه داده در محیط Electron:
node scripts/run-electron-test.cjs test/database.test.cjs
```

آزمون‌های `test/database.test.cjs` حالت‌های WAL/کلید خارجی، ذخیره و بازیابی، جست‌وجوی پارامتری، حذف نرم، ممیزی، پشتیبان‌گیری و بازیابی، و یکپارچگی را پوشش می‌دهند.
