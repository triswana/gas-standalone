# UX & Accessibility

Tujuan: membuat web app GAS yang tidak membingungkan, tidak membeku, bisa dipakai di mobile dan keyboard, serta jujur saat terjadi masalah.

---

## 1. Prinsip Dasar

1. **Respons instan.** Setiap klik harus memberi umpan balik < 100 ms.
2. **Jangan biarkan layar membeku.** Operasi > 300 ms butuh loading state; > 10 detik butuh progress.
3. **Jelaskan status.** Pengguna harus tahu: sedang apa, sudah berapa lama, apa yang harus dilakukan.
4. **Error yang berguna.** Bukan "Terjadi kesalahan", tetapi apa yang gagal, mengapa, dan langkah berikutnya.
5. **Aman dari salah klik.** Aksi destruktif butuh konfirmasi dan, jika mungkin, undo.
6. **Bisa diakses.** Keyboard, screen reader, kontras, target sentuh, bahasa.

---

## 2. State Machine UI

Setiap aksi async minimal punya state:

```text
IDLE → LOADING → SUCCESS
              ↘ ERROR → (RETRY) → LOADING
```

Untuk job panjang:

```text
IDLE → QUEUED → RUNNING(progress) → DONE
                                ↘ PAUSED → RESUME → RUNNING
                                ↘ FAILED → RETRY/ESCALATE
```

Tampilkan state secara eksplisit. Jangan hanya mengganti teks tombol tanpa status.

---

## 3. Pola `google.script.run`

`google.script.run` tidak mengembalikan Promise. Bungkus sendiri:

```html
<script>
  function runGas(fnName, ...args) {
    return new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(resolve)
        .withFailureHandler((err) => reject(err))
        [fnName](...args);
    });
  }
</script>
```

Aturan:

- Selalu pasang `withFailureHandler`.
- `[fnName]` dinamis praktis, tetapi bukan kontrol keamanan. Batasi fungsi yang boleh dipanggil dengan allowlist eksplisit; otorisasi sebenarnya tetap di server.
- Jangan mengandalkan nilai `null` untuk kegagalan; kegagalan memanggil failure handler dengan error.
- Maksimal 10 panggilan bersamaan; antrekan sisanya.
- Konversi `Date` ke ISO string sebelum dikirim.
- Jangan kirim `undefined`; gunakan `null`.
- Jangan kirim `Function`, DOM element, `BigInt`, atau objek dengan referensi sirkular.

---

## 4. Loading & Progress

### 4.1 Loading singkat

```html
<button id="save" type="button" aria-busy="false">Simpan</button>
<p id="status" role="status" aria-live="polite"></p>
```

```js
async function onSave() {
  const btn = document.getElementById('save');
  const status = document.getElementById('status');
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  status.textContent = 'Menyimpan…';
  try {
    const result = await runGas('saveRecord', getFormData());
    status.textContent = result.success ? 'Tersimpan.' : result.error.message;
  } catch (err) {
    status.textContent = 'Gagal menyimpan. Coba lagi.';
  } finally {
    btn.disabled = false;
    btn.setAttribute('aria-busy', 'false');
  }
}
```

### 4.2 Progress job panjang

- Kembalikan `jobId` segera.
- Polling status setiap 2–5 detik (jangan lebih cepat; boros kuota).
- Tampilkan `processed/total`, persentase, dan estimasi.
- Beri tombol **Batalkan** jika aman.
- Jelaskan bahwa pengguna boleh menutup halaman jika job berjalan di server.

```js
async function pollJob(jobId) {
  for (;;) {
    const res = await runGas('getJobStatus', jobId);
    if (!res.success) throw new Error(res.error.message);
    renderProgress(res.data);
    if (res.data.status === 'DONE' || res.data.status === 'FAILED') return res.data;
    await new Promise((r) => setTimeout(r, 3000));
  }
}
```

---

## 5. Error UX

Tiga level:

| Level | Contoh | Tampilan |
|---|---|---|
| Field | "Email tidak valid" | Di bawah field, `aria-describedby` |
| Aksi | "Gagal menyimpan, coba lagi" | Banner/`role="alert"` |
| Halaman | "Aplikasi tidak dapat dimuat" | Halaman error dengan `requestId` |

Format pesan:

```text
Apa yang terjadi + mengapa (jika aman) + apa yang harus dilakukan + kode referensi
```

Contoh:

> Gagal menyimpan invoice. Koneksi ke layanan pembayaran terputus. Periksa koneksi lalu coba lagi. Referensi: `req_8f2c1a`.

Jangan tampilkan stack trace, nama tabel internal, token, atau email pemilik.

---

## 6. Konfirmasi & Undo

- Aksi destruktif: hapus, kirim massal, timpa data, revoke akses.
- Gunakan dialog dengan nama objek yang jelas: "Hapus invoice INV-2026-001?".
- Tombol destruktif jangan menjadi default focus.
- Sediakan **Batal**.
- Untuk aksi yang bisa dibatalkan, sediakan undo dengan window terbatas (mis. 10 detik) daripada konfirmasi berlebihan.

