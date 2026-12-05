# Decision Guide

Tujuan: memilih arsitektur yang tepat sebelum menulis kode, dan menghindari memaksa GAS ke masalah yang salah.

---

## 1. GAS vs Alternatif

| Kriteria    | GAS cocok                      | Pertimbangkan alternatif                         |
| ----------- | ------------------------------ | ------------------------------------------------ |
| Durasi      | < 6 menit, atau bisa di-resume | > 6 menit tanpa checkpoint → Cloud Run/Functions |
| Traffic     | Rendah–menengah, internal      | Tinggi/latensi rendah → Cloud Run/API Gateway    |
| Concurrency | Terbatas, bisa dikunci         | Tinggi/antrean → Cloud Tasks/Pub/Sub             |
| Data        | Spreadsheet kecil–menengah     | Besar/relasional → Firestore/BigQuery/Cloud SQL  |
| File        | Drive kecil–menengah           | Besar/streaming → Cloud Storage                  |
| Auth        | Google Workspace / OAuth       | API key publik, mTLS, kompleks → proxy/gateway   |
| Compliance  | Standar, dengan kontrol        | Ketat (residency, audit, retention) → konsultasi |
| Biaya       | Murah untuk automasi kecil     | Volume besar bisa lebih mahal/terbatas           |

**Pertanyaan penentu:** apakah proses bisa selesai dalam 6 menit, atau bisa dipecah menjadi unit idempoten yang di-resume? Jika tidak, jangan gunakan GAS sebagai mesin utama.

---

## 2. Memilih Surface

| Kebutuhan                     | Surface                           | Catatan                                                              |
| ----------------------------- | --------------------------------- | -------------------------------------------------------------------- |
| UI interaktif untuk pengguna  | Web app (`doGet` + `HtmlService`) | Gunakan `USER_ACCESSING` jika butuh identitas pengguna               |
| Endpoint mesin-ke-mesin       | Web app `doPost`                  | GAS tidak punya header/status code; butuh HMAC di body/query         |
| Job terjadwal                 | Time-driven trigger               | Maks. 20 trigger; siapkan resume                                     |
| Reaksi edit/form              | Installable trigger               | `onEdit` sederhana tidak bisa memanggil layanan yang butuh otorisasi |
| Menu di Sheets/Docs           | Bound script + `onOpen`           | Hanya untuk file terikat                                             |
| Distribusi ke banyak pengguna | Add-on                            | Perlu verifikasi OAuth dan proses publikasi                          |
| Dipanggil sistem eksternal    | Execution API                     | Perlu setup Google Cloud project dan consent                         |
| CLI/CI                        | `clasp` + deployment              | Versi immutable, rollback                                            |

### Web app vs add-on

- **Web app**: URL sendiri, cocok untuk dashboard/forms, kontrol akses via deployment.
- **Add-on**: terintegrasi di UI Google Workspace, cocok untuk distribusi, tetapi proses publikasi/verifikasi lebih berat.

---

## 3. Memilih Model Auth Web App

| Model                       | `executeAs`      | `access`           | Identitas pengguna | Risiko utama                                 |
| --------------------------- | ---------------- | ------------------ | ------------------ | -------------------------------------------- |
| Pemilik saja                | `USER_DEPLOYING` | `MYSELF`           | Tidak ada          | Paling aman; tidak multi-user                |
| Internal domain             | `USER_DEPLOYING` | `DOMAIN`           | Terbatas           | Confused deputy; semua jalan sebagai pemilik |
| Publik dengan auth aplikasi | `USER_DEPLOYING` | `ANYONE_ANONYMOUS` | Tidak ada          | Abuse, perlu HMAC/session/rate limit         |
| Per pengguna                | `USER_ACCESSING` | `DOMAIN`/`ANYONE`  | Ya                 | Consent per user; batas otorisasi baru       |
| Anonymous                   | `USER_DEPLOYING` | `ANYONE_ANONYMOUS` | Tidak ada          | Jangan simpan data sensitif; gunakan token   |

**Aturan:**

- Jangan tampilkan email pemilik ke client.
- `getActiveUser()` kosong pada `USER_DEPLOYING`; jangan mengandalkannya.
- `getEffectiveUser()` adalah pemilik/trigger owner, bukan pengguna saat ini.
- Setiap fungsi top-level tanpa `_` adalah API; cek otorisasi di dalamnya.
- `_` menyembunyikan fungsi dari `google.script.run`, tetapi bukan pengganti otorisasi.

---

## 4. Memilih Penyimpanan

| Kebutuhan             | Pilihan                      | Keterbatasan                                      |
| --------------------- | ---------------------------- | ------------------------------------------------- |
| Config/secret         | Script Properties            | 9 KB/value; 500 KB total; jangan untuk data besar |
| Config per pengguna   | User Properties              | Terikat pengguna; tidak untuk data sensitif       |
| Cache sementara       | CacheService                 | 100 KB/key; 6 jam; bisa hilang kapan saja         |
| Data tabular          | Spreadsheet                  | Bukan database; formula, locking, ukuran          |
| Data besar/relasional | Firestore/BigQuery/Cloud SQL | Di luar GAS murni; perlu koneksi/izin             |
| File/attachment       | Drive                        | Izin, retensi, kuota                              |
| Antrean job           | Spreadsheet status + trigger | Butuh idempotensi dan cursor                      |

