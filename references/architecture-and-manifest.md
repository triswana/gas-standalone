# Architecture, Manifest & Refactoring

---

## 1. Standalone vs Bound

| Aspek | Standalone | Bound |
|---|---|---|
| File | Project terpisah di Drive | Menempel pada Docs/Sheets/Slides/Forms |
| Scope spreadsheet | `spreadsheets`/`.readonly` + `openById` | Bisa `spreadsheets.currentonly` |
| Trigger `onOpen`/`onEdit` | Tidak ada container | Tersedia |
| Distribusi | Web app/add-on/API | add-on/menu |
| Cocok untuk | Automasi lintas file, web app | UI di dalam dokumen |

Jangan menganggap bound script otomatis lebih aman; scope dan akses tetap harus diatur.

---

## 2. Struktur Proyek yang Disarankan

```text
project/
├── appsscript.json
├── .clasp.json            # boleh di-commit (hanya scriptId/rootDir)
├── .claspignore
├── .gitignore
├── package.json
├── eslint.config.mjs
├── .prettierrc
├── src/
│   ├── Code.gs            # entry point tipis
│   ├── config/Config.gs   # baca & validasi konfigurasi
│   ├── core/AppUtils.gs   # logger, lock, response, sanitizer
│   ├── jobs/BatchRunner.gs
│   ├── services/
│   │   ├── InvoiceService.gs
│   │   └── SheetRepository.gs
│   └── web/
│       └── Index.html
├── tests/
│   ├── unit/
│   └── mocks/
└── scripts/
    └── audit-gas.mjs
```

Catatan:
- `clasp` mempertahankan struktur folder.
- File `.gs` dan `.html` diunggah; file test/Node tidak perlu diunggah (lihat `.claspignore`).
- Jangan menaruh secret di repo.
- Pisahkan environment dengan project Apps Script dan spreadsheet berbeda.

---

## 3. Namespace & Global Scope

Semua file `.gs` berbagi satu global scope.

**Pola namespace:**

```js
const InvoiceService = (function () {
  function calculateTotal_(items) {
    return items.reduce(function (sum, item) {
      return sum + Number(item.price) * Number(item.qty);
    }, 0);
  }

  return {
    calculateTotal: function (items) {
      if (!Array.isArray(items)) {
        throw AppUtils.createError('BAD_REQUEST', 'Items tidak valid.', false);
      }
      return calculateTotal_(items);
    },
  };
})();
```

Aturan:
- Hanya deklarasi fungsi/objek di top-level; jangan panggil layanan Google di top-level.
- Gunakan lazy getter untuk config.
- Fungsi internal berakhiran `_`.
- Method object tidak terlihat oleh `google.script.run`; sediakan wrapper top-level tipis jika perlu.
- Hindari nama global generik (`data`, `config`, `utils`).
- Jangan mengandalkan urutan muat file; jangan panggil fungsi file lain saat inisialisasi top-level.

**Top-level yang dilarang:**

```js
// SALAH
const sheet = SpreadsheetApp.openById('...').getSheetByName('Data');
const API_KEY = '...';
```

**Benar:**

```js
function getConfig_() {
  return {
    spreadsheetId: AppUtils.getConfig('SPREADSHEET_ID', { required: true }),
  };
}
```

---

## 4. Manifest `appsscript.json`

Contoh minimal untuk web app standalone yang membaca/menulis spreadsheet, memanggil API, dan membuat trigger:

```json
{
  "timeZone": "Asia/Jakarta",
  "dependencies": {},
  "exceptionLogging": "STACKDRIVER",
  "runtimeVersion": "V8",
  "oauthScopes": [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp",
    "https://www.googleapis.com/auth/userinfo.email"
  ],
  "urlFetchWhitelist": [
    "https://api.example.com/"
  ],
  "webapp": {
    "executeAs": "USER_ACCESSING",
    "access": "DOMAIN"
  }
}
```

### Field penting

