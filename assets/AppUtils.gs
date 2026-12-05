/**
 * @file AppUtils.gs
 * @description Utilitas bersama untuk Google Apps Script standalone.
 *
 * Prinsip:
 * - Tidak ada pemanggilan layanan Google di top-level.
 * - Logger tidak pernah melempar error.
 * - Secret hanya dibaca dari Script Properties.
 * - Payload ke client disanitasi secara eksplisit.
 *
 * Salin file ini ke project Anda dan sesuaikan kebutuhan.
 */

var AppUtils = (function () {
  'use strict';

  var SENSITIVE_KEY_RE =
    /(pass(word)?|secret|token|api[_-]?key|authorization|cookie|session|credential|private[_-]?key|email|phone|telepon|nik|ktp|ssn|credit[_-]?card|card[_-]?number|cvv|address|alamat|dob|birth)/i;
  var EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
  var JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
  var BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
  var LONG_DIGITS_RE = /\b\d{13,19}\b/g;
  var PHONE_ID_RE = /(\+?62|0)8[1-9][0-9]{6,11}\b/g;
  var URL_SECRET_RE = /([?&](?:token|key|secret|password|signature|sig|auth)=)[^&\s]+/gi;

  /**
   * Membuat error aplikasi terstruktur.
   * @param {string} code Kode stabil, mis. BAD_REQUEST.
   * @param {string} message Pesan aman untuk publik.
   * @param {boolean=} retryable Apakah aman untuk di-retry.
   * @param {*} [details] Detail internal; tidak dikirim ke client.
   * @return {Error}
   */
  function createError(code, message, retryable, details) {
    var err = new Error(String(message || 'Terjadi kesalahan.'));
    err.name = 'AppError';
    err.isAppError = true;
    err.code = String(code || 'INTERNAL');
    err.retryable = retryable === true;
    if (details !== undefined) {
      err.details = details;
    }
    return err;
  }

  /**
   * @param {*} err
   * @return {boolean}
   */
  function isAppError(err) {
    return !!(err && err.isAppError === true);
  }

  /**
   * Mengubah error apa pun menjadi bentuk publik yang aman.
   * @param {*} err
   * @return {{code: string, message: string, retryable: boolean}}
   */
  function toPublicError(err) {
    if (isAppError(err)) {
      return {
        code: err.code,
        message: err.message,
        retryable: err.retryable === true,
      };
    }
    return {
      code: 'INTERNAL',
      message: 'Terjadi kesalahan internal. Hubungi administrator dengan kode referensi.',
      retryable: false,
    };
  }

  /**
   * @param {string=} prefix
   * @return {string}
   */
  function createRequestId(prefix) {
    var uuid;
    try {
      uuid = Utilities.getUuid().replace(/-/g, '');
    } catch (err) {
      uuid = String(Date.now()) + String(Math.floor(Math.random() * 1e9));
    }
    return String(prefix || 'req') + '_' + uuid.slice(0, 16);
  }

  /**
   * @return {string} ISO 8601 UTC.
   */
  function nowIso() {
    return new Date().toISOString();
  }

  /**
   * @param {*} data
   * @param {Object=} meta
   * @return {{success: boolean, data: *, error: null, meta: Object}}
   */
  function ok(data, meta) {
    var m = meta || {};
    return {
      success: true,
      data: data === undefined ? null : data,
      error: null,
      meta: {
        requestId: m.requestId || createRequestId(),
        timestamp: m.timestamp || nowIso(),
      },
    };
  }

  /**
   * @param {*} err
   * @param {Object=} meta
   * @return {{success: boolean, data: null, error: Object, meta: Object}}
   */
  function fail(err, meta) {
    var m = meta || {};
    return {
      success: false,
      data: null,
      error: toPublicError(err),
      meta: {
        requestId: m.requestId || createRequestId(),
        timestamp: m.timestamp || nowIso(),
      },
    };
  }

  /**
   * Membaca konfigurasi dari Script Properties.
   * @param {string} key
   * @param {{required?: boolean, defaultValue?: *, parse?: string}=} options
   * @return {*}
   */
  function getConfig(key, options) {
    var opts = options || {};
    var raw = null;
    try {
      raw = PropertiesService.getScriptProperties().getProperty(key);
    } catch (err) {
      raw = null;
    }

    if (raw === null || raw === '') {
      if (opts.required) {
        throw createError(
          'CONFIG_MISSING',
          'Konfigurasi server belum lengkap. Hubungi administrator.',
          false,
          { configKey: key }
        );
      }
      return opts.defaultValue === undefined ? null : opts.defaultValue;
    }

    if (opts.parse === 'json') {
      try {
        return JSON.parse(raw);
      } catch (err) {
        throw createError(
          'CONFIG_INVALID',
          'Konfigurasi server tidak valid. Hubungi administrator.',
          false,
          { configKey: key }
        );
      }
    }

    if (opts.parse === 'number') {
      var num = Number(raw);
      if (!isFinite(num)) {
        throw createError(
          'CONFIG_INVALID',
          'Konfigurasi server tidak valid. Hubungi administrator.',
          false,
          { configKey: key }
        );
      }
      return num;
    }

    if (opts.parse === 'boolean') {
      return String(raw).toLowerCase() === 'true';
    }

    return raw;
  }

  /**
   * Memotong string panjang.
   * @param {*} value
   * @param {number} max
   * @return {string}
   */
  function truncate(value, max) {
    var str = value === null || value === undefined ? '' : String(value);
    var limit = typeof max === 'number' && max > 0 ? max : 500;
    return str.length > limit ? str.slice(0, limit) + '…' : str;
  }

  /**
   * Meredaksi nilai sensitif secara rekursif. Tidak pernah melempar error.
   * @param {*} value
   * @param {{maxDepth?: number, maxArray?: number, maxString?: number}=} options
   * @return {*}
   */
  function redact(value, options) {
    var opts = options || {};
    var maxDepth = opts.maxDepth || 5;
    var maxArray = opts.maxArray || 20;
    var maxString = opts.maxString || 500;
    var stack = [];

    function scrubString(input) {
      var out = String(input);
      out = out.replace(URL_SECRET_RE, '$1[REDACTED]');
      out = out.replace(EMAIL_RE, '[EMAIL]');
      out = out.replace(JWT_RE, '[JWT]');
      out = out.replace(BEARER_RE, 'Bearer [REDACTED]');
      out = out.replace(LONG_DIGITS_RE, '[NUMBER]');
      out = out.replace(PHONE_ID_RE, '[PHONE]');
      return truncate(out, maxString);
    }

    function walk(val, depth) {
      if (val === null || val === undefined) return val;
      if (depth > maxDepth) return '[MAX_DEPTH]';

      var tag = Object.prototype.toString.call(val);
      if (tag === '[object Date]')
        return isNaN(val.getTime()) ? '[INVALID_DATE]' : val.toISOString();
      if (tag === '[object RegExp]') return String(val);
      if (tag === '[object Error]')
        return { name: val.name, message: truncate(val.message, maxString) };
      if (tag === '[object Function]') return '[FUNCTION]';

      var type = typeof val;
      if (type === 'string') return scrubString(val);
      if (type === 'number') return isFinite(val) ? val : String(val);
      if (type === 'boolean') return val;
      if (type === 'bigint') return String(val);

      if (stack.indexOf(val) !== -1) return '[CIRCULAR]';
      stack.push(val);

      var result;
      if (Array.isArray(val)) {
        result = val.slice(0, maxArray).map(function (item) {
          return walk(item, depth + 1);
        });
        if (val.length > maxArray) result.push('[TRUNCATED]');
      } else {
        result = {};
        var keys = Object.keys(val).slice(0, 50);
        for (var i = 0; i < keys.length; i++) {
          var key = keys[i];
          if (SENSITIVE_KEY_RE.test(key)) {
            result[key] = '[REDACTED]';
          } else {
            result[key] = walk(val[key], depth + 1);
          }
        }
      }

      stack.pop();
      return result;
    }

    try {
      return walk(value, 0);
    } catch (err) {
      return '[UNSERIALIZABLE]';
    }
  }

  /**
   * Menulis log terstruktur. Tidak pernah melempar error.
   * @param {string} level DEBUG|INFO|WARN|ERROR
   * @param {string} moduleName
   * @param {string} message
   * @param {Object=} context
   * @return {void}
   */
  function log(level, moduleName, message, context) {
    var entry = {
      severity: String(level || 'INFO').toUpperCase(),
      module: String(moduleName || 'unknown'),
      message: truncate(message, 500),
      timestamp: nowIso(),
      context: redact(context || {}),
    };

    try {
      var line = JSON.stringify(entry);
      if (entry.severity === 'ERROR') {
        console.error(line);
      } else if (entry.severity === 'WARN') {
        console.warn(line);
      } else {
        console.log(line);
      }
    } catch (err) {
      // Jangan pernah menutupi error asli.
    }

    try {
      writeSheetLog_(entry);
    } catch (err) {
      // Best-effort; abaikan.
    }
  }

  /**
   * @param {Object} entry
   * @return {void}
   * @private
   */
  function writeSheetLog_(entry) {
    var spreadsheetId = getConfig('LOG_SPREADSHEET_ID', { required: false });
    if (!spreadsheetId) return;
    if (!allowSheetLog_()) return;

    var sheetName = getConfig('LOG_SHEET_NAME', { defaultValue: 'Logs' });
    var ss = SpreadsheetApp.openById(spreadsheetId);
    var sheet = ss.getSheetByName(sheetName) || ss.insertSheet(sheetName);
    sheet.appendRow([
      entry.timestamp,
      entry.severity,
      entry.module,
      entry.message,
      JSON.stringify(entry.context),
    ]);
  }

  /**
   * Membatasi lonjakan log ke sheet.
   * @return {boolean}
   * @private
   */
  function allowSheetLog_() {
    try {
      var cache = CacheService.getScriptCache();
      var minute = Math.floor(Date.now() / 60000);
      var key = 'log:sheet:' + minute;
      var count = Number(cache.get(key) || '0');
      if (count >= 30) return false;
      cache.put(key, String(count + 1), 120);
      return true;
    } catch (err) {
      return false;
    }
  }

  /**
   * Menjalankan fungsi di dalam ScriptLock singkat.
   * Jangan pernah memegang lock selama panggilan jaringan atau loop panjang.
   * @param {Function} fn
   * @param {{timeoutMs?: number, flush?: boolean}=} options
   * @return {*}
   */
  function withScriptLock(fn, options) {
    var opts = options || {};
    var timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : 10000;
    var lock = LockService.getScriptLock();
    var acquired = false;
    try {
      acquired = lock.tryLock(timeoutMs);
      if (!acquired) {
        throw createError('LOCK_TIMEOUT', 'Sistem sedang sibuk. Coba lagi.', true);
      }
      var result = fn();
      if (opts.flush === true) {
        try {
          SpreadsheetApp.flush();
        } catch (err) {
          // Bukan konteks spreadsheet.
        }
      }
      return result;
    } finally {
      if (acquired) {
        try {
          lock.releaseLock();
        } catch (err) {
          // Abaikan.
        }
      }
    }
  }

  /**
   * Sanitasi payload agar aman dikirim melalui google.script.run.
   * Konversi eksplisit; tipe yang tidak didukung akan ditolak.
   * @param {*} value
   * @param {{maxDepth?: number, maxArray?: number}=} options
   * @return {*}
   */
  function sanitizeForClient(value, options) {
    var opts = options || {};
    var maxDepth = opts.maxDepth || 8;
    var maxArray = opts.maxArray || 1000;
    var stack = [];

    function visit(val, depth) {
      if (depth > maxDepth) {
        throw createError('PAYLOAD_TOO_DEEP', 'Data terlalu dalam untuk dikirim.', false);
      }
      if (val === null) return null;

      var type = typeof val;
      if (type === 'string' || type === 'boolean') return val;
      if (type === 'number') {
        if (!isFinite(val)) {
          throw createError('UNSUPPORTED_PAYLOAD', 'Data berisi angka tidak valid.', false);
        }
        return val;
      }
      if (type === 'undefined') return null;
      if (type === 'bigint') return String(val);
      if (type === 'function' || type === 'symbol') {
        throw createError('UNSUPPORTED_PAYLOAD', 'Data berisi tipe yang tidak didukung.', false);
      }

      var tag = Object.prototype.toString.call(val);
      if (tag === '[object Date]') {
        if (isNaN(val.getTime())) {
          throw createError('UNSUPPORTED_PAYLOAD', 'Data berisi tanggal tidak valid.', false);
        }
        return val.toISOString();
      }
      if (tag === '[object RegExp]') return String(val);
      if (tag === '[object Error]') {
        return { name: String(val.name || 'Error'), message: truncate(val.message, 500) };
      }
      if (
        tag === '[object Map]' ||
        tag === '[object Set]' ||
        tag === '[object WeakMap]' ||
        tag === '[object WeakSet]'
      ) {
        throw createError(
          'UNSUPPORTED_PAYLOAD',
          'Data berisi tipe koleksi yang tidak didukung.',
          false
        );
      }

      if (stack.indexOf(val) !== -1) {
        throw createError('UNSUPPORTED_PAYLOAD', 'Data berisi referensi melingkar.', false);
      }
      stack.push(val);

      var result;
      if (Array.isArray(val)) {
        if (val.length > maxArray) {
          throw createError('PAYLOAD_TOO_LARGE', 'Data terlalu besar untuk dikirim.', false);
        }
        result = val.map(function (item) {
          return visit(item, depth + 1);
        });
      } else {
        result = {};
        var keys = Object.keys(val);
        for (var i = 0; i < keys.length; i++) {
          var key = keys[i];
          if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
          result[key] = visit(val[key], depth + 1);
        }
      }

      stack.pop();
      return result;
    }

    return visit(value, 0);
  }

  /**
   * Perbandingan string yang mengurangi kebocoran timing.
   * Catatan: JavaScript tidak menjamin constant-time sejati.
   * @param {*} a
   * @param {*} b
   * @return {boolean}
   */
  function safeEqual(a, b) {
    var sa = a === null || a === undefined ? '' : String(a);
    var sb = b === null || b === undefined ? '' : String(b);
    var diff = sa.length ^ sb.length;
    var len = Math.max(sa.length, sb.length);
    for (var i = 0; i < len; i++) {
      diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
    }
    return diff === 0;
  }

  /**
   * @param {string} message
   * @param {string} secret
   * @return {string} Base64 HMAC-SHA256.
   */
  function hmacSha256Base64(message, secret) {
    if (!secret) {
      throw createError('CONFIG_MISSING', 'Konfigurasi server belum lengkap.', false);
    }
    var bytes = Utilities.computeHmacSha256Signature(String(message), String(secret));
    return Utilities.base64Encode(bytes);
  }

  /**
   * Verifikasi HMAC webhook.
   * Pesan yang ditandatangani: timestamp + "." + eventId + "." + payload.
   * @param {{timestamp: (string|number), eventId: string, payload: string, signature: string, secret?: string, maxSkewMs?: number}} params
   * @return {boolean}
   */
  function verifyHmac(params) {
    var p = params || {};
    var secret = p.secret || getConfig('WEBHOOK_SECRET', { required: true });
    var maxSkewMs = typeof p.maxSkewMs === 'number' ? p.maxSkewMs : 5 * 60 * 1000;
    var timestamp = Number(p.timestamp);

    if (!isFinite(timestamp)) {
      throw createError('UNAUTHORIZED', 'Permintaan ditolak.', false);
    }
    if (Math.abs(Date.now() - timestamp) > maxSkewMs) {
      throw createError('UNAUTHORIZED', 'Permintaan ditolak.', false);
    }

    var message =
      String(p.timestamp) + '.' + String(p.eventId || '') + '.' + String(p.payload || '');
    var expected = hmacSha256Base64(message, secret);

    if (!safeEqual(expected, p.signature)) {
      throw createError('UNAUTHORIZED', 'Permintaan ditolak.', false);
    }
    return true;
  }

  /**
   * @param {Object} obj
   * @return {GoogleAppsScript.Content.TextOutput}
   */
  function jsonOutput(obj) {
    return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
      ContentService.MimeType.JSON
    );
  }

  /**
   * Validasi URL outbound.
   * @param {string} rawUrl
   * @param {{allowedHosts?: string[]}=} options
   * @return {string}
   */
  function safeUrl(rawUrl, options) {
    var opts = options || {};
    var url = String(rawUrl || '').trim();
    var match = /^(https):\/\/([^/?#]+)([/?#].*)?$/i.exec(url);
    if (!match) {
      throw createError('BAD_URL', 'URL tidak valid. Hanya HTTPS yang diizinkan.', false);
    }

    var authority = match[2];
    if (authority.indexOf('@') !== -1) {
      throw createError('BAD_URL', 'URL tidak valid.', false);
    }

    var host = authority.toLowerCase();
    var portMatch = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(host);
    if (!portMatch) {
      throw createError('BAD_URL', 'URL tidak valid.', false);
    }
    host = portMatch[1];

    if (isPrivateHost_(host)) {
      throw createError('BAD_URL', 'URL tidak diizinkan.', false);
    }

    if (opts.allowedHosts && opts.allowedHosts.length) {
      var allowed = opts.allowedHosts.map(function (item) {
        return String(item).toLowerCase();
      });
      if (allowed.indexOf(host) === -1) {
        throw createError('BAD_URL', 'Host tidak diizinkan.', false);
      }
    }

    return url;
  }

  /**
   * @param {string} host
   * @return {boolean}
   * @private
   */
  function isPrivateHost_(host) {
    if (host === 'localhost' || host === 'metadata.google.internal') return true;
    if (host === '::1' || host === '[::1]') return true;
    if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
    if (/^169\.254\./.test(host)) return true;
    var match = /^172\.(\d{1,3})\./.exec(host);
    if (match) {
      var second = Number(match[1]);
      if (second >= 16 && second <= 31) return true;
    }
    if (/^0\./.test(host)) return true;
    if (/^fe80:/i.test(host) || /^fc[0-9a-f]{2}:/i.test(host) || /^fd[0-9a-f]{2}:/i.test(host))
      return true;
    return false;
  }

  /**
   * Fetch dengan retry terbatas untuk error transient.
   * @param {string} url
   * @param {Object=} options Opsi UrlFetchApp.
   * @param {{attempts?: number, baseDelayMs?: number, maxDelayMs?: number, retryPost?: boolean, idempotencyKey?: string, allowedHosts?: string[], requestId?: string}=} retryOptions
   * @return {GoogleAppsScript.URL_Fetch.HTTPResponse}
   */
  function fetchWithRetry(url, options, retryOptions) {
    var opts = retryOptions || {};
    var fetchOptions = Object.assign({}, options || {});
    fetchOptions.muteHttpExceptions = true;

    var method = String(fetchOptions.method || 'get').toUpperCase();
    var attempts = typeof opts.attempts === 'number' ? Math.max(1, opts.attempts) : 4;
    var baseDelayMs = typeof opts.baseDelayMs === 'number' ? opts.baseDelayMs : 500;
    var maxDelayMs = typeof opts.maxDelayMs === 'number' ? opts.maxDelayMs : 8000;
    var canRetry =
      method === 'GET' || method === 'HEAD' || (opts.retryPost === true && !!opts.idempotencyKey);
    if (!canRetry) attempts = 1;

    var target = safeUrl(url, { allowedHosts: opts.allowedHosts });
    var lastError = null;

    for (var attempt = 1; attempt <= attempts; attempt++) {
      try {
        var response = UrlFetchApp.fetch(target, fetchOptions);
        var code = response.getResponseCode();

        if (code >= 200 && code < 300) {
          return response;
        }

        if (code !== 429 && code < 500) {
          throw createError('HTTP_' + code, 'Permintaan ke layanan eksternal gagal.', false);
        }

        lastError = createError('HTTP_' + code, 'Layanan eksternal sedang bermasalah.', true);
        if (attempt < attempts) {
          sleep(computeDelay_(response, attempt, baseDelayMs, maxDelayMs));
        }
      } catch (err) {
        if (isAppError(err) && err.retryable !== true) {
          throw err;
        }
        lastError = err;
        if (attempt < attempts) {
          sleep(computeDelay_(null, attempt, baseDelayMs, maxDelayMs));
        }
      }
    }

    if (isAppError(lastError)) throw lastError;
    throw createError('UPSTREAM_ERROR', 'Gagal menghubungi layanan eksternal.', true);
  }

  /**
   * @param {*} response
   * @param {number} attempt
   * @param {number} baseDelayMs
   * @param {number} maxDelayMs
   * @return {number}
   * @private
   */
  function computeDelay_(response, attempt, baseDelayMs, maxDelayMs) {
    var retryAfter = 0;
    try {
      var headers = response ? response.getHeaders() : null;
      var raw = headers && (headers['Retry-After'] || headers['retry-after']);
      if (raw) {
        var seconds = Number(raw);
        retryAfter = isFinite(seconds) ? seconds * 1000 : Date.parse(raw) - Date.now();
      }
    } catch (err) {
      retryAfter = 0;
    }

    if (retryAfter > 0) {
      return Math.min(retryAfter, maxDelayMs);
    }

    var exponential = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1));
    var jitter = Math.floor(Math.random() * 250);
    return exponential + jitter;
  }

  /**
   * @param {number} ms
   * @return {void}
   */
  function sleep(ms) {
    Utilities.sleep(Math.max(0, Math.min(Number(ms) || 0, 30000)));
  }

  /**
   * @param {*} value
   * @return {string}
   */
  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * @param {string} text
   * @param {*=} fallback
   * @return {*}
   */
  function parseJson(text, fallback) {
    try {
      return JSON.parse(text);
    } catch (err) {
      if (fallback !== undefined) return fallback;
      throw createError('BAD_JSON', 'Data tidak valid.', false);
    }
  }

  return {
    createError: createError,
    isAppError: isAppError,
    toPublicError: toPublicError,
    createRequestId: createRequestId,
    nowIso: nowIso,
    ok: ok,
    fail: fail,
    getConfig: getConfig,
    truncate: truncate,
    redact: redact,
    log: log,
    withScriptLock: withScriptLock,
    sanitizeForClient: sanitizeForClient,
    safeEqual: safeEqual,
    hmacSha256Base64: hmacSha256Base64,
    verifyHmac: verifyHmac,
    jsonOutput: jsonOutput,
    safeUrl: safeUrl,
    fetchWithRetry: fetchWithRetry,
    sleep: sleep,
    escapeHtml: escapeHtml,
    parseJson: parseJson,
  };
})();
