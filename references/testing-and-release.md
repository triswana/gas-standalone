# Testing, Release & Operations

Tujuan: membuktikan kode benar sebelum produksi, dan bisa memulihkan dengan cepat jika salah.

---

## 1. Test Pyramid untuk GAS

GAS sulit diuji end-to-end, jadi bagi menjadi lapisan:

| Lapisan | Yang diuji | Tool |
|---|---|---|
| Unit | Fungsi murni: validasi, kalkulasi, mapping, redaksi, sanitizer | Node + Vitest/Jest |
| Contract | Bentuk `ApiResponse`, error code, serialisasi | Unit test |
| Adapter | Service dengan mock `SpreadsheetApp`, `PropertiesService`, dll. | Mock/fake |
| Integration | Deployment `/dev`, spreadsheet uji, webhook uji | Manual/clasp |
| Smoke | Setelah deploy: health check, aksi utama | Manual/curl |
| Regression | Perilaku lama setelah refactor | Characterization test |

**Aturan:** jangan menguji business logic hanya lewat UI. Ekstrak fungsi murni agar bisa diuji.

---

## 2. Mock Layanan GAS

Contoh fake minimal:

```js
// tests/mocks/gas.js
export function createGasMock(initialProps = {}) {
  const props = { ...initialProps };
  return {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => (key in props ? props[key] : null),
        setProperty: (key, value) => { props[key] = String(value); },
        deleteProperty: (key) => { delete props[key]; },
      }),
    },
    CacheService: {
      getScriptCache: () => {
        const store = new Map();
        return {
          get: (key) => (store.has(key) ? store.get(key) : null),
          put: (key, value) => { store.set(key, String(value)); },
          remove: (key) => { store.delete(key); },
        };
      },
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    Utilities: {
      getUuid: () => '00000000-0000-4000-8000-000000000000',
      formatDate: () => '2026-12-05 10:00:00',
      computeHmacSha256Signature: () => [1, 2, 3],
      base64Encode: () => 'AQID',
    },
    SpreadsheetApp: {
      flush: () => {},
    },
  };
}
```

Catatan:
- Jangan menguji implementasi GAS; uji logika Anda.
- Untuk `UrlFetchApp`, fake response dengan `getResponseCode`, `getContentText`, `getHeaders`.
- Untuk `SpreadsheetApp`, fake range/sheet secukupnya; jangan membangun spreadsheet palsu yang rumit.
- Pastikan test tidak memakai data produksi.

---

## 3. Test yang Wajib Ada

### 3.1 Unit

- Validasi input: null, undefined, tipe salah, string kosong, panjang berlebih, karakter aneh.
- Allowlist aksi: aksi tidak dikenal ditolak.
- Otorisasi: user tanpa hak ditolak; owner/tenant lain ditolak.
- Sanitizer: `Date`, `undefined`, `NaN`, `BigInt`, `RegExp`, circular, depth.
- Redaksi: email, token, JWT, NIK, telepon, URL sensitif.
- HMAC/safeEqual: signature benar/salah, panjang beda, timing (konsep).
- Pagination/cursor: halaman terakhir, cursor invalid.
- Timezone: format tanggal, DST jika relevan.
- Error mapping: error internal tidak bocor ke publik.

### 3.2 Contract

- `success: true` → `data` ada, `error: null`.
- `success: false` → `data: null`, `error.code/message/retryable`.
- `meta.requestId` dan `meta.timestamp` ada.
- Tidak ada `Date`/`undefined` di payload.
- Tidak ada field sensitif.

### 3.3 Integration

- `doGet` merender halaman.
- `google.script.run` sukses/gagal.
- Trigger berjalan dan resume.
- Webhook signature valid/invalid/replay.
- Akses ditolak untuk user yang tidak berhak.
- Data besar tidak timeout; pause/resume bekerja.
- Concurrent edit tidak menimpa data.

---

## 4. Test Matrix Manual

| Skenario | Langkah | Harapan |
|---|---|---|
| Auth owner | Buka sebagai pemilik | Akses sesuai |
| Auth user lain | Buka sebagai user domain/lain | Ditolak/terbatas |
| Anonymous | Buka tanpa login (jika publik) | Sesuai desain, tanpa data sensitif |
| Empty data | Sheet kosong | Empty state, bukan error |
| Large data | 5.000+ baris | Selesai atau pause/resume |
| Invalid input | Field kosong/tipe salah | Pesan jelas, tidak crash |
| Network fail | Putus koneksi/mock 500 | Retry/error ramah |
| Timeout | Job mendekati 4 menit | Pause + resume |
| Concurrency | Dua tab/aksi bersamaan | Tidak ada lost update |
| XSS | Input `<img onerror>`/`</script>` | Tidak tereksekusi |
| Webhook replay | Kirim event ID sama 2x | Duplikat ditolak/diabaikan |
| Webhook bad signature | Signature salah | Ditolak generik |
| Timezone | Data lintas timezone | Tanggal benar |
| Mobile | Layar kecil | Layout usable |
| Keyboard | Tab/Enter/Escape | Fokus jelas, dialog bisa ditutup |
| Screen reader | `aria-live`, label | Status terbaca |

