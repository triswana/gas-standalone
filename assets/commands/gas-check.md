---
description: Audit kode Google Apps Script tanpa mengubahnya; laporkan P0/P1/P2
agent: plan
---

Gunakan skill `gas-standalone` dalam mode **AUDIT**.

Target audit:

$ARGUMENTS

Aturan:

- Jangan mengubah kode kecuali diminta secara eksplisit.
- Baca file yang relevan dan cocokkan klaim dengan dokumentasi resmi.
- Laporkan temuan dengan format: tingkat, `file:line`, bukti, dampak, perbaikan.
- Urutkan P0 (berbahaya/memblokir), P1 (arsitektur/efektivitas), P2 (kualitas).
- Periksa minimal:
  - secret hardcoded dan kebocoran PII;
  - scope OAuth valid dan least privilege;
  - otorisasi setiap fungsi top-level tanpa `_`;
  - XSS (`<?!= ?>`, `innerHTML`), JSON bootstrap;
  - webhook HMAC/replay/idempotensi;
  - lock dan lost update, `flush` sebelum release;
  - I/O di loop, chunk, kuota, timeout/resume;
  - trigger cleanup dan handler resume terpisah;
  - serialisasi `Date`/`undefined`/circular/BigInt;
  - timezone, error publik, logging;
  - UX loading/error/empty/aksesibilitas;
  - retensi dan kepatuhan data;
  - bloated code / over-abstraction: pertanyaan "apakah ini perlu ada?" (ladder); hapus dead code/unused helper bila aman, catat sebagai P2.
- Sebutkan hal yang sudah baik agar tidak diubah tanpa alasan.
- Berikan urutan perbaikan yang aman dan dapat diverifikasi.
