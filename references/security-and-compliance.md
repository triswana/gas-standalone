# Security & Compliance

> Dokumen ini panduan teknis, **bukan nasihat hukum**. Untuk data pribadi, kesehatan, keuangan, anak, atau yurisdiksi tertentu, libatkan legal/DPO dan security review.

---

## 1. Threat Model Ringkas

Sebelum coding, isi tabel ini:

| Aset | Contoh | Dampak jika bocor/berubah |
|---|---|---|
| Kredensial | API key, webhook secret, OAuth token | Akses tidak sah, biaya, kebocoran data |
| Data pribadi | Email, telepon, NIK, alamat, IP | Pelanggaran privasi/hukum |
| Data bisnis | Harga, invoice, stok, kontrak | Kerugian finansial/reputasi |
| Integritas | Status pembayaran, stok, tiket | Keputusan salah, duplikasi |
| Ketersediaan | Trigger, kuota, deployment | Layanan berhenti |

Aktor: pemilik, pengguna domain, publik/anonymous, sistem eksternal, insider, penyerang.

Entry point: `doGet`, `doPost`, trigger, `google.script.run`, `clasp`, editor, API eksternal.

Ancaman umum:
- Broken access control (client memanggil fungsi admin).
- XSS/template injection.
- Webhook spoofing/replay.
- Secret leakage di log/repo/HTML.
- PII leakage ke log, URL, error, sheet bersama.
- SSRF/outbound ke URL berbahaya.
- Race condition/lost update.
- Denial of service/kuota.

---

## 2. Secrets Management

**Aturan:**
- Secret hanya di `PropertiesService.getScriptProperties()` (atau Secret Manager via layanan lain).
- Jangan pernah menaruh secret di `.gs`, `.html`, `appsscript.json`, repo, issue, screenshot, atau log.
- Jangan mengirim secret/OAuth token ke client.
- Rotasi secret secara berkala dan setelah insiden.
- Bedakan secret per environment (dev/staging/prod).
- Batasi akses editor project; semua editor bisa melihat kode dan properties.

**Pola config:**

```js
const cfg = AppUtils.getConfig('WEBHOOK_SECRET', { required: true });
```

Tangani key yang hilang dengan pesan publik generik, dan log key (bukan value):

```js
throw AppUtils.createError(
  'CONFIG_MISSING',
  'Konfigurasi server belum lengkap. Hubungi administrator.',
  false
);
```

**Yang sering bocor:**
- `console.log(payload)` yang berisi token.
- URL dengan `?token=...` yang tercatat di log/proxy.
- Error mentah yang memuat header/body.
- Spreadsheet log yang dibagikan ke pengguna.
- `clasp` credentials (`.clasprc.json`) yang ter-commit.

---

## 3. OAuth & Scopes

### 3.1 Prinsip

- Gunakan scope paling sempit yang cukup.
- Scope eksplisit hanya jika perlu (web app/add-on/published app); untuk script internal, auto-detect sering cukup.
- Jika menetapkan `oauthScopes`, **semua** scope yang dipakai harus ada; yang kurang menyebabkan error otorisasi.
- Setelah mengubah scope, pengguna harus re-consent; deployment mungkin perlu versi baru.
- Aplikasi publik dengan sensitive/restricted scope perlu verifikasi OAuth dan kepatuhan Google API Services User Data Policy.

### 3.2 Scope valid (contoh)

| Scope | Akses | Kapan dipakai |
|---|---|---|
| `https://www.googleapis.com/auth/spreadsheets.currentonly` | Spreadsheet aktif saja | Bound script |
| `https://www.googleapis.com/auth/spreadsheets.readonly` | Baca spreadsheet | Laporan/read-only |
| `https://www.googleapis.com/auth/spreadsheets` | Baca/tulis spreadsheet | Standalone yang membuka by ID |
| `https://www.googleapis.com/auth/drive.file` | File dibuat/dibuka aplikasi | Membuat/mengelola file milik app |
| `https://www.googleapis.com/auth/drive.readonly` | Baca semua Drive | Hindari jika bisa |
| `https://www.googleapis.com/auth/drive` | Penuh Drive | Hindari; sangat luas |
| `https://www.googleapis.com/auth/script.external_request` | `UrlFetchApp` | Panggilan HTTP |
| `https://www.googleapis.com/auth/script.scriptapp` | Trigger | Membuat/mengelola trigger |
| `https://www.googleapis.com/auth/userinfo.email` | Email pengguna | `Session.getActiveUser().getEmail()` |
| `https://mail.google.com/` | Gmail penuh | Restricted; hindari |
| `https://www.googleapis.com/auth/gmail.send` | Kirim email | Notifikasi |
| `https://www.googleapis.com/auth/calendar` | Calendar | Integrasi kalender |
| `https://www.googleapis.com/auth/script.container.ui` | UI container | Bound UI |

