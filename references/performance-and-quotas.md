# Performance & Quotas

Sumber angka: dokumentasi resmi Google Apps Script (dicek 2026-12-05). Kuota dapat berubah; verifikasi ulang sebelum kapasitas besar.

---

## 1. Tabel Kuota & Batas

| Fitur | Consumer | Google Workspace |
|---|---:|---:|
| Runtime eksekusi | 6 menit | 6 menit |
| Custom function | 30 detik | 30 detik |
| Add-on runtime | 30 detik | 30 detik |
| Eksekusi simultan per user | 30 | 30 |
| Eksekusi simultan per script | 1.000 | 1.000 |
| Trigger | 20 per user per script | 20 per user per script |
| Trigger total runtime | 90 menit/hari | 6 jam/hari |
| URL Fetch | 20.000/hari | 100.000/hari |
| URL Fetch response | 50 MB/call | 50 MB/call |
| URL Fetch header | 100/call, 8 KB/call | idem |
| URL Fetch POST | 50 MB/call | 50 MB/call |
| URL Fetch URL | 2 KB/call | 2 KB/call |
| Properties value | 9 KB/value | 9 KB/value |
| Properties total | 500 KB/store | 500 KB/store |
| Properties read/write | 50.000/hari | 500.000/hari |
| Cache per key | 100 KB | 100 KB |
| Cache item | 1.000 | 1.000 |
| Cache TTL | 6 jam maks | 6 jam maks |
| Email penerima | 100/hari | 1.500/hari |
| Email dalam domain | 100/hari | 2.000/hari |
| Email per pesan | 50 | 50 |
| Lampiran email | 250/pesan, 25 MB | idem |
| Spreadsheet dibuat | 250/hari | 3.200/hari |
| Dokumen dibuat | 250/hari | 1.500/hari |
| Versi script | 200 | 200 |
| Project Apps Script | 50/hari | 50/hari |

Catatan:
- Kuota dihitung per user dan reset 24 jam setelah request pertama.
- `CacheService` bisa menghapus item kapan saja; jangan jadikan sumber kebenaran.
- `PropertiesService` bukan database; gunakan untuk config/cursor kecil.
- Batas 6 menit berlaku untuk eksekusi; `after()` trigger tidak menjamin waktu tepat.

---

## 2. Anggaran Waktu

Gunakan budget internal, bukan menunggu timeout:

```js
const MAX_EXECUTION_MS = 240000; // 4 menit; sisakan 2 menit buffer
const start = Date.now();

while (index < items.length) {
  if (Date.now() - start >= MAX_EXECUTION_MS) {
    saveCursor(index);
    scheduleResume();
    return { status: 'PAUSED' };
  }
  process(items[index]);
  index++;
}
```

Mengapa 4 menit, bukan 5,5:
- Satu item bisa lambat (network, lock, API).
- Final write (`setValues`) bisa memakan waktu.
- Trigger/queue perlu waktu untuk dijadwalkan.
- Error handling butuh ruang.

Sesuaikan jika item sangat cepat, tetapi pertahankan buffer minimal 60 detik.

---

## 3. Batch Spreadsheet

### 3.1 Baca/tulis sekali

**Buruk:**

```js
for (let i = 2; i <= sheet.getLastRow(); i++) {
  sheet.getRange(i, 4).setValue('DONE'); // 1 call per baris
}
```

**Baik:**

```js
const range = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn());
const values = range.getValues(); // 1 call
for (let i = 0; i < values.length; i++) {
  values[i][3] = 'DONE';
}
range.setValues(values); // 1 call
```

### 3.2 Chunk

```js
const CHUNK_ROWS = 2000;
for (let startRow = 2; startRow <= lastRow; startRow += CHUNK_ROWS) {
  const numRows = Math.min(CHUNK_ROWS, lastRow - startRow + 1);
  const values = sheet.getRange(startRow, 1, numRows, numCols).getValues();
  processChunk(values);
  // Simpan cursor startRow + numRows
}
```

### 3.3 Jangan menimpa formula/perubahan pengguna

`setValues` menimpa seluruh rentang. Jika sheet juga diedit pengguna:
- Tulis hanya kolom/baris yang berubah.
- Gunakan lock di sekitar baca-ubah-tulis.
- Atau gunakan sheet antrean khusus yang hanya ditulis script.
- Pertimbangkan optimistic concurrency (kolom versi/timestamp).

### 3.4 Tipe data

- `getValues()` mengembalikan `Date` untuk sel tanggal; konversi ke ISO/format saat transport.
- `getDisplayValues()` mengembalikan string terformat; gunakan jika perlu tampilan.
- Angka bisa menjadi `Number`; validasi `NaN`.
- Baris kosong bisa `''`; jangan asumsikan `null`.

### 3.5 Flush