**Jangan** menyimpan secret di Spreadsheet, Drive, atau HTML. **Jangan** menyimpan PII di Cache script-wide.

---

## 5. Memilih Lock

| Shared state                | Lock                | Contoh                  |
| --------------------------- | ------------------- | ----------------------- |
| Semua pengguna, satu script | `getScriptLock()`   | Counter global, antrean |
| Satu pengguna               | `getUserLock()`     | Preferensi pengguna     |
| Bound document              | `getDocumentLock()` | Edit dokumen aktif      |
| Tidak ada shared state      | Tidak perlu         | Fungsi murni            |

**Aturan:**

- Lock hanya untuk critical section: baca → ubah → tulis.
- Jangan pegang lock saat `UrlFetchApp.fetch()`, loop panjang, atau menunggu user.
- `tryLock` untuk menghindari blocking; `waitLock` jika harus menunggu.
- `try/finally` + `releaseLock()`.
- `SpreadsheetApp.flush()` sebelum release jika ada perubahan sheet.
- Lock tidak menggantikan idempotensi; keduanya diperlukan.

---

## 6. Sync vs Async

| Situasi         | Pilihan                                                  |
| --------------- | -------------------------------------------------------- |
| Aksi < 5 detik  | Sync via `google.script.run`                             |
| Aksi 5–30 detik | Sync + loading state, atau async jika UI harus responsif |
| Aksi > 30 detik | Async: mulai job, kembalikan `jobId`, polling status     |
| Aksi > 6 menit  | Async + batch/resume, atau pindah ke Cloud Run           |
| Banyak item     | Batch dengan cursor + trigger resume                     |

**Pola async:**

1. `startJob()` membuat `jobId`, menyimpan status `QUEUED`, menjadwalkan trigger.
2. Worker memproses chunk, memperbarui status `RUNNING`/`PAUSED`/`DONE`/`FAILED`.
3. Client polling `getJobStatus(jobId)` setiap 2–5 detik.
4. Client menampilkan progress, bukan spinner tanpa akhir.
5. Job harus idempoten dan bisa di-resume.

---

## 7. Batch vs Chunk

| Volume          | Pendekatan                                                     |
| --------------- | -------------------------------------------------------------- |
| < 1.000 baris   | `getValues()` sekali, proses di memori, `setValues()` sekali   |
| 1.000–20.000    | Chunk 1.000–5.000 baris; cursor; checkpoint                    |
| > 20.000        | Chunk + resume trigger; pertimbangkan BigQuery/Cloud Run       |
| Banyak API call | `UrlFetchApp.fetchAll` atau batch endpoint; hormati rate limit |

**Jangan** membaca seluruh sheet raksasa hanya untuk memproses 100 baris. Baca kolom dan rentang yang dibutuhkan.

---

## 8. Webhook vs Polling

| Kebutuhan                        | Pilihan                                         |
| -------------------------------- | ----------------------------------------------- |
| Event real-time dari sistem lain | Webhook `doPost` + HMAC                         |
| Sumber tidak mendukung webhook   | Polling terjadwal                               |
| Butuh status code/header         | Proxy Cloud Run di depan GAS, atau layanan lain |
| Traffic tinggi                   | API Gateway/Cloud Run, bukan GAS langsung       |
| Data sensitif                    | Webhook + HMAC + idempotensi + retensi minimal  |

**GAS limitation:** `doPost(e)` tidak mengekspos header; signature harus di query/body. Web app tidak bisa menetapkan status code arbitrer. Dokumentasikan ke client.

---

## 9. Build vs Buy vs Escalate

| Situasi                             | Keputusan                            |
| ----------------------------------- | ------------------------------------ |
| Kebutuhan standar Workspace         | Build di GAS                         |
| Kebutuhan yang sudah ada add-on-nya | Evaluasi buy/install                 |
| Kebutuhan compliance tinggi         | Eskalasi ke security/legal           |
| Data kesehatan/keuangan             | Eskalasi; jangan mulai tanpa kontrol |
| Traffic tinggi/SLA                  | Eskalasi arsitektur                  |
| Endpoint publik                     | Eskalasi security review             |

---

## 10. Checklist Keputusan

- [ ] Surface dipilih dengan alasan.
- [ ] Auth model eksplisit.
- [ ] Scope minimal dan valid.
- [ ] Storage sesuai volume dan sensitivitas.
- [ ] Lock/lease sesuai shared state.
- [ ] Sync/async sesuai durasi.
- [ ] Batch/chunk sesuai volume.
- [ ] Retry/idempotensi/resume jelas.
- [ ] Timezone dan retensi jelas.
- [ ] Alternatif non-GAS sudah dipertimbangkan.
- [ ] Prinsip minimal change dijadwalkan (ladder rung pertama yang berlaku) dan scope perubahan jelas.