**Tidak valid:** `https://googleapis.com`, `.../auth/drive` tanpa host lengkap, atau scope yang dikarang.

**Catatan `drive.file`:** hanya memberi akses ke file yang dibuat/dibuka oleh aplikasi (mis. via Google Picker). Tidak otomatis memberi akses ke semua file Drive.

**Catatan `spreadsheets.currentonly`:** hanya untuk script bound ke spreadsheet; standalone yang `openById` memerlukan scope `spreadsheets`/`.readonly`.

### 3.3 Granular consent

Pengguna dapat menolak sebagian scope. Script harus:
- Mengecek `ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL)` jika fitur opsional.
- Memanggil `ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, [...])` untuk fitur yang wajib; ini bekerja di surface yang mendukung granular consent (mis. IDE), dan mengakhiri eksekusi dengan prompt izin.
- Memberi pesan yang jelas jika izin kurang.
- Tidak crash tanpa penjelasan.

Trigger tidak bisa meminta izin saat berjalan; pastikan scope sudah diberikan saat instalasi.

### 3.4 Verifikasi OAuth (aplikasi publik)

- Gunakan scope seminimal mungkin.
- Sediakan privacy policy dan homepage.
- Jelaskan penggunaan data.
- Jangan menjual/membagikan data pengguna untuk iklan.
- Batasi akses manusia ke data.
- Siapkan proses verifikasi; restricted scope bisa memerlukan security assessment.
- Untuk internal domain, admin mungkin perlu allowlist/consent.

---

## 4. Web App: Auth & Access

| `executeAs` | `access` | Siapa yang bisa akses | Identitas |
|---|---|---|---|
| `USER_DEPLOYING` | `MYSELF` | Pemilik | Tidak ada |
| `USER_DEPLOYING` | `DOMAIN` | Domain | Terbatas |
| `USER_DEPLOYING` | `ANYONE_ANONYMOUS` | Publik | Tidak ada |
| `USER_ACCESSING` | `DOMAIN` | Domain | Ya |
| `USER_ACCESSING` | `ANYONE` | Google account | Ya |

**Fakta penting:**
- `getActiveUser().getEmail()` kosong saat `USER_DEPLOYING`.
- `getEffectiveUser()` = pemilik/trigger owner; jangan tampilkan ke client.
- `ANYONE_ANONYMOUS` + `USER_DEPLOYING` = publik tanpa identitas; butuh auth aplikasi.
- Jangan gunakan `ALLOWALL` untuk `XFrameOptionsMode` kecuali Anda punya proteksi clickjacking sendiri.

**Pola aman:**

```js
function getViewer_() {
  let email = null;
  try {
    email = Session.getActiveUser().getEmail() || null;
  } catch (err) {
    // Scope tidak tersedia / bukan konteks pengguna.
  }
  return { email: email };
}
```

Jangan pernah:

```js
// SALAH: membocorkan email pemilik ke pengguna lain
return { email: Session.getEffectiveUser().getEmail() };
```

---

## 5. Authorization (Server-Side)

Setiap fungsi top-level tanpa suffix `_` adalah API yang bisa dipanggil dari client. Fungsi dengan `_`, method object, dan fungsi library tidak terlihat oleh `google.script.run`, tetapi **jangan** menganggap itu otorisasi.

**Wajib:**
- Allowlist aksi, bukan `eval`/dynamic dispatch.
- Cek role dan kepemilikan objek di server.
- Jangan percaya `userId`, `role`, `tenantId`, atau `price` dari client.
- Untuk multi-tenant, filter data berdasarkan tenant yang terautentikasi.
- Untuk aksi admin, cek allowlist email/role dari Script Properties, bukan dari client.
- Catat audit trail untuk aksi sensitif (siapa, kapan, apa, hasil).

**Pola:**

```js
function assertCanEdit_(recordId) {
  const user = Session.getActiveUser().getEmail();
  if (!user) throw AppUtils.createError('UNAUTHENTICATED', 'Sesi tidak dikenali.', false);
  const record = RecordService.get(recordId);
  if (!record) throw AppUtils.createError('NOT_FOUND', 'Data tidak ditemukan.', false);
  if (record.ownerEmail !== user) {
    throw AppUtils.createError('FORBIDDEN', 'Anda tidak berhak mengubah data ini.', false);
  }
}
```

