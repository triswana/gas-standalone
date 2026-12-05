/**
 * @file Code.gs
 * @description Contoh entry point web app Google Apps Script yang aman.
 *
 * Asumsi:
 * - Deployment web app: executeAs USER_ACCESSING, access DOMAIN.
 * - Sheet "Notes" memiliki kolom A: Timestamp, B: Author, C: Note.
 * - Script Properties: SPREADSHEET_ID (wajib), SHEET_NAME (opsional),
 *   ALLOWED_DOMAIN / ALLOWED_EMAILS (opsional), APP_NAME (opsional).
 *
 * Setiap fungsi top-level tanpa suffix `_` adalah API yang bisa dipanggil client.
 * Otorisasi selalu dicek di server.
 */

function doGet() {
  return WebApp.render();
}

/**
 * @return {Object} ApiResponse
 */
function getDashboardData() {
  return WebApp.getDashboardData();
}

/**
 * @param {Object} payload
 * @return {Object} ApiResponse
 */
function saveNote(payload) {
  return WebApp.saveNote(payload);
}

var WebApp = (function () {
  'use strict';

  var MAX_NOTE_LENGTH = 1000;
  var MAX_ROWS = 50;
  var NOTES_HEADERS = ['Timestamp', 'Author', 'Note'];

  /**
   * @return {GoogleAppsScript.HTML.HtmlOutput}
   */
  function render() {
    var requestId = AppUtils.createRequestId('web');

    try {
      var template = HtmlService.createTemplateFromFile('Index');
      template.bootstrapJson = JSON.stringify(buildBootstrap_());
      return template
        .evaluate()
        .setTitle(getAppName_())
        .addMetaTag('viewport', 'width=device-width, initial-scale=1')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
    } catch (err) {
      AppUtils.log('ERROR', 'WebApp', 'Gagal merender halaman.', {
        requestId: requestId,
        code: err && err.code,
        error: err && err.message,
      });
      return renderFatalError_(requestId);
    }
  }

  /**
   * @return {Object}
   */
  function getDashboardData() {
    var requestId = AppUtils.createRequestId('api');

    try {
      var user = requireUser_();
      assertAllowed_(user);

      var sheet = openNotesSheet_();
      var lastRow = sheet.getLastRow();
      var items = [];

      if (lastRow > 1) {
        var numRows = Math.min(lastRow - 1, MAX_ROWS);
        var startRow = Math.max(2, lastRow - numRows + 1);
        var values = sheet.getRange(startRow, 1, numRows, NOTES_HEADERS.length).getValues();
        values.reverse();

        items = values
          .filter(function (row) {
            return String(row[2] || '').trim() !== '';
          })
          .map(function (row) {
            return {
              timestamp: row[0] instanceof Date ? row[0].toISOString() : String(row[0] || ''),
              author: String(row[1] || ''),
              note: String(row[2] || ''),
            };
          });
      }

      AppUtils.log('INFO', 'WebApp', 'Dashboard dimuat.', {
        requestId: requestId,
        rows: items.length,
      });

      return AppUtils.ok(
        AppUtils.sanitizeForClient({
          items: items,
          total: Math.max(0, lastRow - 1),
          maxRows: MAX_ROWS,
        }),
        { requestId: requestId }
      );
    } catch (err) {
      AppUtils.log('ERROR', 'WebApp', 'Gagal memuat dashboard.', {
        requestId: requestId,
        code: err && err.code,
        error: err && err.message,
      });
      return AppUtils.fail(err, { requestId: requestId });
    }
  }

  /**
   * @param {Object} payload
   * @return {Object} ApiResponse
   */
  function saveNote(payload) {
    var requestId = AppUtils.createRequestId('api');

    try {
      var user = requireUser_();
      assertAllowed_(user);

      var note = validateNote_(payload);
      var clientRequestId = String(payload.clientRequestId || '').trim();

      if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientRequestId)) {
        throw AppUtils.createError('BAD_REQUEST', 'Permintaan tidak valid.', false);
      }

      var cache = CacheService.getScriptCache();
      var dedupeKey = 'note:done:' + user.toLowerCase() + ':' + clientRequestId;

      var savedAt = AppUtils.withScriptLock(
        function () {
          if (cache.get(dedupeKey)) {
            return null;
          }

          var sheet = openNotesSheet_();
          sheet.appendRow([new Date(), user, note]);
          SpreadsheetApp.flush();
          cache.put(dedupeKey, '1', 600);

          return new Date().toISOString();
        },
        { timeoutMs: 10000, flush: true }
      );

      AppUtils.log('INFO', 'WebApp', 'Catatan disimpan.', {
        requestId: requestId,
        duplicate: savedAt === null,
      });

      return AppUtils.ok(
        {
          created: savedAt !== null,
          duplicate: savedAt === null,
          savedAt: savedAt,
        },
        { requestId: requestId }
      );
    } catch (err) {
      AppUtils.log('ERROR', 'WebApp', 'Gagal menyimpan catatan.', {
        requestId: requestId,
        code: err && err.code,
        error: err && err.message,
      });
      return AppUtils.fail(err, { requestId: requestId });
    }
  }

  /**
   * @param {*} payload
   * @return {string}
   * @private
   */
  function validateNote_(payload) {
    if (!payload || typeof payload !== 'object') {
      throw AppUtils.createError('BAD_REQUEST', 'Data tidak valid.', false);
    }

    var note = String(payload.note || '').trim();
    if (!note) {
      throw AppUtils.createError('BAD_REQUEST', 'Catatan tidak boleh kosong.', false);
    }
    if (note.length > MAX_NOTE_LENGTH) {
      throw AppUtils.createError(
        'BAD_REQUEST',
        'Catatan maksimal ' + MAX_NOTE_LENGTH + ' karakter.',
        false
      );
    }
    return note;
  }

  /**
   * @return {{email: string|null, isAuthenticated: boolean}}
   * @private
   */
  function getViewer_() {
    var email = null;
    try {
      email = Session.getActiveUser().getEmail() || null;
    } catch (err) {
      email = null;
    }
    return { email: email, isAuthenticated: !!email };
  }

  /**
   * @return {string}
   * @private
   */
  function requireUser_() {
    var viewer = getViewer_();
    if (!viewer.email) {
      throw AppUtils.createError(
        'UNAUTHENTICATED',
        'Sesi tidak dikenali. Buka ulang aplikasi atau hubungi administrator.',
        false
      );
    }
    return viewer.email;
  }

  /**
   * @param {string} email
   * @return {void}
   * @private
   */
  function assertAllowed_(email) {
    var normalized = String(email).toLowerCase();

    var allowedEmails = String(AppUtils.getConfig('ALLOWED_EMAILS', { defaultValue: '' }) || '')
      .split(',')
      .map(function (item) {
        return item.trim().toLowerCase();
      })
      .filter(function (item) {
        return item.length > 0;
      });

    if (allowedEmails.length && allowedEmails.indexOf(normalized) === -1) {
      throw AppUtils.createError('FORBIDDEN', 'Anda tidak memiliki akses.', false);
    }

    var allowedDomain = String(AppUtils.getConfig('ALLOWED_DOMAIN', { defaultValue: '' }) || '')
      .trim()
      .toLowerCase();

    if (allowedDomain) {
      var domain = normalized.split('@')[1] || '';
      if (domain !== allowedDomain) {
        throw AppUtils.createError('FORBIDDEN', 'Anda tidak memiliki akses.', false);
      }
    }
  }

  /**
   * @return {GoogleAppsScript.Spreadsheet.Sheet}
   * @private
   */
  function openNotesSheet_() {
    var spreadsheetId = AppUtils.getConfig('SPREADSHEET_ID', { required: true });
    var sheetName = String(AppUtils.getConfig('SHEET_NAME', { defaultValue: 'Notes' }) || 'Notes');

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
   * @return {Object}
   * @private
   */
  function buildBootstrap_() {
    var viewer = getViewer_();
    return {
      appName: getAppName_(),
      version: String(AppUtils.getConfig('APP_VERSION', { defaultValue: '1.0.0' }) || '1.0.0'),
      locale: getLocale_(),
      timezone: getTimezone_(),
      viewer: {
        email: viewer.email,
        isAuthenticated: viewer.isAuthenticated,
      },
    };
  }

  /**
   * @return {string}
   * @private
   */
  function getAppName_() {
    return String(AppUtils.getConfig('APP_NAME', { defaultValue: 'Catatan Tim' }) || 'Catatan Tim');
  }

  /**
   * @return {string}
   * @private
   */
  function getLocale_() {
    try {
      return Session.getActiveUserLocale() || 'id';
    } catch (err) {
      return 'id';
    }
  }

  /**
   * @return {string}
   * @private
   */
  function getTimezone_() {
    try {
      return Session.getScriptTimeZone() || 'Asia/Jakarta';
    } catch (err) {
      return 'Asia/Jakarta';
    }
  }

  /**
   * @param {string} requestId
   * @return {GoogleAppsScript.HTML.HtmlOutput}
   * @private
   */
  function renderFatalError_(requestId) {
    var html =
      '<!DOCTYPE html><html lang="id"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>Terjadi kesalahan</title>' +
      '<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;' +
      'line-height:1.5;color:#1f2937}code{background:#f3f4f6;padding:.125rem .375rem;border-radius:.25rem}</style>' +
      '</head><body><h1>Terjadi kesalahan</h1>' +
      '<p>Aplikasi tidak dapat dimuat. Coba muat ulang halaman.</p>' +
      '<p>Jika masalah berlanjut, hubungi administrator dengan referensi ' +
      '<code>' +
      AppUtils.escapeHtml(requestId) +
      '</code>.</p></body></html>';

    return HtmlService.createHtmlOutput(html)
      .setTitle('Terjadi kesalahan')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
  }

  return {
    render: render,
    getDashboardData: getDashboardData,
    saveNote: saveNote,
  };
})();
