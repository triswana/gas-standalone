/**
 * @file examples/webhook/Code.gs
 * @description Webhook GAS dengan HMAC, timestamp window, replay protection, dan idempotensi.
 *
 * Keterbatasan GAS yang harus dipahami klien:
 * - doPost(e) tidak mengekspos HTTP header; signature dikirim di body.
 * - Web app GAS tidak bisa menetapkan status code arbitrer; ContentService mengembalikan 200.
 *   Kegagalan aplikasi dikomunikasikan lewat body {ok:false, error:{...}}.
 * - Untuk status code/header/rate limit serius, letakkan proxy (Cloud Run/API Gateway) di depan.
 *
 * Kontrak body:
 * {
 *   "timestamp": 1765000000000,
 *   "eventId": "evt_abc123",
 *   "payload": "{\"type\":\"ping\",\"data\":{...}}",
 *   "signature": "BASE64_HMAC_SHA256"
 * }
 *
 * Pesan yang ditandatangani: timestamp + "." + eventId + "." + payload
 * Secret: Script Properties WEBHOOK_SECRET.
 */

function doPost(e) {
  return Webhook.handle(e);
}

var Webhook = (function () {
  'use strict';

  var MAX_BODY_CHARS = 64 * 1024;
  var MAX_SKEW_MS = 5 * 60 * 1000;
  var DONE_TTL_SECONDS = 1800;
  var LOCK_TTL_SECONDS = 120;

  /**
   * @param {GoogleAppsScript.Events.DoPost} e
   * @return {GoogleAppsScript.Content.TextOutput}
   */
  function handle(e) {
    var requestId = AppUtils.createRequestId('wh');

    try {
      var raw = e && e.postData && e.postData.contents;
      if (!raw || typeof raw !== 'string') {
        throw AppUtils.createError('BAD_REQUEST', 'Permintaan tidak valid.', false);
      }
      if (raw.length > MAX_BODY_CHARS) {
        throw AppUtils.createError('PAYLOAD_TOO_LARGE', 'Permintaan terlalu besar.', false);
      }

      var body = AppUtils.parseJson(raw, null);
      if (!body || typeof body !== 'object') {
        throw AppUtils.createError('BAD_REQUEST', 'Permintaan tidak valid.', false);
      }

      var eventId = String(body.eventId || '').trim();
      var payload = body.payload;
      var signature = String(body.signature || '');

      if (!/^[A-Za-z0-9_-]{8,128}$/.test(eventId) || typeof payload !== 'string' || !signature) {
        throw AppUtils.createError('BAD_REQUEST', 'Permintaan tidak valid.', false);
      }

      AppUtils.verifyHmac({
        timestamp: body.timestamp,
        eventId: eventId,
        payload: payload,
        signature: signature,
        maxSkewMs: MAX_SKEW_MS,
      });

      var claim = claimEvent_(eventId);
      if (claim === 'DONE') {
        return respond(requestId, true, { eventId: eventId, duplicate: true });
      }
      if (claim === 'BUSY') {
        return respond(
          requestId,
          false,
          { code: 'CONFLICT', retryable: true },
          'Permintaan sedang diproses.'
        );
      }

      try {
        var data = AppUtils.parseJson(payload, null);
        processEvent_(eventId, data);
        markDone_(eventId);
      } catch (err) {
        releaseClaim_(eventId);
        throw err;
      }

      AppUtils.log('INFO', 'Webhook', 'Event diproses.', {
        requestId: requestId,
        eventId: eventId,
      });

      return respond(requestId, true, { eventId: eventId });
    } catch (err) {
      AppUtils.log('ERROR', 'Webhook', 'Webhook gagal.', {
        requestId: requestId,
        code: err && err.code,
        error: err && err.message,
      });

      return respond(
        requestId,
        false,
        {
          code: (err && err.code) || 'INTERNAL',
          retryable: !!(err && err.retryable),
        },
        publicMessage_(err)
      );
    }
  }

  /**
   * Ganti dengan logika bisnis Anda.
   * Fungsi ini HARUS idempoten: event yang sama bisa dikirim ulang setelah kegagalan.
   * @param {string} eventId
   * @param {*} data
   * @return {void}
   * @private
   */
  function processEvent_(eventId, data) {
    if (!data || typeof data !== 'object') {
      throw AppUtils.createError('BAD_REQUEST', 'Payload tidak valid.', false);
    }

    var type = String(data.type || '');
    var allowed = ['ping', 'order.created', 'order.updated'];
    if (allowed.indexOf(type) === -1) {
      throw AppUtils.createError('UNSUPPORTED_EVENT', 'Event tidak didukung.', false);
    }

    // Contoh tanpa side effect eksternal. Ganti dengan operasi idempoten Anda.
    AppUtils.log('INFO', 'Webhook', 'Event valid.', {
      eventId: eventId,
      type: type,
    });
  }

  /**
   * @param {string} eventId
   * @return {'DONE'|'BUSY'|'CLAIMED'}
   * @private
   */
  function claimEvent_(eventId) {
    return AppUtils.withScriptLock(
      function () {
        var cache = CacheService.getScriptCache();
        var doneKey = doneKey_(eventId);
        var lockKey = lockKey_(eventId);

        if (cache.get(doneKey)) return 'DONE';
        if (cache.get(lockKey)) return 'BUSY';

        cache.put(lockKey, '1', LOCK_TTL_SECONDS);
        return 'CLAIMED';
      },
      { timeoutMs: 5000 }
    );
  }

  /**
   * @param {string} eventId
   * @return {void}
   * @private
   */
  function markDone_(eventId) {
    var cache = CacheService.getScriptCache();
    cache.put(doneKey_(eventId), '1', DONE_TTL_SECONDS);
    cache.remove(lockKey_(eventId));
  }

  /**
   * @param {string} eventId
   * @return {void}
   * @private
   */
  function releaseClaim_(eventId) {
    try {
      CacheService.getScriptCache().remove(lockKey_(eventId));
    } catch (err) {
      // Abaikan; lock akan kedaluwarsa.
    }
  }

  /**
   * @param {string} eventId
   * @return {string}
   * @private
   */
  function doneKey_(eventId) {
    return 'wh:done:' + eventId;
  }

  /**
   * @param {string} eventId
   * @return {string}
   * @private
   */
  function lockKey_(eventId) {
    return 'wh:lock:' + eventId;
  }

  /**
   * @param {string} requestId
   * @param {boolean} ok
   * @param {Object} data
   * @param {string=} message
   * @return {GoogleAppsScript.Content.TextOutput}
   * @private
   */
  function respond(requestId, ok, data, message) {
    if (ok) {
      return AppUtils.jsonOutput({
        ok: true,
        requestId: requestId,
        data: data || null,
      });
    }

    return AppUtils.jsonOutput({
      ok: false,
      requestId: requestId,
      error: {
        code: (data && data.code) || 'INTERNAL',
        message: message || 'Permintaan gagal.',
        retryable: !!(data && data.retryable),
      },
    });
  }

  /**
   * @param {*} err
   * @return {string}
   * @private
   */
  function publicMessage_(err) {
    if (err && err.code === 'UNAUTHORIZED') return 'Permintaan ditolak.';
    if (err && err.code === 'PAYLOAD_TOO_LARGE') return 'Permintaan terlalu besar.';
    if (err && err.code === 'UNSUPPORTED_EVENT') return 'Event tidak didukung.';
    if (err && err.code === 'BAD_REQUEST') return 'Permintaan tidak valid.';
    if (err && err.code === 'CONFLICT') return 'Permintaan sedang diproses.';
    return 'Permintaan gagal. Coba lagi atau hubungi administrator.';
  }

  return {
    handle: handle,
  };
})();