| Field | Nilai | Catatan |
|---|---|---|
| `timeZone` | ZoneId, mis. `Asia/Jakarta` | Bisa beda dengan timezone spreadsheet |
| `runtimeVersion` | `V8` | Wajib untuk sintaks modern |
| `exceptionLogging` | `STACKDRIVER`/`NONE` | Stackdriver = Cloud Logging |
| `oauthScopes` | array URL scope | Harus valid; lihat referensi keamanan |
| `urlFetchWhitelist` | array prefix HTTPS | Membatasi outbound |
| `webapp.executeAs` | `USER_DEPLOYING`/`USER_ACCESSING` | Menentukan identitas |
| `webapp.access` | `MYSELF`/`DOMAIN`/`ANYONE`/`ANYONE_ANONYMOUS` | Menentukan siapa bisa akses |
| `dependencies` | object | Advanced services/libraries |
| `executionApi` | object | Jika memakai Execution API |
| `addOns` | object | Jika add-on |

### Scope: auto vs explicit

- Script internal: auto-detect sering cukup.
- Web app/add-on/published app: explicit least privilege disarankan.
- Jika explicit, **semua** scope yang dipakai harus ada; yang kurang = error otorisasi.
- Jangan menyalin scope dari contoh tanpa menyesuaikan.
- Setelah mengubah scope, lakukan re-consent dan uji deployment baru.

### `urlFetchWhitelist`

- Jika diset, semua `UrlFetchApp.fetch` harus cocok dengan prefix.
- Ini bukan pengganti validasi URL; tetap validasi input.
- Bisa memblokir integrasi yang sah jika kurang lengkap; uji di `/dev`.

---

## 5. clasp Workflow

### Instalasi

```bash
npm install -g @google/clasp
clasp login
```

Aktifkan Apps Script API di `script.google.com/home/usersettings`.

### Membuat / clone

```bash
clasp create --type standalone --title "My GAS App"
# atau
clasp clone <SCRIPT_ID>
```

### Push / pull

```bash
clasp pull
clasp push
```

### Version & deploy

```bash
clasp version "v1.0.0"
clasp deploy --version <N> --description "prod v1.0.0"
clasp deployments
clasp redeploy <DEPLOYMENT_ID> <VERSION> "rollback"
```

### File yang tidak boleh di-commit

- `.clasprc.json` (refresh token/OAuth credential) — **wajib** di-ignore.
- `node_modules`
- file secret/env (`.env`, kunci privat, service account JSON)

`.clasp.json` **boleh di-commit**: isinya hanya `scriptId` dan `rootDir`, bukan kredensial. Commit memudahkan tim/CI menargetkan script yang sama. Jika kebijakan organisasi menganggap script ID sensitif, tambahkan `.clasp.json` ke `.gitignore` secara eksplisit; jangan pernah mengandalkan itu sebagai pengganti pengamanan `.clasprc.json`.

### `.claspignore` contoh

```gitignore
**/**
!appsscript.json
!src/**/*.gs
!src/**/*.html
!src/**/*.js
```

Sesuaikan; `clasp` mengunggah file yang tidak di-ignore.

### CI/CD

- Simpan `.clasprc.json` sebagai secret di CI.
- Jalankan lint/test sebelum push.
- Gunakan project terpisah untuk dev/staging/prod.
- Jangan edit manual di editor setelah repo menjadi sumber kebenaran.

---

## 6. Kontrak Data

### 6.1 ApiResponse

```js
/**
 * @typedef {Object} ApiError
 * @property {string} code
 * @property {string} message
 * @property {boolean} retryable
 */

/**
 * @typedef {Object} ApiResponse
 * @property {boolean} success
 * @property {any|null} data
 * @property {ApiError|null} error
 * @property {{requestId: string, timestamp: string}} meta
 */
```

### 6.2 Error code

