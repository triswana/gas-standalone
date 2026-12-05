/**
 * @file BatchRunner.gs
 * @description Runner batch dengan lease, cursor, checkpoint, dan trigger resume terpisah.
 *
 * Kontrak penting:
 * - `resumeHandlerName` HARUS berbeda dari handler utama.
 * - `loadChunk(cursor, limit)` mengembalikan `{items, nextCursor, hasMore}`.
 * - `processChunk(items)` harus idempoten; chunk bisa diproses ulang jika checkpoint gagal.
 * - Lock hanya dipegang untuk operasi Properties singkat, bukan selama pemrosesan.
 *
 * Salin file ini ke project Anda. Lihat examples/batch-sync/Code.gs.
 */

var BatchRunner = (function () {
  'use strict';

  var DEFAULTS = {
    timeBudgetMs: 240000,
    chunkSize: 500,
    leaseMs: 120000,
    leaseRenewMs: 30000,
    resumeDelayMs: 60000,
    maxChunkAttempts: 3,
    maxResumeDelayMs: 300000,
  };

  /**
   * Menjalankan atau melanjutkan job.
   * @param {{
   *   jobId: string,
   *   loadChunk: function(*, number): {items: Array, nextCursor: *, hasMore: boolean},
   *   processChunk: function(Array): void,
   *   resumeHandlerName: string,
   *   mainHandlerName?: string,
   *   initialCursor?: *,
   *   chunkSize?: number,
   *   timeBudgetMs?: number,
   *   leaseMs?: number,
   *   leaseRenewMs?: number,
   *   resumeDelayMs?: number,
   *   maxChunkAttempts?: number,
   *   force?: boolean,
   *   restartIfDone?: boolean,
   *   onProgress?: function(Object): void
   * }} config
   * @return {{status: string, jobId: string, processed: number, cursor: *, requestId: string, reason?: string}}
   */
  function run(config) {
    validateConfig_(config);

    var jobId = config.jobId;
    var requestId = AppUtils.createRequestId('job');
    var owner = AppUtils.createRequestId('owner');
    var leaseMs = positiveNumber_(config.leaseMs, DEFAULTS.leaseMs);
    var renewMs = positiveNumber_(config.leaseRenewMs, DEFAULTS.leaseRenewMs);
    var timeBudgetMs = positiveNumber_(config.timeBudgetMs, DEFAULTS.timeBudgetMs);
    var chunkSize = positiveNumber_(config.chunkSize, DEFAULTS.chunkSize);
    var maxAttempts = positiveNumber_(config.maxChunkAttempts, DEFAULTS.maxChunkAttempts);
    var resumeDelayMs = positiveNumber_(config.resumeDelayMs, DEFAULTS.resumeDelayMs);

    if (renewMs >= leaseMs) {
      throw AppUtils.createError('CONFIG_INVALID', 'Konfigurasi lease tidak valid.', false);
    }

    var current = readStatus_(jobId);
    if (current && current.status === 'DONE') {
      // Job berulang (mis. harian) perlu mulai dari awal. Job sekali jalan
      // mengembalikan DONE agar tidak memproses ulang tanpa sengaja.
      if (config.force !== true && config.restartIfDone !== true) {
        return result_('DONE', jobId, current, requestId, 'Sudah selesai.');
      }
      current = {};
    }
    if (current && current.status === 'FAILED' && config.force !== true) {
      return result_('FAILED', jobId, current, requestId, 'Job gagal. Reset sebelum mencoba lagi.');
    }

    var lease = acquireLease_(jobId, owner, leaseMs);
    if (!lease.acquired) {
      AppUtils.log('WARN', 'BatchRunner', 'Job sedang dijalankan eksekusi lain.', {
        requestId: requestId,
        jobId: jobId,
      });
      return result_('BUSY', jobId, current || {}, requestId, 'Job sedang berjalan.');
    }

    var state = {
      cursor:
        current && current.cursor !== undefined ? current.cursor : config.initialCursor || null,
      processed: current && typeof current.processed === 'number' ? current.processed : 0,
      chunks: current && typeof current.chunks === 'number' ? current.chunks : 0,
      attempts: current && typeof current.attempts === 'number' ? current.attempts : 0,
      startedAt: current && current.startedAt ? current.startedAt : AppUtils.nowIso(),
    };

    var startedMs = Date.now();
    var lastRenewMs = Date.now();

    safeSaveStatus_(jobId, {
      status: 'RUNNING',
      cursor: state.cursor,
      processed: state.processed,
      chunks: state.chunks,
      attempts: state.attempts,
      startedAt: state.startedAt,
      lastErrorCode: null,
    });

    AppUtils.log('INFO', 'BatchRunner', 'Job dimulai.', {
      requestId: requestId,
      jobId: jobId,
      cursor: state.cursor,
      processed: state.processed,
    });

    try {
      for (;;) {
        if (Date.now() - startedMs >= timeBudgetMs) {
          return pause_(jobId, config, state, requestId, 'TIME_BUDGET', resumeDelayMs, false);
        }

        if (Date.now() - lastRenewMs >= renewMs) {
          if (!renewLease_(jobId, owner, leaseMs)) {
            safeSaveStatus_(jobId, {
              status: 'PAUSED',
              cursor: state.cursor,
              processed: state.processed,
              chunks: state.chunks,
              attempts: state.attempts,
              startedAt: state.startedAt,
              lastErrorCode: 'LEASE_LOST',
            });
            AppUtils.log('WARN', 'BatchRunner', 'Kepemilikan job hilang.', {
              requestId: requestId,
              jobId: jobId,
            });
            return result_('PAUSED', jobId, state, requestId, 'LEASE_LOST');
          }
          lastRenewMs = Date.now();
        }

        var chunk;
        try {
          chunk = config.loadChunk(state.cursor, chunkSize);
          validateChunk_(chunk);
        } catch (err) {
          return handleChunkError_(
            jobId,
            config,
            state,
            requestId,
            err,
            maxAttempts,
            resumeDelayMs,
            'LOAD_FAILED'
          );
        }

        if (!chunk.items.length) {
          return finish_(jobId, state, requestId);
        }

        try {
          config.processChunk(chunk.items);
        } catch (err) {
          return handleChunkError_(
            jobId,
            config,
            state,
            requestId,
            err,
            maxAttempts,
            resumeDelayMs,
            'PROCESS_FAILED'
          );
        }

        state.cursor = chunk.nextCursor;
        state.processed += chunk.items.length;
        state.chunks += 1;
        state.attempts = 0;

        safeSaveStatus_(jobId, {
          status: 'RUNNING',
          cursor: state.cursor,
          processed: state.processed,
          chunks: state.chunks,
          attempts: 0,
          startedAt: state.startedAt,
          lastErrorCode: null,
        });

        if (typeof config.onProgress === 'function') {
          try {
            config.onProgress({
              jobId: jobId,
              cursor: state.cursor,
              processed: state.processed,
              chunks: state.chunks,
            });
          } catch (err) {
            AppUtils.log('WARN', 'BatchRunner', 'onProgress gagal.', {
              requestId: requestId,
              jobId: jobId,
              error: err && err.message,
            });
          }
        }

        if (chunk.hasMore === false) {
          return finish_(jobId, state, requestId);
        }
      }
    } finally {
      releaseLease_(jobId, owner);
    }
  }

  /**
   * @param {string} jobId
   * @return {Object|null}
   */
  function getStatus(jobId) {
    var status = readStatus_(jobId);
    return status || null;
  }

  /**
   * Menghapus status, lease, dan trigger job. Tidak mengubah data bisnis.
   * @param {string} jobId
   * @return {{cleared: boolean}}
   */
  function reset(jobId) {
    if (!isSafeJobId_(jobId)) {
      throw AppUtils.createError('BAD_REQUEST', 'Job ID tidak valid.', false);
    }
    cleanupJobTriggers_(jobId);
    AppUtils.withScriptLock(
      function () {
        var props = PropertiesService.getScriptProperties();
        props.deleteProperty(statusKey_(jobId));
        props.deleteProperty(leaseKey_(jobId));
      },
      { timeoutMs: 5000 }
    );
    AppUtils.log('INFO', 'BatchRunner', 'Job direset.', { jobId: jobId });
    return { cleared: true };
  }

  /**
   * @param {Object} config
   * @return {void}
   * @private
   */
  function validateConfig_(config) {
    if (!config || typeof config !== 'object') {
      throw AppUtils.createError('CONFIG_INVALID', 'Konfigurasi job tidak valid.', false);
    }
    if (!isSafeJobId_(config.jobId)) {
      throw AppUtils.createError('CONFIG_INVALID', 'Job ID tidak valid.', false);
    }
    if (typeof config.loadChunk !== 'function' || typeof config.processChunk !== 'function') {
      throw AppUtils.createError(
        'CONFIG_INVALID',
        'Fungsi loadChunk/processChunk wajib ada.',
        false
      );
    }
    if (!config.resumeHandlerName || typeof config.resumeHandlerName !== 'string') {
      throw AppUtils.createError('CONFIG_INVALID', 'resumeHandlerName wajib diisi.', false);
    }
    if (config.mainHandlerName && config.mainHandlerName === config.resumeHandlerName) {
      throw AppUtils.createError(
        'CONFIG_INVALID',
        'resumeHandlerName harus berbeda dari mainHandlerName.',
        false
      );
    }
    if (config.resumeHandlerName === 'doGet' || config.resumeHandlerName === 'doPost') {
      throw AppUtils.createError(
        'CONFIG_INVALID',
        'resumeHandlerName tidak boleh doGet/doPost.',
        false
      );
    }
  }

  /**
   * @param {*} jobId
   * @return {boolean}
   * @private
   */
  function isSafeJobId_(jobId) {
    return typeof jobId === 'string' && /^[A-Za-z0-9:_-]{1,80}$/.test(jobId);
  }

  /**
   * @param {*} value
   * @param {number} fallback
   * @return {number}
   * @private
   */
  function positiveNumber_(value, fallback) {
    var num = Number(value);
    return isFinite(num) && num > 0 ? num : fallback;
  }

  /**
   * @param {*} chunk
   * @return {void}
   * @private
   */
  function validateChunk_(chunk) {
    if (!chunk || !Array.isArray(chunk.items)) {
      throw AppUtils.createError(
        'CONFIG_INVALID',
        'loadChunk harus mengembalikan items array.',
        false
      );
    }
    if (typeof chunk.hasMore !== 'boolean') {
      throw AppUtils.createError(
        'CONFIG_INVALID',
        'loadChunk harus mengembalikan hasMore boolean.',
        false
      );
    }
  }

  /**
   * @param {string} jobId
   * @param {Object} config
   * @param {Object} state
   * @param {string} requestId
   * @param {*} err
   * @param {number} maxAttempts
   * @param {number} baseDelayMs
   * @param {string} reason
   * @return {Object}
   * @private
   */
  function handleChunkError_(
    jobId,
    config,
    state,
    requestId,
    err,
    maxAttempts,
    baseDelayMs,
    reason
  ) {
    var retryable = !AppUtils.isAppError(err) || err.retryable === true;
    state.attempts += 1;

    AppUtils.log('ERROR', 'BatchRunner', 'Chunk gagal.', {
      requestId: requestId,
      jobId: jobId,
      attempt: state.attempts,
      retryable: retryable,
      code: err && err.code,
      error: err && err.message,
    });

    if (!retryable || state.attempts >= maxAttempts) {
      safeSaveStatus_(jobId, {
        status: 'FAILED',
        cursor: state.cursor,
        processed: state.processed,
        chunks: state.chunks,
        attempts: state.attempts,
        startedAt: state.startedAt,
        lastErrorCode: (err && err.code) || reason,
      });
      cleanupJobTriggers_(jobId);
      return result_('FAILED', jobId, state, requestId, reason);
    }

    var delay = Math.min(baseDelayMs * Math.pow(2, state.attempts - 1), DEFAULTS.maxResumeDelayMs);
    return pause_(jobId, config, state, requestId, (err && err.code) || reason, delay, true);
  }

  /**
   * @param {string} jobId
   * @param {Object} config
   * @param {Object} state
   * @param {string} requestId
   * @param {string} reason
   * @param {number} delayMs
   * @param {boolean} countAttempt
   * @return {Object}
   * @private
   */
  function pause_(jobId, config, state, requestId, reason, delayMs, countAttempt) {
    safeSaveStatus_(jobId, {
      status: 'PAUSED',
      cursor: state.cursor,
      processed: state.processed,
      chunks: state.chunks,
      attempts: state.attempts,
      startedAt: state.startedAt,
      lastErrorCode: countAttempt ? reason : null,
    });

    var scheduled = false;
    try {
      scheduleResume_(jobId, config.resumeHandlerName, delayMs);
      scheduled = true;
    } catch (err) {
      AppUtils.log('ERROR', 'BatchRunner', 'Gagal menjadwalkan resume.', {
        requestId: requestId,
        jobId: jobId,
        error: err && err.message,
      });
    }

    AppUtils.log('INFO', 'BatchRunner', 'Job dijeda.', {
      requestId: requestId,
      jobId: jobId,
      reason: reason,
      cursor: state.cursor,
      processed: state.processed,
      resumeScheduled: scheduled,
    });

    return result_('PAUSED', jobId, state, requestId, reason);
  }

  /**
   * @param {string} jobId
   * @param {Object} state
   * @param {string} requestId
   * @return {Object}
   * @private
   */
  function finish_(jobId, state, requestId) {
    safeSaveStatus_(jobId, {
      status: 'DONE',
      cursor: state.cursor,
      processed: state.processed,
      chunks: state.chunks,
      attempts: 0,
      startedAt: state.startedAt,
      lastErrorCode: null,
    });
    cleanupJobTriggers_(jobId);
    AppUtils.log('INFO', 'BatchRunner', 'Job selesai.', {
      requestId: requestId,
      jobId: jobId,
      processed: state.processed,
      chunks: state.chunks,
    });
    return result_('DONE', jobId, state, requestId, 'Selesai.');
  }

  /**
   * @param {string} status
   * @param {string} jobId
   * @param {Object} data
   * @param {string} requestId
   * @param {string=} reason
   * @return {Object}
   * @private
   */
  function result_(status, jobId, data, requestId, reason) {
    return {
      status: status,
      jobId: jobId,
      processed: data && typeof data.processed === 'number' ? data.processed : 0,
      cursor: data ? data.cursor : null,
      requestId: requestId,
      reason: reason || null,
    };
  }

  /**
   * @param {string} jobId
   * @param {string} owner
   * @param {number} leaseMs
   * @return {{acquired: boolean}}
   * @private
   */
  function acquireLease_(jobId, owner, leaseMs) {
    try {
      return AppUtils.withScriptLock(
        function () {
          var props = PropertiesService.getScriptProperties();
          var key = leaseKey_(jobId);
          var raw = props.getProperty(key);
          var now = Date.now();

          if (raw) {
            var lease = AppUtils.parseJson(raw, null);
            if (lease && lease.owner !== owner && Number(lease.expiresAt) > now) {
              return { acquired: false };
            }
          }

          props.setProperty(key, JSON.stringify({ owner: owner, expiresAt: now + leaseMs }));
          return { acquired: true };
        },
        { timeoutMs: 5000 }
      );
    } catch (err) {
      if (err && err.code === 'LOCK_TIMEOUT') {
        return { acquired: false };
      }
      throw err;
    }
  }

  /**
   * @param {string} jobId
   * @param {string} owner
   * @param {number} leaseMs
   * @return {boolean}
   * @private
   */
  function renewLease_(jobId, owner, leaseMs) {
    try {
      return AppUtils.withScriptLock(
        function () {
          var props = PropertiesService.getScriptProperties();
          var key = leaseKey_(jobId);
          var lease = AppUtils.parseJson(props.getProperty(key) || '', null);
          if (!lease || lease.owner !== owner) return false;
          props.setProperty(key, JSON.stringify({ owner: owner, expiresAt: Date.now() + leaseMs }));
          return true;
        },
        { timeoutMs: 5000 }
      );
    } catch (err) {
      return false;
    }
  }

  /**
   * @param {string} jobId
   * @param {string} owner
   * @return {void}
   * @private
   */
  function releaseLease_(jobId, owner) {
    try {
      AppUtils.withScriptLock(
        function () {
          var props = PropertiesService.getScriptProperties();
          var key = leaseKey_(jobId);
          var lease = AppUtils.parseJson(props.getProperty(key) || '', null);
          if (lease && lease.owner === owner) {
            props.deleteProperty(key);
          }
        },
        { timeoutMs: 5000 }
      );
    } catch (err) {
      // Lease akan kedaluwarsa sendiri.
    }
  }

  /**
   * @param {string} jobId
   * @param {string} resumeHandlerName
   * @param {number} delayMs
   * @return {void}
   * @private
   */
  function scheduleResume_(jobId, resumeHandlerName, delayMs) {
    AppUtils.withScriptLock(
      function () {
        var props = PropertiesService.getScriptProperties();
        var key = triggersKey_(jobId);
        var tracked = AppUtils.parseJson(props.getProperty(key) || '[]', []);
        if (!Array.isArray(tracked)) tracked = [];

        var existing = {};
        ScriptApp.getProjectTriggers().forEach(function (trigger) {
          existing[trigger.getUniqueId()] = trigger;
        });

        var valid = [];
        tracked.forEach(function (id) {
          if (existing[id] && existing[id].getHandlerFunction() === resumeHandlerName) {
            valid.push(id);
          }
        });

        if (valid.length === 0) {
          var trigger = ScriptApp.newTrigger(resumeHandlerName)
            .timeBased()
            .after(Math.max(60000, Number(delayMs) || 60000))
            .create();
          valid.push(trigger.getUniqueId());
        }

        props.setProperty(key, JSON.stringify(valid));
      },
      { timeoutMs: 10000 }
    );
  }

  /**
   * Menghapus hanya trigger yang dilacak untuk job ini.
   * @param {string} jobId
   * @return {void}
   * @private
   */
  function cleanupJobTriggers_(jobId) {
    try {
      AppUtils.withScriptLock(
        function () {
          var props = PropertiesService.getScriptProperties();
          var key = triggersKey_(jobId);
          var tracked = AppUtils.parseJson(props.getProperty(key) || '[]', []);
          if (!Array.isArray(tracked)) tracked = [];

          var existing = {};
          ScriptApp.getProjectTriggers().forEach(function (trigger) {
            existing[trigger.getUniqueId()] = trigger;
          });

          tracked.forEach(function (id) {
            if (existing[id]) {
              try {
                ScriptApp.deleteTrigger(existing[id]);
              } catch (err) {
                // Abaikan; trigger mungkin sudah dihapus.
              }
            }
          });

          props.deleteProperty(key);
        },
        { timeoutMs: 10000 }
      );
    } catch (err) {
      // Best-effort.
    }
  }

  /**
   * @param {string} jobId
   * @return {Object}
   * @private
   */
  function readStatus_(jobId) {
    try {
      var raw = PropertiesService.getScriptProperties().getProperty(statusKey_(jobId));
      return raw ? AppUtils.parseJson(raw, {}) : {};
    } catch (err) {
      return {};
    }
  }

  /**
   * @param {string} jobId
   * @param {Object} patch
   * @return {Object|null}
   * @private
   */
  function safeSaveStatus_(jobId, patch) {
    try {
      return AppUtils.withScriptLock(
        function () {
          var props = PropertiesService.getScriptProperties();
          var key = statusKey_(jobId);
          var current = AppUtils.parseJson(props.getProperty(key) || '{}', {});
          var next = Object.assign({}, current, patch, { updatedAt: AppUtils.nowIso() });
          props.setProperty(key, JSON.stringify(next));
          return next;
        },
        { timeoutMs: 5000 }
      );
    } catch (err) {
      AppUtils.log('ERROR', 'BatchRunner', 'Gagal menyimpan status job.', {
        jobId: jobId,
        error: err && err.message,
      });
      return null;
    }
  }

  /**
   * @param {string} jobId
   * @return {string}
   * @private
   */
  function statusKey_(jobId) {
    return 'batch:status:' + jobId;
  }

  /**
   * @param {string} jobId
   * @return {string}
   * @private
   */
  function leaseKey_(jobId) {
    return 'batch:lease:' + jobId;
  }

  /**
   * @param {string} jobId
   * @return {string}
   * @private
   */
  function triggersKey_(jobId) {
    return 'batch:triggers:' + jobId;
  }

  return {
    run: run,
    getStatus: getStatus,
    reset: reset,
  };
})();
