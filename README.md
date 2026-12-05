# Google Apps Script Standalone Engineer

Skill OpenCode untuk membangun, mengaudit, dan merefactor Google Apps Script (GAS) standalone secara akurat, aman, dan siap produksi.

Isi utama:

- `SKILL.md` — aturan keras, alur kerja, dan router referensi.
- `references/` — panduan mendalam: keputusan, keamanan/kepatuhan, performa/kuota, arsitektur/manifest, testing/rilis, UX/aksesibilitas, checklist.
- `assets/` — kode dan konfigurasi siap salin.
- `examples/` — webhook dan batch sync yang bisa dijalankan.
- `scripts/audit-gas.mjs` — audit statis anti-pattern.

**Prinsip minimal change (dari praktik _lazy senior dev_):** sebelum menulis kode baru, pilih rung pertama dari ladder (perlu ada? → codebase → stdlib → dependency → one-liner → minimum); ambil opsi pertama yang _fully works_. Jangan menambah boilerplate/flexibility/opsional tanpa kebutuhan. _Never cut_: validation, error handling anti data loss, security, accessibility, kalibrasi, atau permintaan user.

> Ini panduan teknis, bukan nasihat hukum. Untuk data pribadi/sensitif, libatkan legal/DPO dan security review.

---

## 1. Instalasi Skill

### Global (semua project)

Windows:

```powershell
$dest = "$env:USERPROFILE\.config\opencode\skills\gas-standalone"
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item -Recurse -Force "gas-standalone\*" $dest
```

Linux/macOS:

```bash
dest=~/.config/opencode/skills/gas-standalone
mkdir -p "$dest"
cp -R gas-standalone/. "$dest"/
```

### Per project

```powershell
$dest = ".opencode\skills\gas-standalone"
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item -Recurse -Force "gas-standalone\*" $dest
```

Struktur yang benar:

```text
.opencode/skills/gas-standalone/SKILL.md
.opencode/skills/gas-standalone/references/...
.opencode/skills/gas-standalone/assets/...
```

`SKILL.md` harus berada tepat di dalam folder skill.

---

## 2. Instalasi Command (Opsional)

Command OpenCode harus berada di folder command, bukan di root skill.

```powershell
New-Item -ItemType Directory -Force ".opencode\commands" | Out-Null
Copy-Item "gas-standalone\assets\commands\*.md" ".opencode\commands\"
```

Atau global:

```powershell
$dest = "$env:USERPROFILE\.config\opencode\commands"
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item "gas-standalone\assets\commands\*.md" $dest
```

Command yang tersedia:

| Command         | Fungsi                                                |
| --------------- | ----------------------------------------------------- |
| `/gas-new`      | Bangun modul GAS baru (BUILD)                         |
| `/gas-check`    | Audit tanpa mengubah kode (AUDIT)                     |
| `/gas-refactor` | Refactor bertahap dengan baseline/rollback (REFACTOR) |

Gunakan `$ARGUMENTS`, mis.:

```text
/gas-check src/Code.gs src/Webhook.gs
/gas-new web app internal untuk input tiket dengan Google Sheets
```

---

## 3. Memulai Project dari Aset

Salin aset ke root project GAS Anda:

```powershell
Copy-Item "gas-standalone\assets\AppUtils.gs" .
Copy-Item "gas-standalone\assets\BatchRunner.gs" .
Copy-Item "gas-standalone\assets\Code.gs" .
Copy-Item "gas-standalone\assets\Index.html" .
Copy-Item "gas-standalone\assets\appsscript.json" .
Copy-Item "gas-standalone\assets\package.json" .
Copy-Item "gas-standalone\assets\eslint.config.mjs" .
Copy-Item "gas-standalone\assets\.prettierrc" .
Copy-Item "gas-standalone\assets\.claspignore" .
Copy-Item "gas-standalone\assets\.gitignore" .
New-Item -ItemType Directory -Force "scripts" | Out-Null
Copy-Item "gas-standalone\scripts\audit-gas.mjs" "scripts\audit-gas.mjs"
```

Lalu:

```bash
npm install
npx clasp login
npx clasp create --type standalone --title "My GAS App"
npx clasp push
```

Jika `clasp create` menimpa `appsscript.json` dengan manifest default, salin ulang `gas-standalone\assets\appsscript.json` (dan sesuaikan scope) sebelum `clasp push`.

Aktifkan Apps Script API di `https://script.google.com/home/usersettings` sebelum `clasp`.

---

## 4. Konfigurasi Script Properties

Isi lewat **Project Settings → Script Properties** atau `clasp`.

| Key                     | Wajib               | Contoh            | Catatan             |
| ----------------------- | ------------------- | ----------------- | ------------------- |
| `SPREADSHEET_ID`        | Ya (contoh web app) | `1AbC...`         | Spreadsheet data    |
| `SHEET_NAME`            | Tidak               | `Notes`           | Default `Notes`     |
| `ALLOWED_DOMAIN`        | Tidak               | `example.com`     | Batasi domain       |
| `ALLOWED_EMAILS`        | Tidak               | `a@x.com,b@x.com` | Allowlist eksplisit |
| `APP_NAME`              | Tidak               | `Catatan Tim`     | Judul UI            |
| `APP_VERSION`           | Tidak               | `1.0.0`           | Footer/versioning   |
| `WEBHOOK_SECRET`        | Ya (webhook)        | random 32+ byte   | Jangan commit       |
| `LOG_SPREADSHEET_ID`    | Tidak               | `1DeF...`         | Log sheet terpisah  |
| `LOG_SHEET_NAME`        | Tidak               | `Logs`            | Default `Logs`      |
| `SOURCE_SPREADSHEET_ID` | Ya (batch)          | `1Ghi...`         | Sumber sync         |
| `SOURCE_SHEET_NAME`     | Ya (batch)          | `Source`          | Sumber sync         |
| `TARGET_SPREADSHEET_ID` | Ya (batch)          | `1Jkl...`         | Target sync         |
| `TARGET_SHEET_NAME`     | Ya (batch)          | `Target`          | Target sync         |

