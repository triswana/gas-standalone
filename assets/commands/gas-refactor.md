---
description: Refactor Google Apps Script secara bertahap dengan baseline dan rollback
agent: build
---

Gunakan skill `gas-standalone` dalam mode **REFACTOR**.

Target refactor:

$ARGUMENTS

Protokol wajib:

1. **Inventory entry point** yang tidak boleh berubah: `doGet`, `doPost`, trigger, target `google.script.run`, fungsi yang dipanggil library/API eksternal, dan global state.
2. **Baseline**: catat input/output contoh, efek samping, versi/deployment saat ini, dan buat characterization test bila memungkinkan.
3. **Rencana bertahap**: satu modul per langkah, wrapper publik dipertahankan, return shape tidak berubah.
4. **Implementasi**: ekstrak logika murni, tambahkan `_` untuk helper, ganti I/O loop dengan batch, tambahkan lock/idempotensi hanya jika perlu.
   - Untuk kode **baru** yang dihasilkan proses refactor, terapkan prinsip minimal change (ladder + tanpa boilerplate tanpa kebutuhan).
   - Untuk kode **lama** yang dimodifikasi, wajib behavior-preserving sesuai baseline; minimal change tidak menggantikan perlakuan baseline.
5. **Verifikasi per langkah**: `node --check`, lint, audit, test, bandingkan baseline, uji di deployment `/dev`.
6. **Tidak boleh**: mengganti nama/return shape tanpa persetujuan, memindahkan inisialisasi ke top-level, menghapus trigger tanpa audit, menambah scope tanpa re-consent, mencampur refactor dengan fitur baru besar.
7. **Output**: diff per langkah, alasan, verifikasi, perubahan manual (trigger/scope/config), dan rollback.

Jika ada risiko regresi yang tidak bisa diuji, hentikan dan tanyakan.