Jangan memakai `confirm()` bawaan untuk alur kompleks; gunakan dialog yang accessible.

---

## 7. Aksesibilitas (WCAG 2.2 AA Praktis)

### 7.1 Struktur

- Satu `<h1>` per halaman; heading berurutan.
- Gunakan landmark: `<header>`, `<main>`, `<nav>`, `<footer>`.
- `lang="id"` (atau sesuai bahasa) di `<html>`.
- Form: setiap input punya `<label for>`; jangan hanya placeholder.
- Tabel data: `<th scope="col">`, caption jika perlu.

### 7.2 Keyboard

- Semua kontrol bisa dicapai dengan Tab.
- Urutan fokus logis.
- Fokus terlihat jelas (jangan `outline: none` tanpa pengganti).
- Dialog: fokus masuk ke dialog, `Escape` menutup, fokus kembali ke pemicu.
- Jangan membuat `<div>` clickable tanpa `role`, `tabindex`, dan handler keyboard.

### 7.3 Screen reader

- Status: `role="status"` + `aria-live="polite"`.
- Error: `role="alert"` atau `aria-live="assertive"` (gunakan hemat).
- Loading: `aria-busy="true"` pada region yang berubah.
- Ikon dekoratif: `aria-hidden="true"`.
- Tombol ikon: `aria-label`.
- Progress: `<progress>` atau `role="progressbar"` dengan `aria-valuenow/min/max`.

### 7.4 Visual

- Kontras teks ≥ 4.5:1; teks besar ≥ 3:1.
- Jangan mengandalkan warna saja untuk status.
- Target sentuh ≥ 44×44 px.
- Font minimal 16 px untuk body.
- Dukung zoom 200% tanpa kehilangan konten.
- `prefers-reduced-motion`: kurangi animasi.

### 7.5 Form

- `autocomplete` yang tepat (`email`, `name`, `tel`).
- `inputmode` untuk angka/telepon.
- Pesan validasi terhubung dengan `aria-describedby`.
- Jangan reset form diam-diam saat error.

---

## 8. Mobile

- `<meta name="viewport" content="width=device-width, initial-scale=1">` (via `HtmlOutput.addMetaTag` jika perlu).
- Layout satu kolom; hindari tabel lebar tanpa scroll container.
- Tombol aksi utama mudah dijangkau.
- Jangan mengandalkan hover.
- Uji di layar 360 px.
- Perhatikan keyboard virtual menutupi input.

---

## 9. Internasionalisasi & Timezone

- Deteksi bahasa: `Session.getActiveUserLocale()` di server, kirim ke client.
- Format tanggal/angka: `Intl.DateTimeFormat` / `Intl.NumberFormat`.
- Kirim timezone dari server (`Session.getScriptTimeZone()` atau timezone sheet).
- Simpan waktu sebagai ISO UTC; format saat tampil.
- Jangan hardcode nama bulan/hari.
- Dukung RTL jika perlu (`dir="rtl"`).

```js
const fmt = new Intl.DateTimeFormat(locale, {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: tz,
});
```

---

## 10. Performa Persepsi

- Tampilkan kerangka (skeleton) atau teks "Memuat…" segera.
- Optimistic UI hanya jika aman dan bisa di-rollback.
- Lazy-load data sekunder.
- Pagination/infinite scroll dengan batas.
- Jangan memuat library besar dari CDN tanpa alasan.
- Cache hasil yang mahal di client (memori) bila sesuai.

---

## 11. Keamanan UI

- Jangan `innerHTML` dengan data tidak tepercaya.
- Gunakan `textContent` untuk teks, `setAttribute` untuk atribut.
- Validasi URL sebelum `href`/`src`; tolak `javascript:` dan `data:`.
- Jangan menyimpan token di `localStorage` jika bisa dihindari; GAS web app biasanya memakai sesi Google.
- Jangan menaruh secret di HTML.
- Jangan menampilkan email pemilik script.

---

## 12. Checklist UX

- [ ] Setiap aksi punya loading state.
- [ ] Tombol disabled saat proses.
- [ ] `aria-busy`/`aria-live` dipasang.
- [ ] Progress untuk operasi > 10 detik.
- [ ] Error menjelaskan langkah berikutnya + `requestId`.
- [ ] Aksi destruktif dikonfirmasi; undo jika mungkin.
- [ ] Empty state informatif.
- [ ] Success state jelas.
- [ ] Form punya label dan validasi.
- [ ] Keyboard/focus berfungsi.
- [ ] Kontras dan target sentuh memadai.
- [ ] Mobile 360 px diuji.
- [ ] Tanggal/angka diformat dengan `Intl`.
- [ ] Timezone konsisten.
- [ ] Tidak ada `innerHTML` data mentah.
- [ ] Tidak ada secret/PII di client.