`SpreadsheetApp.flush()` memaksa perubahan tertunda ditulis. Panggil sebelum:
- Melepas lock.
- Mengakhiri eksekusi penting.
- Membaca ulang data yang baru ditulis.

---

## 4. Lock & Concurrency

### 4.1 Critical section

```js
const lock = LockService.getScriptLock();
if (!lock.tryLock(10000)) {
  throw AppUtils.createError('LOCK_TIMEOUT', 'Sistem sibuk. Coba lagi.', true);
}
try {
  const current = Number(props.getProperty('COUNTER') || '0');
  props.setProperty('COUNTER', String(current + 1));
  SpreadsheetApp.flush();
} finally {
  lock.releaseLock();
}
```

### 4.2 Jangan

- Memegang lock selama `UrlFetchApp.fetch()`.
- Memegang lock selama loop 10.000 item.
- Memanggil `SpreadsheetApp.flush()` di dalam loop.
- Mengandalkan lock untuk idempotensi.

### 4.3 Lease per job

Untuk batch panjang, gunakan lease (lihat `assets/BatchRunner.gs`):
- Lease disimpan di Properties dengan `owner` + `expiresAt`.
- Ambil lease dengan lock singkat.
- Perpanjang setiap 30 detik, bukan setiap item.
- Jika eksekusi mati, lease kedaluwarsa dan run berikutnya bisa mengambil alih.
- Cursor disimpan setiap N item.

Ini mencegah dua runner memproses job yang sama tanpa memblokir semua pengguna selama 4 menit.

### 4.4 Job berulang vs sekali jalan

`BatchRunner` menganggap status `DONE` sebagai terminal. Untuk job yang dijadwalkan berulang (mis. harian):

- Handler jadwal utama harus memakai `restartIfDone: true` agar mulai dari cursor awal setelah `DONE`.
- Handler resume tidak boleh memakai `restartIfDone`, karena harus melanjutkan cursor.
- Jika job sedang `PAUSED`, jadwal utama berikutnya boleh melanjutkan; lease mencegah tumpang tindih.
- Status `FAILED` tetap memblokir sampai di-reset, agar kegagalan tidak tersembunyi.
- Alternatif: masukkan tanggal/run ID ke `jobId`, tetapi bersihkan status lama dan pastikan resume menemukan job yang benar.

Tanpa salah satu mekanisme ini, job harian akan berhenti permanen setelah hari pertama selesai.

---

## 5. Retry & Backoff

Retry hanya untuk error transient:
- HTTP 429, 500, 502, 503, 504.
- Network timeout.
- Lock timeout (dengan batas).

Jangan retry:
- 400, 401, 403, 404, 422.
- Validation error.
- Error bisnis yang deterministik.

**Pola:**

```js
function fetchWithRetry_(url, options, maxAttempts) {
  const attempts = maxAttempts || 4;
  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    let response;
    try {
      response = UrlFetchApp.fetch(
        url,
        Object.assign({}, options, { muteHttpExceptions: true })
      );
    } catch (err) {
      lastError = AppUtils.createError('NETWORK', 'Gagal menghubungi layanan.', true);
    }

    if (response) {
      const code = response.getResponseCode();
      if (code >= 200 && code < 300) return response;

      if (code !== 429 && code < 500) {
        // Jangan retry 4xx selain 429.
        throw AppUtils.createError('HTTP_' + code, 'Permintaan gagal.', false);
      }

      lastError = AppUtils.createError('HTTP_' + code, 'Permintaan gagal sementara.', true);
    }

    if (attempt < attempts) {
      const base = Math.pow(2, attempt) * 500;
      const jitter = Math.floor(Math.random() * 250);
      Utilities.sleep(base + jitter);
    }
  }

  throw lastError || AppUtils.createError('FETCH_FAILED', 'Gagal menghubungi layanan.', true);
}
```

Catatan:
- `Utilities.sleep` memblokir eksekusi; jangan sleep lama di dalam batch besar.
- Hormati `Retry-After` jika ada.
- Gunakan idempotency key agar retry tidak menduplikasi side effect.
- `UrlFetchApp.fetchAll` bisa memproses banyak request paralel; tetap hormati rate limit dan kuota.

---

## 6. Cache

Gunakan untuk data yang mahal dan tidak kritis:

```js
const cache = CacheService.getScriptCache();
const key = 'report:' + date;
const cached = cache.get(key);
if (cached) return JSON.parse(cached);

const data = buildReport(date);
cache.put(key, JSON.stringify(data), 300); // 5 menit
return data;
```

Aturan:
- TTL maks 6 jam; default 10 menit.
- 100 KB/key; jika lebih, pecah atau jangan cache.
- Jangan cache PII/secret di script cache yang dibagi semua pengguna.
- Gunakan `getUserCache()` untuk data per pengguna.
- Cache bisa hilang; selalu punya fallback.
- Invalidasi eksplisit setelah update.

