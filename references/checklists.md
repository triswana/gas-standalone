# Checklists

Gunakan checklist ini sebagai gate. Jangan lanjut jika item wajib belum terpenuhi.

---

## 1. Sebelum Coding

- [ ] Mode jelas: BUILD / AUDIT / REFACTOR / INCIDENT.
- [ ] Pengguna dan model akses diketahui.
- [ ] Data diklasifikasikan (publik/internal/rahasia/pribadi/sensitif).
- [ ] Dasar hukum dan retensi jelas (jika ada data pribadi).
- [ ] Surface dipilih: web app / trigger / webhook / add-on / API.
- [ ] Entry point didaftar.
- [ ] Volume dan frekuensi dihitung.
- [ ] Kuota relevan dicek.
- [ ] Scope minimal diidentifikasi.
- [ ] Alternatif non-GAS dipertimbangkan.
- [ ] Pertanyaan kritis sudah dijawab atau dieskalasi.
- [ ] Prinsip minimal change dijadwalkan: rung pertama yang berlaku sudah dipilih (perlu ada? → codebase → stdlib → dependency → one-liner → minimum).
- [ ] Scope perubahan jelas: hanya bagian yang diminta tugas; fitur/opsional tidak masuk scope.

---

## 2. Desain

- [ ] Data contract (`ApiResponse`, error) ditulis.
- [ ] Threat model singkat ada.
- [ ] Auth model eksplisit (`executeAs`/`access`).
- [ ] Otorisasi server-side direncanakan.
- [ ] Failure model: timeout, retry, idempotensi, resume, rollback.
- [ ] UX states: loading, empty, error, success, partial.
- [ ] Timezone dan format tanggal jelas.
- [ ] Rencana test ditulis.
- [ ] Perubahan kontrak publik dikonfirmasi.
- [ ] Pilihan implementasi minimal (ladder) dan kelengkapan change (caller/test/fixture) ditetapkan.

---

## 3. Review Kode — Keamanan

- [ ] Tidak ada secret hardcoded di `.gs`/`.html`/manifest.
- [ ] Secret dibaca dari Script Properties.
- [ ] Scope valid dan minimal.
- [ ] Setiap fungsi top-level tanpa `_` dianggap API dan punya cek otorisasi.
- [ ] Allowlist aksi; tidak ada `eval`/`new Function`.
- [ ] Tidak mempercayai `userId`/`role`/`tenantId`/harga dari client.
- [ ] Output dinamis memakai `<?= ?>` atau `textContent`.
- [ ] JSON tidak memakai `<?!= ?>` tanpa escape.
- [ ] URL divalidasi; `javascript:` ditolak.
- [ ] `XFrameOptionsMode` bukan `ALLOWALL` tanpa alasan.
- [ ] Webhook: HMAC + timestamp + nonce + idempotensi + body limit.
- [ ] Outbound: `urlFetchWhitelist`, HTTPS, batas respons.
- [ ] Log tidak memuat secret/PII/body mentah.
- [ ] Pesan error publik tidak membocorkan detail internal.
- [ ] Email pemilik tidak dikirim ke client.

---

## 4. Review Kode — Akurasi & Efektivitas

- [ ] Tidak ada layanan Google dipanggil di top-level.
- [ ] Namespace dan suffix `_` konsisten.
- [ ] `getValues`/`setValues`, bukan I/O per baris.
- [ ] Chunk untuk data besar.
- [ ] Tidak ada `getDataRange()` untuk seluruh sheet jika hanya perlu sebagian.
- [ ] Lock hanya critical section; tidak selama network call.
- [ ] `SpreadsheetApp.flush()` sebelum release lock.
- [ ] Retry hanya untuk error transient.
- [ ] Idempotensi untuk aksi yang bisa di-retry.
- [ ] Cursor/checkpoint disimpan berkala.
- [ ] Handler resume terpisah dari handler utama.
- [ ] Cleanup trigger hanya untuk trigger yang benar.
- [ ] Serialisasi aman (`Date`, `undefined`, `BigInt`, circular).
- [ ] Respons konsisten `{success, data, error, meta}`.
- [ ] Timezone konsisten (ISO UTC untuk transport).
- [ ] Kuota tidak terlampaui oleh desain.
- [ ] Change minimal sudah terpakai; tanpa boilerplate/flexibility/opsional tanpa kebutuhan yang jelas.
- [ ] Logika non-trivial punya small test/assert; logika trivial tidak wajib.

---

## 5. Review Kode — UX