Jangan menaruh secret di `appsscript.json`, `.gs`, `.html`, spreadsheet, atau repo.

---

## 5. Verifikasi

```bash
npm run check
npm run lint
npm run format:check
npm run audit
npm run verify
```

`npm run check` memakai `node --check < file.gs` karena Node 24 tidak mengenali ekstensi `.gs` secara langsung.

Di PowerShell:

```powershell
Get-Content -Raw Code.gs | node --check
node scripts/audit-gas.mjs .
```

Audit statis bersifat heuristic. Ia tidak menggantikan review manual, test, atau uji di deployment `/dev`.

---

## 6. Deployment dan Rollback

```bash
npx clasp version "v1.0.0"
npx clasp deploy --version 1 --description "prod v1.0.0"
npx clasp deployments
npx clasp redeploy <DEPLOYMENT_ID> <VERSION_SEBELUMNYA> "rollback"
```

- Gunakan project Apps Script dan spreadsheet terpisah untuk dev/staging/prod.
- Uji di deployment `/dev`, bukan produksi.
- Catat deployment ID dan versi.
- Siapkan rollback sebelum mengubah scope, trigger, atau data.

---

## 7. Catatan Keamanan Penting

- `appsscript.json` contoh menyertakan `script.external_request` dan `urlFetchWhitelist` placeholder `https://api.example.com/` karena `AppUtils.fetchWithRetry` tersedia. Ganti domainnya, atau hapus scope + whitelist jika tidak ada outbound request.
- Contoh web app memakai `executeAs: USER_ACCESSING` dan `access: DOMAIN`. Sesuaikan; `USER_DEPLOYING` membuat `getActiveUser().getEmail()` kosong.
- Setiap fungsi top-level tanpa suffix `_` adalah API jika project di-deploy sebagai web app. Cek otorisasi di server.
- `<?= ?>` melakukan contextual escaping. Jangan memakai `<?!= ?>` untuk data tidak tepercaya.
- Webhook GAS tidak bisa menetapkan status code/header arbitrer. Signature dikirim di body; gunakan proxy jika butuh kontrol HTTP penuh.
- Log tidak boleh memuat secret/PII/body mentah.
- Tetapkan retensi dan hapus data yang tidak diperlukan.

---

## 8. Contoh

### Webhook

`examples/webhook/Code.gs`

- HMAC-SHA256 atas `timestamp + "." + eventId + "." + payload`.
- Timestamp window ±5 menit.
- Cache-based replay/idempotency.
- Body limit dan allowlist event.
- Respons selalu JSON; kegagalan aplikasi memakai `{ok:false}`.

Ganti `processEvent_` dengan logika bisnis yang **idempoten**. Untuk jaminan idempotensi lebih kuat dari cache, gunakan sheet dengan unique event ID atau penyimpanan eksternal.

### Batch Sync

`examples/batch-sync/Code.gs`

- Chunk 500 baris, budget 240 detik.
- Cursor disimpan per chunk.
- Lease mencegah dua runner memproses job yang sama.
- Trigger resume terpisah: `resumeDailySheetSync`.
- Idempotensi berdasarkan ID target (append-only: ID yang sudah ada dilewati).
- `runDailySheetSync` memakai `restartIfDone` agar job harian mulai lagi setelah `DONE`; `resumeDailySheetSync` melanjutkan cursor.
- `SpreadsheetApp.flush()` sebelum lock dilepas.

Contoh ini **tidak** memperbarui baris yang sudah ada. Jika butuh upsert, tambahkan update per chunk dengan kolom versi/`UpdatedAt` dan uji penulis konkuren.

Buat trigger harian untuk `runDailySheetSync` lewat editor atau `ScriptApp`; jangan membuat trigger untuk `resumeDailySheetSync` secara manual (dibuat otomatis saat pause).

---

## 9. Migrasi dari Skill Lama

Skill ini menggantikan:

- `gas-standalone-architect`
- `gas-refactor-auditor`

Skill lama tidak dihapus otomatis. Setelah memverifikasi skill baru:

1. Nonaktifkan/rename folder skill lama.
2. Pindahkan command lama ke `.opencode/commands/` jika masih dipakai.
3. Perbarui referensi internal tim.

Lihat `docs/audit-existing-skills.md` untuk temuan dan alasan konsolidasi.

---

## 10. Batasan yang Disengaja

- Tidak ada klaim "100% aman". Keamanan bergantung pada konfigurasi, data, dan operasi Anda.
- Tidak ada jaminan kuota; angka dapat berubah. Verifikasi dokumentasi resmi sebelum kapasitas besar.
- Audit statis tidak memahami semantik penuh; selalu review manual.
- Contoh bukan produk final. Sesuaikan auth, data contract, retensi, dan UX.