---

## 7. Properties

- Gunakan untuk config, cursor, flag kecil.
- 9 KB/value; 500 KB total.
- Jangan menyimpan JSON besar, file, atau data historis.
- Baca sekali per eksekusi, cache di variabel.
- Hapus properti yang tidak dipakai.
- Jangan log nilai properti.

---

## 8. Trigger & Resume

- Maksimal 20 trigger per user per script.
- Satu trigger resume per job; bersihkan hanya trigger resume.
- Handler resume harus fungsi terpisah dari handler utama.
- Simpan cursor di Properties; simpan status job di Sheet jika perlu audit.
- Idempotensi wajib: item yang sudah diproses harus dilewati.
- Untuk item beracun, tandai `FAILED` dan lanjutkan, atau hentikan dan alert.
- Batasi percobaan ulang; jangan loop tanpa akhir.
- `after(ms)` adalah minimum, bukan jaminan waktu tepat.
- `everyMinutes(n)` hanya mendukung 1, 5, 10, 15, 30.

---

## 9. Timezone

Sumber bug klasik: script timezone vs spreadsheet timezone vs browser timezone.

**Aturan:**
- Transport/server: ISO 8601 UTC (`toISOString()`).
- Sheet: tulis dengan `Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss')` atau timezone sheet yang eksplisit.
- Client: format dengan `Intl.DateTimeFormat` dan timezone dari server.
- Jangan mencampur `Date` objek mentah dan string.
- Uji DST jika pengguna lintas timezone.
- `Session.getScriptTimeZone()` bisa berbeda dari timezone spreadsheet.

---

## 10. Kuota Math (Contoh)

### Contoh A: 5.000 baris, 1 panggilan API per baris

- URL Fetch: 5.000/hari. Consumer 20.000/hari → 25% kuota. Workspace 100.000 → 5%.
- Jika dijalankan 4x/hari → 20.000 → consumer habis. Gunakan batch endpoint atau cache.
- Runtime: 5.000 × 100 ms = 500 detik → butuh resume.

### Contoh B: cursor setiap 25 item

- 10.000 item → 400 property writes. Masih jauh di bawah 50.000/hari.
- Cursor setiap item → 10.000 writes; masih mungkin, tetapi lebih mahal.

### Contoh C: trigger

- 1 trigger harian + 1 trigger resume per job.
- 10 job → 20 trigger → tepat di batas. Rencanakan konsolidasi.

### Contoh D: cache

- Laporan 80 KB, TTL 10 menit → aman (<100 KB).
- Laporan 150 KB → jangan cache; atau pecah menjadi beberapa key.

### Contoh E: email

- 500 penerima/hari di consumer → melebihi 100/hari. Gunakan Workspace atau layanan email.
- Email massal bukan use case GAS consumer.

---

## 11. Anti-Pattern Performa

| Anti-pattern | Dampak | Perbaikan |
|---|---|---|
| `getValue`/`setValue` di loop | Ratusan panggilan API, timeout | `getValues`/`setValues` |
| `appendRow` di loop | Lambat, quota | Kumpulkan array, `setValues` |
| `getLastRow()` di setiap iterasi | Panggilan berulang | Simpan sekali |
| Membaca seluruh sheet untuk sedikit baris | Memori/waktu | Baca rentang/kolom yang perlu |
| Lock selama network call | Blocking semua user | Lock hanya critical section |
| `Utilities.sleep` lama di loop | Boros runtime | Backoff terjadwal/trigger |
| `getDataRange().getValues()` untuk 100k baris | Memori | Chunk |
| Menulis seluruh range setiap item | Lost update | Tulis batch/changed rows |
| Cache PII di script cache | Kebocoran | User cache / jangan cache |
| Retry semua error | Loop, duplikasi | Retry hanya transient |

---

## 12. Monitoring

- Apps Script dashboard: execution status, durasi, error.
- Cloud Logging: filter `severity>=ERROR`, `requestId`.
- Quota dashboard: URL Fetch, email, trigger runtime.
- Metrics: job success rate, processed count, pause count, retry count, lock timeout.
- Alert: error rate, job stuck, trigger missing, quota near limit.
- Audit: siapa mengubah config/deployment.

---

## 13. Checklist Performa

- [ ] Volume dan frekuensi dihitung.
- [ ] Kuota yang relevan dicek.
- [ ] Baca/tulis batch, bukan per baris.
- [ ] Chunk untuk data besar.
- [ ] Budget waktu < 6 menit dengan buffer.
- [ ] Cursor/checkpoint dan resume diuji.
- [ ] Lock singkat; tidak ada network di dalam lock.
- [ ] Retry hanya transient + backoff.
- [ ] Cache TTL/ukuran sesuai.
- [ ] Tidak ada PII di cache/log.
- [ ] Timezone konsisten.
- [ ] Monitoring dan alert siap.