**Jangan** mengandalkan menyembunyikan tombol di UI. Penyerang bisa memanggil fungsi langsung.

---

## 6. XSS & Template Injection

### 6.1 Scriptlet

| Sintaks | Perilaku | Gunakan untuk |
|---|---|---|
| `<?= expr ?>` | Contextual escaping (HTML/attribute/JS) | Semua output dinamis |
| `<?!= expr ?>` | Tanpa escaping | Hanya HTML/JS tepercaya yang sengaja disuntikkan |

**Jangan** memakai `<?!= ?>` untuk data pengguna, isi sheet, parameter URL, atau respons API.

### 6.2 JSON aman

**Pola yang disarankan:** taruh JSON di atribut `data-*`, lalu parse di client.

```html
<div id="app" data-bootstrap="<?= bootstrapJson ?>"></div>
<script>
  const app = document.getElementById('app');
  const bootstrap = JSON.parse(app.dataset.bootstrap || '{}');
</script>
```

`<?= ?>` melakukan contextual escaping untuk atribut HTML. `dataset` mengembalikan nilai yang sudah di-decode.

**Alternatif:** escape manual sebelum `<?!= ?>`:

```js
function jsonForScript_(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
```

Namun pola `data-*` lebih sulit salah.

### 6.3 DOM

- Gunakan `textContent` untuk teks.
- Gunakan `setAttribute` dengan validasi untuk atribut.
- Hindari `innerHTML` dengan data tidak tepercaya.
- Untuk HTML yang memang perlu, sanitasi dengan library tepercaya atau `HtmlService` contextual escaping di server.
- Validasi URL: hanya `https:`, atau `mailto:`/relatif sesuai kebutuhan; tolak `javascript:` dan `data:`.

### 6.4 HTML Service

- `HtmlService` menjalankan konten di sandbox iframe.
- `setSandboxMode` tidak lagi berpengaruh di V8; semua memakai `IFRAME`.
- Jangan memuat script pihak ketiga tanpa integritas/izin.
- Jangan menaruh secret di HTML; client bisa melihatnya.
- Meta tag di file HTML diabaikan; gunakan `HtmlOutput.addMetaTag()` untuk viewport/favicon yang didukung.

### 6.5 Clickjacking

- Default `XFrameOptionsMode.DEFAULT` sudah mencegah framing lintas origin.
- `ALLOWALL` mengizinkan situs lain meng-iframe halaman; hanya jika Anda punya proteksi sendiri.
- Jangan mengubah ke `ALLOWALL` tanpa alasan.

---

## 7. Webhook Security

### 7.1 Keterbatasan GAS

- `doPost(e)` tidak mengekspos HTTP header.
- Web app tidak bisa menetapkan status code arbitrer; `ContentService` mengembalikan body, error biasanya 500.
- Tidak ada IP client yang andal di `e`.
- `access: ANYONE_ANONYMOUS` = publik.
- Tidak ada rate limiting bawaan yang memadai.

**Implikasi:** gunakan HMAC di body/query, kembalikan `200` dengan `{ok:false}` untuk kegagalan aplikasi, dan dokumentasikan ke client. Untuk status code/header/rate limit serius, taruh proxy (Cloud Run/API Gateway) di depan.

### 7.2 HMAC

```js
function verifySignature_(rawBody, timestamp, signature) {
  const secret = AppUtils.getConfig('WEBHOOK_SECRET', { required: true });
  const expected = AppUtils.hmacSha256Base64(timestamp + '.' + rawBody, secret);
  if (!AppUtils.safeEqual(expected, signature)) {
    throw AppUtils.createError('UNAUTHORIZED', 'Permintaan ditolak.', false);
  }
}
```

- Bandingkan dengan **constant-time** (`safeEqual`), bukan `===`.
- Gunakan window timestamp (mis. ±5 menit) untuk mencegah replay lama.
- Simpan nonce/event ID di `CacheService` (TTL 10–30 menit) atau Sheet dengan unique constraint.
- Batas ukuran body (mis. 64 KB–1 MB).
- Validasi schema dan tipe.
- Jangan bocorkan apakah signature, timestamp, atau event ID yang salah; gunakan pesan generik.
- Rotasi secret dengan dukungan dua secret selama transisi.