- [ ] Loading state untuk aksi > 300 ms.
- [ ] Progress untuk operasi > 10 detik.
- [ ] Tombol disabled + `aria-busy` saat proses.
- [ ] `aria-live` untuk status; `role="alert"` untuk error.
- [ ] Error menjelaskan langkah berikutnya + `requestId`.
- [ ] Aksi destruktif dikonfirmasi.
- [ ] Empty/success/partial state ada.
- [ ] Form punya label dan validasi.
- [ ] Keyboard/focus berfungsi.
- [ ] Kontras dan target sentuh memadai.
- [ ] Mobile diuji.
- [ ] `Intl` untuk tanggal/angka.

---

## 6. Sebelum Deploy

- [ ] `node --check` lulus untuk semua `.gs`.
- [ ] `npx eslint .` lulus.
- [ ] `npx prettier --check .` lulus.
- [ ] `node scripts/audit-gas.mjs .` tidak ada temuan P0.
- [ ] Unit/contract test lulus.
- [ ] Test manual di `/dev` lulus.
- [ ] Test dengan akun non-owner/anonymous (jika relevan).
- [ ] Test data kosong, besar, invalid.
- [ ] Test timeout/resume.
- [ ] Test XSS/webhook replay.
- [ ] Test timezone.
- [ ] Scope diuji; re-consent jika berubah.
- [ ] Config prod diisi.
- [ ] Migrasi data siap (jika ada).
- [ ] Versi dibuat (`clasp version`).
- [ ] Deployment ID dicatat.
- [ ] Rollback plan siap dan diuji.
- [ ] Monitoring/alert siap.
- [ ] Komunikasi pengguna siap (jika ada perubahan).

---

## 7. Setelah Deploy

- [ ] Smoke test di produksi.
- [ ] Cek error rate di Cloud Logging/dashboard.
- [ ] Cek durasi eksekusi.
- [ ] Cek trigger aktif.
- [ ] Cek kuota.
- [ ] Cek job berjalan/pause/resume.
- [ ] Catat rilis di changelog.
- [ ] Pantau 24–72 jam pertama.

---

## 8. Insiden

- [ ] Triage: apa, sejak kapan, siapa terdampak.
- [ ] Containment: disable deployment / pause trigger / rotate secret / revoke token.
- [ ] Simpan bukti (log redacted).
- [ ] Mitigasi: rollback/perbaikan config/restart.
- [ ] Verifikasi data dan duplikasi.
- [ ] Komunikasi ke pengguna/legal jika data pribadi terdampak.
- [ ] Post-mortem: akar masalah, perbaikan, test baru.
- [ ] Jangan refactor besar saat insiden.

---

## 9. Refactor

- [ ] Entry point diinventarisasi.
- [ ] Baseline behavior dicatat.
- [ ] Characterization test dibuat.
- [ ] Versi/deployment saat ini disimpan.
- [ ] Wrapper publik dibuat.
- [ ] Satu modul per langkah.
- [ ] Return shape tidak berubah tanpa persetujuan.
- [ ] Trigger/scope/config manual didokumentasikan.
- [ ] Test + perbandingan baseline per langkah.
- [ ] Rollback per langkah mungkin.
- [ ] Refactor tetap behavior-preserving (baseline); prinsip minimal change hanya untuk kode baru.

---

## 10. Kepatuhan Data

- [ ] Data minimization diterapkan.
- [ ] Tujuan dan dasar hukum jelas.
- [ ] Retensi ditetapkan dan dijalankan.
- [ ] Akses dibatasi (least privilege).
- [ ] PII tidak masuk log/cache/URL.
- [ ] DPA/pihak ketiga ditinjau.
- [ ] Cross-border transfer dipahami.
- [ ] Proses hak subjek (akses/koreksi/hapus) ada.
- [ ] Insiden: runbook dan notifikasi.
- [ ] Verifikasi OAuth untuk aplikasi publik.
- [ ] Privacy policy tersedia (jika publik).

---

## 11. Red Flags — Berhenti

- Endpoint publik tanpa autentikasi untuk data sensitif.
- Secret di kode/repo/log/HTML.
- `<?!= ?>` untuk data pengguna.
- Fungsi admin tanpa cek otorisasi.
- Lock selama network call.
- Trigger utama dihapus oleh cleanup.
- Retry tanpa idempotensi.
- Data pribadi dikirim ke API pihak ketiga tanpa DPA.
- Refactor besar tanpa baseline/rollback.
- Permintaan melanggar hukum atau kebijakan Google.