---

## 5. Static Checks

```bash
node --check < Code.gs
node --check < src/core/AppUtils.gs
node --check < src/jobs/BatchRunner.gs
node scripts/audit-gas.mjs .
npx eslint .
npx prettier --check .
```

Catatan: Node 24 menolak `node --check file.gs` karena ekstensi tidak dikenal. Pipe lewat stdin seperti di atas, atau salin sementara ke `.js`. Di PowerShell: `Get-Content -Raw Code.gs | node --check`.

`scripts/audit-gas.mjs` adalah heuristic; ia tidak menggantikan review. Ia memeriksa:
- Secret hardcoded.
- `<?!= ?>`.
- `innerHTML`.
- `eval`/`new Function`.
- I/O di loop.
- Service call di top-level.
- Scope manifest tidak valid.
- `UrlFetchApp.fetch` tanpa `muteHttpExceptions`.
- `openById` literal.

---

## 6. Release

### 6.1 Sebelum deploy

- [ ] Test lulus.
- [ ] Lint/format lulus.
- [ ] Audit tidak ada error.
- [ ] Scope sesuai dan diuji.
- [ ] Config prod sudah diisi.
- [ ] Migrasi data (jika ada) siap.
- [ ] Rollback plan siap.
- [ ] Komunikasi ke pengguna (jika ada perubahan UI/akses).

### 6.2 Version & deploy

```bash
clasp version "v1.2.0 - tambah validasi invoice"
clasp deploy --version 7 --description "prod v1.2.0"
```

- Gunakan versi immutable.
- Jangan deploy dari working tree tanpa versi.
- Catat deployment ID dan versi.
- Untuk web app, pastikan deployment yang benar (`/exec` vs `/dev`).

### 6.3 Rollback

```bash
clasp deployments
clasp redeploy <DEPLOYMENT_ID> <VERSION_SEBELUMNYA> "rollback ke v1.1.0"
```

Rollback juga untuk:
- Scope yang menyebabkan masalah consent.
- Perubahan trigger.
- Migrasi data (siapkan down-migration).

### 6.4 Canary

- Deploy ke subset pengguna/domain jika memungkinkan.
- Pantau error dan durasi.
- Jangan canary untuk perubahan data yang tidak reversibel.

---

## 7. Monitoring

| Sinyal | Sumber | Aksi |
|---|---|---|
| Error rate | Cloud Logging/execution dashboard | Alert, rollback jika naik |
| Durasi | Execution dashboard | Optimasi/chunk |
| Job stuck | Status sheet/properties | Resume/alert |
| Trigger hilang | `ScriptApp.getProjectTriggers()` | Recreate, alert |
| Kuota | Dashboard/API | Throttle/batch |
| Auth gagal | Log | Cek scope/consent |
| Webhook invalid | Log | Cek secret/clock/replay |

**Log yang baik:**
- `requestId`, `jobId`, `module`, `code`, durasi, jumlah item.
- Tanpa PII/secret/body mentah.
- Retensi terbatas.

---

## 8. Runbook Insiden

1. **Triage**: apa yang gagal, sejak kapan, siapa terdampak.
2. **Containment**: disable deployment, pause trigger, revoke token/rotate secret.
3. **Evidence**: simpan log yang relevan (redacted), jangan hapus.
4. **Mitigation**: rollback, perbaiki config, restart job.
5. **Recovery**: verifikasi data, resume job, cek duplikasi.
6. **Communication**: beri tahu pengguna/legal jika data pribadi terdampak.
7. **Post-mortem**: akar masalah, perbaikan, test baru, prevention.

**Jangan** melakukan refactor besar saat insiden.

---

## 9. Refactor Safety

### 9.1 Baseline

- Simpan output contoh untuk input tertentu.
- Catat efek samping (baris, email, file).
- Simpan versi/deployment.
- Buat characterization test untuk perilaku penting.

### 9.2 Langkah aman

1. Inventory entry point.
2. Buat wrapper publik.
3. Ekstrak satu modul.
4. Jalankan test + bandingkan baseline.
5. Deploy ke `/dev`.
6. Deploy produksi.
7. Pantau.
8. Ulangi modul berikutnya.

### 9.3 Larangan

- Refactor + fitur baru dalam satu langkah besar.
- Mengubah nama/return shape tanpa update pemanggil.
- Menghapus trigger tanpa audit.
- Mengubah scope tanpa re-consent.
- Menghapus data tanpa backup.

---

## 10. Definition of Done

- [ ] Unit/contract/integration test relevan lulus.
- [ ] Static checks lulus.
- [ ] Test manual matrix lulus.
- [ ] Scope/auth diuji dengan akun non-owner.
- [ ] Data besar/pause/resume diuji.
- [ ] XSS/webhook replay diuji.
- [ ] Timezone diuji.
- [ ] Error/loading/empty state diuji.
- [ ] Version/deployment dicatat.
- [ ] Rollback diuji atau minimal didokumentasikan.
- [ ] Monitoring/alert siap.
- [ ] Runbook dan retensi data ada.