### 7.3 Idempotensi

```js
function claimEvent_(eventId) {
  return AppUtils.withLock(function () {
    const cache = CacheService.getScriptCache();
    const doneKey = 'wh:done:' + eventId;
    const lockKey = 'wh:lock:' + eventId;
    if (cache.get(doneKey)) return 'DONE';
    if (cache.get(lockKey)) return 'BUSY';
    cache.put(lockKey, '1', 120);
    return 'CLAIMED';
  }, { timeoutMs: 5000 });
}
```

Setelah sukses: `put(doneKey, '1', 1800)` dan hapus `lockKey`. Jika gagal: hapus `lockKey` agar bisa retry. Untuk jaminan lebih kuat, gunakan Sheet dengan kolom unique event ID dan `LockService`.

### 7.4 Response

```js
function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
```

Kembalikan `200` dengan:

```json
{ "ok": true, "requestId": "..." }
```

atau:

```json
{ "ok": false, "error": { "code": "BAD_REQUEST", "retryable": false }, "requestId": "..." }
```

Jangan mengembalikan stack trace, nama secret, atau detail internal.

---

## 8. Outbound Request (SSRF & Data Exfiltration)

- Gunakan `urlFetchWhitelist` di manifest untuk membatasi domain.
- Validasi skema URL: hanya `https:` (kecuali benar-benar perlu HTTP).
- Jangan membangun URL dari input pengguna tanpa allowlist host/path.
- Tolak IP privat/link-local/metadata (`169.254.169.254`, `127.0.0.1`, `10.*`, `192.168.*`, `::1`) jika URL dari pengguna.
- Batasi ukuran respons (maks. 50 MB; praktis lebih kecil).
- Batasi redirect; jangan kirim header sensitif ke host lain.
- Gunakan `muteHttpExceptions: true` dan periksa status.
- Retry hanya 429/5xx dengan backoff + jitter; hormati `Retry-After`.
- Jangan kirim PII/secret ke pihak ketiga tanpa DPA dan dasar hukum.

**Manifest:**

```json
"urlFetchWhitelist": [
  "https://api.example.com/"
]
```

Jika whitelist diset, semua fetch harus cocok; ini bisa memblokir URL lain. Uji di deployment.

---

## 9. Logging & Redaction

**Prinsip:**
- Logging tidak boleh melempar error.
- Log tidak boleh berisi secret, token, password, PII, atau body mentah.
- Gunakan `requestId` untuk korelasi.
- Cloud Logging adalah kanal utama; sheet log opsional dan best-effort.
- Tetapkan retensi log dan batasi akses.

**Redaksi:**
- Berdasarkan key: `password`, `secret`, `token`, `apiKey`, `authorization`, `cookie`, `session`, `email`, `phone`, `nik`, `ssn`, `creditCard`, `cvv`, `address`, `dob`.
- Berdasarkan pola: email, JWT, bearer, kartu, NIK 16 digit, telepon Indonesia, parameter URL sensitif.
- Potong string panjang (mis. 500 karakter).
- Batasi depth dan jumlah array.
- Jangan log stack trace mentah ke client.

**Contoh:**

```js
AppUtils.log('ERROR', 'InvoiceService', 'Gagal membuat invoice', {
  requestId: requestId,
  invoiceId: invoiceId,       // aman, bukan PII
  error: err.message,         // sudah diredaksi
});
```

**Jangan:**

```js
console.log(JSON.stringify(payload)); // bisa berisi token/PII
```

---

## 10. Data Privacy & Kepatuhan Hukum

### 10.1 Klasifikasi data

| Kelas | Contoh | Kontrol |
|---|---|---|
| Publik | Konten marketing | Minimal |
| Internal | Prosedur, stok | Akses karyawan |
| Rahasia | Harga, kontrak | Need-to-know, audit |
| Pribadi | Email, telepon, alamat | Dasar hukum, retensi, akses |
| Sensitif | Kesehatan, biometrik, keuangan, anak | Kontrol ketat, eskalasi |

### 10.2 Prinsip

- **Lawfulness, fairness, transparency**: ada dasar hukum dan pemberitahuan.
- **Purpose limitation**: kumpulkan hanya untuk tujuan yang jelas.
- **Data minimization**: jangan kumpulkan yang tidak perlu.
- **Accuracy**: perbarui dan koreksi.
- **Storage limitation**: retensi terbatas, hapus setelah tidak perlu.
- **Integrity & confidentiality**: akses, enkripsi, logging.
- **Accountability**: dokumentasi, DPA, audit.

