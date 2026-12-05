---
description: Bangun modul Google Apps Script standalone yang aman, teruji, dan siap deploy
agent: build
---

Gunakan skill `gas-standalone` dalam mode **BUILD**.

Permintaan pengguna:

$ARGUMENTS

Langkah wajib:

1. Tentukan surface (web app, trigger, webhook, add-on, API) dan tanyakan hanya informasi kritis yang belum ada: pengguna, klasifikasi data, volume, auth, dan integrasi.
2. Jika GAS bukan pilihan tepat (mis. proses > 6 menit tanpa checkpoint, traffic tinggi, data sangat sensitif), hentikan dan tawarkan alternatif.
3. Tulis desain singkat: entry point, data contract, auth model, OAuth scopes minimal, threat model, failure model, UX states, dan rencana verifikasi.
4. Implementasikan backend-first dalam satu vertical slice:
   - prinsip minimal change: pilih rung pertama dari ladder (perlu ada? → codebase → stdlib → dependency → one-liner → minimum) yang _fully works_; selesaikan seluruh bagian change yang diminta (caller, test, fixture);
   - Dua tingkat generasi: _Tier 1 — Snippet/Patch_ untuk revisi kecil; _Tier 2 — Full Codebase_ untuk handover package pertama / permintaan eksplisit user.
   - namespace dan suffix `_` untuk internal;
   - validasi input dan otorisasi server-side;
   - batch/chunk, bukan I/O per baris;
   - lock hanya untuk critical section singkat;
   - logger terstruktur dengan redaksi;
   - respons `{success, data, error, meta}`.
5. Implementasikan UI (jika ada) dengan `runGas`, loading/error/empty/success state, `aria-live`, `textContent`, dan format `Intl`.
6. Verifikasi dengan `node --check`, lint/format, dan `node scripts/audit-gas.mjs`.
7. Berikan langkah deploy, rollback, config keys, dan risiko tersisa.

Jangan mengarang API, scope, atau kuota. Jika tidak yakin, verifikasi dokumentasi resmi atau katakan belum yakin.