Gunakan kode stabil, mis.:
- `BAD_REQUEST`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`
- `CONFLICT`, `RATE_LIMITED`, `LOCK_TIMEOUT`
- `CONFIG_MISSING`, `UPSTREAM_ERROR`, `INTERNAL`

Pesan publik aman; detail internal hanya di log.

### 6.3 Pagination

Untuk daftar besar:

```js
{
  success: true,
  data: {
    items: [...],
    nextCursor: "2026-12-05T10:00:00Z:123",
    hasMore: true
  },
  error: null,
  meta: { requestId: "...", timestamp: "..." }
}
```

Jangan mengirim seluruh dataset jika UI hanya butuh halaman.

### 6.4 Versioning

- Tambahkan `apiVersion` pada kontrak jika ada client eksternal.
- Jangan mengubah shape tanpa versi/migrasi.
- Pertahankan wrapper lama selama transisi.

### 6.5 Serialisasi

- `Date` → ISO string.
- `undefined` → `null` atau hilangkan.
- `BigInt` → string.
- `RegExp` → string.
- `Error` → `{name, message}` (tanpa stack ke client).
- Circular → tolak/`[Circular]`.
- Batasi depth dan ukuran.

---

## 7. Refactor Protocol (Strangler Fig)

### 7.1 Prinsip

- Jangan menulis ulang seluruh file sekaligus.
- Pertahankan kontrak publik.
- Satu modul per langkah.
- Setiap langkah bisa diverifikasi dan di-rollback.

### 7.2 Langkah

1. **Inventory entry point**
   - `doGet`, `doPost`
   - `onOpen`, `onEdit`, `onFormSubmit`, trigger terjadwal
   - semua target `google.script.run.<fn>`
   - fungsi yang dipanggil dari library/API eksternal
   - variabel global yang dibagikan

2. **Baseline behavior**
   - Catat input/output contoh.
   - Catat efek samping (baris sheet, email, file).
   - Buat characterization test jika memungkinkan.
   - Simpan versi/deployment saat ini.

3. **Buat wrapper**
   - Pertahankan nama fungsi lama.
   - Isi wrapper memanggil modul baru.
   - Jangan ubah return shape.

4. **Ekstraksi bertahap**
   - Pindahkan logika murni ke namespace.
   - Tambahkan `_` untuk helper.
   - Ganti I/O loop dengan batch.
   - Tambahkan lock/idempotensi jika perlu.

5. **Verifikasi**
   - `node --check`, lint, audit.
   - Test di `/dev` dengan data uji.
   - Bandingkan output baseline.
   - Uji trigger dan `google.script.run`.

6. **Deploy & monitor**
   - `clasp version` + deploy.
   - Pantau error/durasi.
   - Rollback jika ada regresi.

### 7.3 Larangan

- Mengganti nama fungsi publik tanpa persetujuan.
- Mengubah payload/return shape tanpa memperbarui semua pemanggil.
- Memindahkan inisialisasi ke top-level.
- Menghapus trigger tanpa tahu pemiliknya.
- Mengubah business rules saat refactor struktur.
- Menambah scope tanpa re-consent.

### 7.4 Perubahan yang memerlukan langkah manual

- Nama fungsi trigger berubah → update trigger di dashboard/clasp.
- Scope berubah → re-consent, deployment baru.
- Config key baru → isi Script Properties sebelum deploy.
- Spreadsheet ID/tab berubah → migrasi data.
- Deployment access berubah → komunikasi ke pengguna.

---

## 8. Logging & Error Architecture

- Satu modul `AppUtils` untuk log, error, response.
- `requestId` dibuat di entry point, diteruskan ke service.
- Error bisnis memakai `AppError` dengan `code`, `message` publik, `retryable`.
- Error tak terduga → `INTERNAL`, pesan generik, log detail.
- Jangan log body mentah/secret/PII.
- Cloud Logging utama; sheet log opsional.
- Audit trail terpisah dari log debug.

---

## 9. Config Architecture

- Semua config di Script Properties.
- Validasi saat pertama dipakai (lazy), bukan top-level.
- Daftar key didokumentasikan di README/runbook.
- Bedakan config per environment.
- Jangan simpan config sensitif di Sheet.
- Untuk config kompleks, simpan JSON kecil (<9 KB) dan validasi schema.

---

## 10. Dokumentasi yang Wajib Ada

- README: tujuan, entry point, cara deploy, cara test.
- Daftar config key + contoh (tanpa nilai secret).
- Daftar scope + alasan.
- Data flow dan klasifikasi data.
- Runbook: error umum, cara rollback, kontak.
- Retensi dan penghapusan data.
- Changelog/versi.

---

## 11. Checklist Arsitektur

- [ ] Standalone/bound dipilih dengan alasan.
- [ ] Struktur folder jelas.
- [ ] Namespace dan `_` konsisten.
- [ ] Tidak ada top-level service call.
- [ ] Manifest valid; scope minimal.
- [ ] `urlFetchWhitelist` jika outbound.
- [ ] Kontrak data/error stabil.
- [ ] Config tervalidasi.
- [ ] Refactor punya baseline/wrapper/rollback.
- [ ] Dokumentasi dan runbook ada.