### 10.3 Indonesia (UU PDP) & GDPR

- UU PDP (UU 27/2022) mengatur data pribadi, hak subjek, transfer, dan notifikasi insiden. Verifikasi kewajiban spesifik dan tenggat bersama legal.
- GDPR berlaku jika memproses data subjek di EU; notifikasi pelanggaran umumnya 72 jam, DPIA untuk risiko tinggi, SCC untuk transfer.
- Jika ragu, anggap data sebagai pribadi dan terapkan kontrol minimum.

### 10.4 Peran & pihak ketiga

- Tentukan apakah organisasi Anda controller, processor, atau joint controller.
- Google Workspace/GCP memiliki DPA dan subprocessor; pahami lokasi data dan ketentuan.
- Integrasi API eksternal: pastikan DPA, tujuan, retensi, dan transfer.
- Jangan mengirim data pribadi ke API publik tanpa dasar hukum dan perjanjian.

### 10.5 Retensi & penghapusan

- Tetapkan jadwal retensi per jenis data.
- Hapus dari Sheet, Drive, Properties, Cache, dan log.
- Backup juga harus dihapus sesuai kebijakan.
- Dokumentasikan cara mengekspor/menghapus data subjek.
- `PropertiesService.deleteProperty`, `DriveApp` trash/delete, hapus baris Sheet, purge log.

### 10.6 Hak subjek data

Siapkan proses untuk:
- Akses/ekspor data.
- Koreksi.
- Penghapusan.
- Pembatasan/keberatan.
- Portabilitas (jika berlaku).

Cari data berdasarkan identifier yang aman; jangan bocorkan data ke pihak yang tidak terverifikasi.

### 10.7 Verifikasi OAuth & kebijakan Google

- Aplikasi publik dengan sensitive/restricted scope perlu verifikasi.
- Patuhi Google API Services User Data Policy.
- Jangan menjual data, menggunakan untuk iklan, atau membiarkan akses manusia tanpa kontrol.
- Sediakan privacy policy dan jelaskan retensi.

### 10.8 Email & komunikasi

- Hormati consent dan opt-out.
- Cantumkan identitas pengirim dan alamat fisik jika diwajibkan (mis. CAN-SPAM).
- Jangan gunakan Gmail untuk spam massal.
- Batasi data dalam email; gunakan link aman, bukan attachment sensitif.

### 10.9 Insiden

- Siapkan runbook: deteksi, containment, rotasi secret, revoke token, disable deployment, komunikasi.
- Simpan bukti (log) tanpa memperluas paparan.
- Notifikasi sesuai kewajiban hukum dan kebijakan.
- Lakukan post-mortem dan perbaikan.

---

## 11. Supply Chain & Dependencies

- Kunci versi library; review kode pihak ketiga.
- Jangan `eval` atau memuat script dari URL sembarangan.
- Batasi editor project; gunakan least privilege.
- Jangan pernah commit `.clasprc.json` (refresh token) atau file secret.
- `.clasp.json` hanya berisi `scriptId`/`rootDir`; boleh di-commit kecuali kebijakan organisasi menganggap script ID sensitif.
- Review perubahan dependency dan izinnya.
- Untuk CI, gunakan secret manager dan rotasi token.

---

## 12. Checklist Keamanan

- [ ] Secret di Properties, tidak di kode/log/repo.
- [ ] Scope valid, minimal, dijelaskan.
- [ ] Auth model eksplisit; tidak menampilkan email pemilik.
- [ ] Setiap fungsi publik punya cek otorisasi.
- [ ] Allowlist aksi; tidak ada `eval`.
- [ ] Output dinamis memakai `<?= ?>`/`textContent`.
- [ ] JSON tidak memakai `<?!= ?>` tanpa escape.
- [ ] `XFrameOptionsMode` tidak `ALLOWALL` tanpa alasan.
- [ ] Webhook: HMAC, timestamp, nonce, idempotensi, body limit.
- [ ] Outbound: whitelist, HTTPS, validasi URL, batas respons.
- [ ] Log: redaksi, tidak melempar, retensi.
- [ ] PII: klasifikasi, dasar hukum, retensi, akses.
- [ ] DPA/pihak ketiga ditinjau.
- [ ] Insiden: runbook, rotasi, notifikasi.
- [ ] Verifikasi OAuth untuk aplikasi publik.
