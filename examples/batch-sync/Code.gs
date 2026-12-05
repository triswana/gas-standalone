/**
 * @file examples/batch-sync/Code.gs
 * @description Impor bertahap (append-only) dari sheet sumber ke sheet target.
 *
 * Contoh ini hanya MENAMBAH baris dengan ID baru. Baris target yang sudah ada
 * tidak diperbarui. Untuk upsert, tambahkan logika update per chunk dan uji
 * konkurensi dengan penulis lain.
 *
 * Entry point:
 * - runDailySheetSync()  : trigger harian; mulai ulang job yang sudah DONE.
 * - resumeDailySheetSync(): trigger resume; melanjutkan cursor yang tersimpan.
 *
 * Script Properties:
 * - SOURCE_SPREADSHEET_ID (wajib)
 * - SOURCE_SHEET_NAME (wajib)
 * - TARGET_SPREADSHEET_ID (wajib)
 * - TARGET_SHEET_NAME (wajib)
 *
 * Asumsi:
 * - Sumber: baris 1 header, kolom A ID, B Name, C Amount, D UpdatedAt.
 * - Target: baris 1 header ID, Name, Amount, SourceUpdatedAt, SyncedAt.
 * - Jangan deploy project ini sebagai web app ANYONE; ini entry point trigger.
 * - Cursor berbasis nomor baris. Untuk sumber yang berubah saat sync,
 *   gunakan cursor berbasis ID/timestamp yang stabil.
 */

function runDailySheetSync() {
  return BatchRunner.run(buildDailySyncJob_(true));
}

function resumeDailySheetSync() {
  return BatchRunner.run(buildDailySyncJob_(false));
}

/**
 * @param {boolean} restartIfDone
 * @return {Object}
 * @private
 */
function buildDailySyncJob_(restartIfDone) {
  var targetIndex = null;
  var TARGET_HEADERS = ['ID', 'Name', 'Amount', 'SourceUpdatedAt', 'SyncedAt'];

  function source_() {
    return openSheet_('SOURCE_SPREADSHEET_ID', 'SOURCE_SHEET_NAME');
  }

  function target_() {
    return openSheet_('TARGET_SPREADSHEET_ID', 'TARGET_SHEET_NAME');
  }

  function targetIndex_() {
    if (targetIndex) return targetIndex;

    var sheet = target_();
    var lastRow = sheet.getLastRow();

    if (lastRow === 0) {
      AppUtils.withScriptLock(
        function () {
          sheet.getRange(1, 1, 1, TARGET_HEADERS.length).setValues([TARGET_HEADERS]);
          SpreadsheetApp.flush();
        },
        { timeoutMs: 10000, flush: true }
      );
      lastRow = 1;
    } else {
      var header = sheet.getRange(1, 1, 1, TARGET_HEADERS.length).getValues()[0];
      var headerOk = TARGET_HEADERS.every(function (name, index) {
        return String(header[index] || '').trim() === name;
      });
      if (!headerOk) {
        throw AppUtils.createError(
          'CONFIG_INVALID',
          'Header sheet target tidak sesuai. Hubungi administrator.',
          false
        );
      }
    }

    targetIndex = new Map();

    if (lastRow >= 2) {
      var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      ids.forEach(function (row, index) {
        var id = String(row[0] || '').trim();
        if (id) targetIndex.set(id, index + 2);
      });
    }

    return targetIndex;
  }

  return {
    jobId: 'daily-sheet-sync',
    mainHandlerName: 'runDailySheetSync',
    resumeHandlerName: 'resumeDailySheetSync',
    restartIfDone: restartIfDone === true,
    chunkSize: 500,
    timeBudgetMs: 240000,

    /**
     * @param {*} cursor
     * @param {number} limit
     * @return {{items: Array, nextCursor: number, hasMore: boolean}}
     */
    loadChunk: function (cursor, limit) {
      var sheet = source_();
      var startRow = typeof cursor === 'number' && cursor >= 2 ? cursor : 2;
      var lastRow = sheet.getLastRow();

      if (lastRow < startRow) {
        return { items: [], nextCursor: startRow, hasMore: false };
      }

      var numRows = Math.min(limit, lastRow - startRow + 1);
      var lastColumn = Math.max(1, sheet.getLastColumn());
      var values = sheet.getRange(startRow, 1, numRows, lastColumn).getValues();

      var items = values.map(function (row, index) {
        return {
          rowNumber: startRow + index,
          values: row,
        };
      });

      var nextCursor = startRow + numRows;
      return {
        items: items,
        nextCursor: nextCursor,
        hasMore: nextCursor <= lastRow,
      };
    },

    /**
     * @param {Array} items
     * @return {void}
     */
    processChunk: function (items) {
      var sheet = target_();
      var index = targetIndex_();
      var rows = [];

      items.forEach(function (item) {
        var id = String(item.values[0] || '').trim();
        if (!id) return;
        if (index.has(id)) return;

        rows.push(transformRow_(id, item.values));
        index.set(id, -1);
      });

      if (!rows.length) return;

      AppUtils.withScriptLock(
        function () {
          var startRow = sheet.getLastRow() + 1;
          sheet.getRange(startRow, 1, rows.length, rows[0].length).setValues(rows);
          SpreadsheetApp.flush();

          rows.forEach(function (row, offset) {
            index.set(String(row[0]), startRow + offset);
          });
        },
        { timeoutMs: 10000, flush: true }
      );
    },

    /**
     * @param {Object} status
     * @return {void}
     */
    onProgress: function (status) {
      AppUtils.log('INFO', 'BatchSync', 'Progres sync.', {
        jobId: status.jobId,
        processed: status.processed,
        chunks: status.chunks,
      });
    },
  };
}

/**
 * @param {string} id
 * @param {Array} row
 * @return {Array}
 * @private
 */
function transformRow_(id, row) {
  var name = String(row[1] || '').trim();
  var amount = Number(row[2]);
  var updatedAt = row[3] instanceof Date ? row[3].toISOString() : String(row[3] || '');

  return [id, name, isFinite(amount) ? amount : '', updatedAt, new Date().toISOString()];
}

/**
 * @param {string} idKey
 * @param {string} nameKey
 * @return {GoogleAppsScript.Spreadsheet.Sheet}
 * @private
 */
function openSheet_(idKey, nameKey) {
  var spreadsheetId = AppUtils.getConfig(idKey, { required: true });
  var sheetName = AppUtils.getConfig(nameKey, { required: true });

  var sheet = SpreadsheetApp.openById(spreadsheetId).getSheetByName(sheetName);
  if (!sheet) {
    throw AppUtils.createError(
      'CONFIG_INVALID',
      'Konfigurasi sheet tidak valid. Hubungi administrator.',
      false
    );
  }
  return sheet;
}

/**
 * Jalankan manual dari editor untuk mereset status job.
 * Tidak diekspos ke google.script.run karena suffix `_`.
 * @return {Object}
 * @private
 */
function resetDailySheetSync_() {
  return BatchRunner.reset('daily-sheet-sync');
}
