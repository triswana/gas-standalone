#!/usr/bin/env node
/**
 * audit-gas.mjs
 * Audit statis heuristic untuk proyek Google Apps Script.
 *
 * Penggunaan:
 *   node scripts/audit-gas.mjs .
 *   node scripts/audit-gas.mjs src --json
 *   node scripts/audit-gas.mjs . --strict
 *
 * Exit code 1 jika ada temuan P0, atau P1 saat --strict.
 * Ini bukan pengganti review manual atau test.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const argv = process.argv.slice(2);
const showHelp = argv.includes('--help') || argv.includes('-h');
const asJson = argv.includes('--json');
const strict = argv.includes('--strict');
const targets = argv.filter((arg) => !arg.startsWith('-'));

if (showHelp) {
  console.log(`Usage: node scripts/audit-gas.mjs [path...] [--json] [--strict]`);
  process.exit(0);
}

if (!targets.length) targets.push('.');

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.clasp',
  'dist',
  'build',
  'coverage',
  '.cache',
  '.next',
]);

const SERVICE_NAMES = [
  'SpreadsheetApp',
  'DriveApp',
  'GmailApp',
  'MailApp',
  'CalendarApp',
  'DocumentApp',
  'FormApp',
  'SlidesApp',
  'ScriptApp',
  'PropertiesService',
  'CacheService',
  'LockService',
  'Utilities',
  'UrlFetchApp',
  'ContentService',
  'HtmlService',
  'Session',
  'Logger',
  'Browser',
  'Maps',
  'XmlService',
];

const findings = [];
const seen = new Set();
const files = [];

function addFinding(severity, rule, file, line, message, snippet) {
  const key = `${file}:${line}:${rule}`;
  if (seen.has(key)) return;
  seen.add(key);
  findings.push({
    severity,
    rule,
    file,
    line,
    message,
    snippet: String(snippet || '')
      .trim()
      .slice(0, 200),
  });
}

function walk(target) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return;
  }

  if (stat.isFile()) {
    if (isSupported(target)) files.push(target);
    return;
  }

  if (!stat.isDirectory()) return;

  let entries;
  try {
    entries = fs.readdirSync(target, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(target, entry.name));
    } else if (entry.isFile()) {
      const full = path.join(target, entry.name);
      if (isSupported(full)) files.push(full);
    }
  }
}

function isSupported(file) {
  const base = path.basename(file);
  const ext = path.extname(file).toLowerCase();
  if (ext === '.gs' || ext === '.js' || ext === '.html') return true;
  if (base === 'appsscript.json') return true;
  return false;
}

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function scanSource(file, text) {
  const lines = text.split(/\r?\n/);
  const isHtml = file.toLowerCase().endsWith('.html');

  scanSecrets(file, lines);
  scanUnsafeHtml(file, lines);
  scanTopLevelServices(file, lines);
  scanFetch(file, lines);
  scanPostAuth(file, text);
  scanScriptRun(file, text);
  scanLoops(file, lines);
  scanMisc(file, lines);
}

function scanSecrets(file, lines) {
  const secretRe =
    /\b(api[_-]?key|apikey|secret|client[_-]?secret|token|password|passwd|private[_-]?key)\b\s*[:=]\s*['"]([^'"]{8,})['"]/i;
  const privateKeyRe = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;

  lines.forEach((line, index) => {
    if (privateKeyRe.test(line)) {
      addFinding(
        'P0',
        'private-key-block',
        file,
        index + 1,
        'Private key ditemukan di source.',
        line
      );
    }

    const match = secretRe.exec(line);
    if (!match) return;

    const value = match[2];
    if (/^(YOUR_|REPLACE|CHANGEME|<|\.\.\.|xxx|example|dummy|test)/i.test(value)) return;
    if (/properties|getConfig|process\.env|import\.meta/i.test(line)) return;

    addFinding(
      'P0',
      'secret-hardcoded',
      file,
      index + 1,
      `Kredensial tampak hardcoded (${match[1]}). Gunakan Script Properties.`,
      line
    );
  });
}

function scanUnsafeHtml(file, lines) {
  lines.forEach((line, index) => {
    if (line.includes('<?!=')) {
      addFinding(
        'P0',
        'unsafe-scriptlet',
        file,
        index + 1,
        '<?!= ?> melewati escaping. Gunakan <?= ?> atau data-* + JSON.parse.',
        line
      );
    }

    if (/\.innerHTML\s*=/.test(line)) {
      addFinding(
        'P1',
        'innerhtml',
        file,
        index + 1,
        'innerHTML dengan data dinamis berisiko XSS. Gunakan textContent.',
        line
      );
    }

    if (/insertAdjacentHTML\s*\(/.test(line)) {
      addFinding(
        'P1',
        'insert-adjacent-html',
        file,
        index + 1,
        'insertAdjacentHTML berisiko XSS jika data tidak disanitasi.',
        line
      );
    }
  });
}

function scanTopLevelServices(file, lines) {
  const serviceAlternation = SERVICE_NAMES.join('|');
  const assignmentRe = new RegExp(
    `^(?:var|let|const)\\s+[A-Za-z_$][\\w$]*\\s*=\\s*(?:${serviceAlternation})\\b`
  );
  const callRe = new RegExp(`^(?:${serviceAlternation})\\b`);

  lines.forEach((line, index) => {
    if (assignmentRe.test(line) || callRe.test(line)) {
      addFinding(
        'P0',
        'top-level-service',
        file,
        index + 1,
        'Pemanggilan layanan Google di top-level dapat gagal saat load. Pindahkan ke fungsi lazy.',
        line
      );
    }
  });
}

function scanFetch(file, lines) {
  lines.forEach((line, index) => {
    if (!/UrlFetchApp\.fetch(?:All)?\s*\(/.test(line)) return;

    const windowText = lines.slice(Math.max(0, index - 30), index + 30).join('\n');
    if (!/muteHttpExceptions/.test(windowText)) {
      addFinding(
        'P1',
        'urlfetch-no-mute',
        file,
        index + 1,
        'UrlFetchApp tanpa muteHttpExceptions menyulitkan penanganan status/retry.',
        line
      );
    }
  });
}

function scanPostAuth(file, text) {
  if (!/\bfunction\s+doPost\s*\(/.test(text)) return;
  if (/verifyHmac|hmac|signature|authorization/i.test(text)) return;

  addFinding(
    'P1',
    'do-post-no-auth',
    file,
    1,
    'doPost terdeteksi tanpa verifikasi HMAC/signature. Pastikan endpoint tidak publik tanpa autentikasi.',
    'function doPost'
  );
}

function scanScriptRun(file, text) {
  if (/\.gs$/i.test(file)) return;
  if (!/google\.script\.run/.test(text)) return;
  if (/withFailureHandler/.test(text)) return;

  addFinding(
    'P1',
    'script-run-no-failure',
    file,
    1,
    'google.script.run tanpa withFailureHandler dapat meninggalkan UI tanpa error state.',
    'google.script.run'
  );
}

function scanLoops(file, lines) {
  const discarded = new Set();

  lines.forEach((line, index) => {
    if (!/^\s*(for|while)\s*\(/.test(line)) return;

    const block = extractLoopBlock(lines, index);
    const ioRe = /\.(getValue|setValue|appendRow|getRange)\s*\(/;
    const sleepRe = /Utilities\.sleep\s*\(/;

    for (let i = index; i <= block.end; i++) {
      const current = lines[i];
      if (!current) continue;

      if (ioRe.test(current)) {
        const key = `${file}:${i}:io-in-loop`;
        if (!discarded.has(key)) {
          discarded.add(key);
          addFinding(
            'P1',
            'io-in-loop',
            file,
            i + 1,
            'I/O Spreadsheet di dalam loop. Gunakan getValues/setValues batch atau chunk.',
            current
          );
        }
      }

      if (sleepRe.test(current)) {
        const key = `${file}:${i}:sleep-in-loop`;
        if (!discarded.has(key)) {
          discarded.add(key);
          addFinding(
            'P1',
            'sleep-in-loop',
            file,
            i + 1,
            'Utilities.sleep di dalam loop memblokir eksekusi. Gunakan backoff/trigger.',
            current
          );
        }
      }
    }
  });
}

function extractLoopBlock(lines, startIndex) {
  let depth = 0;
  let seenBrace = false;

  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];
    for (const ch of line) {
      if (ch === '{') {
        depth += 1;
        seenBrace = true;
      } else if (ch === '}') {
        depth -= 1;
      }
    }
    if (seenBrace && depth <= 0) return { end: i };
  }

  return { end: Math.min(lines.length - 1, startIndex + 5) };
}

function scanMisc(file, lines) {
  lines.forEach((line, index) => {
    if (/XFrameOptionsMode\.ALLOWALL/.test(line)) {
      addFinding(
        'P1',
        'xframe-allowall',
        file,
        index + 1,
        'ALLOWALL memungkinkan clickjacking. Gunakan DEFAULT kecuali ada proteksi sendiri.',
        line
      );
    }

    if (/getEffectiveUser\s*\(/.test(line)) {
      addFinding(
        'P1',
        'effective-user',
        file,
        index + 1,
        'getEffectiveUser adalah pemilik/trigger owner, bukan pengguna saat ini. Jangan kirim ke client.',
        line
      );
    }

    if (/getDataRange\(\)\s*\.\s*getValues\(\)/.test(line)) {
      addFinding(
        'P1',
        'get-data-range-all',
        file,
        index + 1,
        'Membaca seluruh sheet bisa boros memori. Baca rentang/kolom yang diperlukan.',
        line
      );
    }

    if (/\beval\s*\(|new\s+Function\s*\(/.test(line)) {
      addFinding(
        'P0',
        'dynamic-code',
        file,
        index + 1,
        'eval/new Function berbahaya dan sulit diamankan. Gunakan allowlist eksplisit.',
        line
      );
    }

    if (/openById\s*\(\s*['"][A-Za-z0-9_-]{10,}['"]\s*\)/.test(line)) {
      addFinding(
        'P2',
        'literal-resource-id',
        file,
        index + 1,
        'ID resource hardcoded. Pindahkan ke Script Properties agar aman antar-lingkungan.',
        line
      );
    }
  });
}

function auditManifest(file) {
  const text = read(file);
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    addFinding('P1', 'manifest-invalid-json', file, 1, 'appsscript.json tidak valid.', '');
    return;
  }

  const scopes = Array.isArray(manifest.oauthScopes) ? manifest.oauthScopes : [];
  scopes.forEach((scope, index) => {
    const valid =
      /^https:\/\/www\.googleapis\.com\/auth\/[A-Za-z0-9._-]+$/.test(scope) ||
      scope === 'https://mail.google.com/' ||
      scope === 'openid' ||
      scope === 'email' ||
      scope === 'profile';
    if (!valid) {
      addFinding(
        'P0',
        'manifest-scope-invalid',
        file,
        index + 1,
        `Scope OAuth tidak valid: ${scope}`,
        scope
      );
    }
  });

  if (manifest.webapp) {
    if (manifest.webapp.access === 'ANYONE_ANONYMOUS') {
      addFinding(
        'P1',
        'manifest-public-anonymous',
        file,
        1,
        'Web app dapat diakses anonymous. Pastikan ada autentikasi aplikasi dan rate limit.',
        'webapp.access = ANYONE_ANONYMOUS'
      );
    }

    if (manifest.webapp.executeAs === 'USER_DEPLOYING') {
      const sourceText = files
        .filter((item) => /\.(gs|html|js)$/i.test(item))
        .map(read)
        .join('\n');
      if (/getActiveUser\s*\(/.test(sourceText)) {
        addFinding(
          'P1',
          'user-deploying-active-user',
          file,
          1,
          'executeAs USER_DEPLOYING membuat getActiveUser().getEmail() kosong. Jangan andalkan email pengguna.',
          'webapp.executeAs = USER_DEPLOYING'
        );
      }
    }
  }

  const sourceText = files
    .filter((item) => /\.(gs|html|js)$/i.test(item))
    .map(read)
    .join('\n');
  if (/UrlFetchApp\.fetch(?:All)?\s*\(/.test(sourceText) && !manifest.urlFetchWhitelist) {
    addFinding(
      'P1',
      'urlfetch-whitelist-missing',
      file,
      1,
      'UrlFetchApp dipakai tanpa urlFetchWhitelist. Batasi domain outbound.',
      'urlFetchWhitelist'
    );
  }
}

for (const target of targets) walk(target);

for (const file of files) {
  if (path.basename(file) === 'appsscript.json') {
    auditManifest(file);
    continue;
  }
  scanSource(file, read(file));
}

const order = { P0: 0, P1: 1, P2: 2 };
findings.sort((a, b) => {
  if (order[a.severity] !== order[b.severity]) return order[a.severity] - order[b.severity];
  if (a.file !== b.file) return a.file.localeCompare(b.file);
  return a.line - b.line;
});

const summary = {
  files: files.length,
  P0: findings.filter((f) => f.severity === 'P0').length,
  P1: findings.filter((f) => f.severity === 'P1').length,
  P2: findings.filter((f) => f.severity === 'P2').length,
};

if (asJson) {
  console.log(JSON.stringify({ summary, findings }, null, 2));
} else {
  console.log(`GAS audit — ${summary.files} file diperiksa`);
  console.log('');

  if (!findings.length) {
    console.log('Tidak ada temuan.');
  } else {
    for (const item of findings) {
      console.log(`${item.severity}  ${item.rule}  ${item.file}:${item.line}`);
      console.log(`    ${item.message}`);
      if (item.snippet) console.log(`    > ${item.snippet}`);
      console.log('');
    }
  }

  console.log(`Ringkasan: ${summary.P0} P0, ${summary.P1} P1, ${summary.P2} P2`);
}

if (summary.P0 > 0 || (strict && summary.P1 > 0)) {
  process.exit(1);
}
