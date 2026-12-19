# Plan 087: Pindahkan Profile dan Settings web ke halaman Settings

Status: Selesai (20 Desember 2026). Cakupan implementasi **hanya `web/`**. Tidak mengubah UI desktop atau mobile, API, database, maupun izin akun pada aplikasi lain.

## Hasil implementasi

- Halaman `/settings/profile`, `/settings/security`, `/settings/preferences`, dan `/settings/equalizer` sudah tersedia. Tombol avatar/Profile dan gear lama membuka rute yang sesuai. Menu aktif mengikuti URL dan riwayat browser.
- Form profil, keamanan, token, preferensi, dan EQ dipindahkan dari modal ke bagian halaman. Bot Tokens kemudian dipisahkan dari Security ke menu Integrations pada `/settings/bot-tokens`. Perubahan profil/EQ tetap tersimpan sebagai draft saat berpindah bagian, dan konfirmasi muncul ketika meninggalkan halaman dengan perubahan yang belum disimpan.
- Versi aplikasi dan aksi clear cache hanya tampil sekali; clear cache menggunakan dialog konfirmasi. Logout tetap berada di bagian Account.
- Verifikasi: `npm run test:web` (396 lulus), `npm run lint --workspace=web`, `npm run build --workspace=web`; browser lokal memeriksa route Security dan Bot Tokens, serta menu lengkap tanpa overflow pada lebar 500 px. Container web lokal sudah dibangun ulang.

## Tujuan

Jadikan isi modal Profile dan Settings sebagai halaman Settings web dengan menu yang jelas. Tombol yang sudah ada tetap menjadi titik masuk: avatar/Profile membuka menu akun, sedangkan tombol gear Settings membuka preferensi aplikasi. Halaman bisa dibuka lewat URL langsung dan mengikuti riwayat browser.

## Keadaan sekarang

- `web/src/components/library-shell.jsx` menyimpan `profileOpen` dan `settingsOpen`, lalu memasang `ProfileModal` dan `SettingsModal`. Avatar sidebar dan tab Profile pada navigasi bawah membuka modal Profile; tombol gear sidebar membuka modal Settings.
- `web/src/components/profile-modal.jsx` memiliki tab Profile dan Security, perubahan username/avatar/password, pengelolaan stream token, logout, versi aplikasi, dan clear cache.
- `web/src/components/settings-modal.jsx` memiliki tab Preferences dan Audio Equalizer. Preferensi disimpan langsung melalui `setAppSetting()`, sedangkan EQ mempunyai perubahan lokal dan tombol simpan ke akun. Modal ini juga memiliki versi aplikasi dan clear cache dengan perilaku yang berbeda dari modal Profile.
- Semua route aplikasi terautentikasi berada di `ProtectedApp` dalam `LibraryShell` dan `GlobalPlayerProvider`. Halaman Settings dapat ditambahkan di sana agar sidebar dan player tetap hidup saat berpindah menu.

## Struktur halaman yang dituju

| URL web | Menu | Konten |
| --- | --- | --- |
| `/settings/profile` | Account → Profile | Identitas akun, username, avatar, dan credits avatar |
| `/settings/security` | Account → Security | Ganti password |
| `/settings/bot-tokens` | Integrations → Bot Tokens | Kelola stream token untuk bot |
| `/settings/preferences` | App → Preferences | Pengaturan aplikasi dan playback yang sekarang ada di modal Settings |
| `/settings/equalizer` | App → Audio EQ | Equalizer dan simpan preset ke akun |

`/settings` mengalihkan ke `/settings/profile`. Menu Account dan App tampil sebagai navigasi halaman; pada layar sempit tampil sebagai daftar/tab yang mudah digulir tanpa menumpuk modal. Versi aplikasi dan **satu** aksi clear cache ditempatkan di bagian bawah halaman Settings. Logout berada di bagian Account. Tidak ada tab Profile/Security atau Preferences/EQ kedua di dalam konten.

## Langkah implementasi

1. Buat halaman `web/src/pages/Settings.jsx` dan route terautentikasi di `web/src/components/protected-app.jsx`. Gunakan path sebagai sumber menu aktif, termasuk saat refresh, membuka URL langsung, dan tombol Back/Forward. Halaman menggunakan layout dan token tema web yang ada; konten panjang menggulir sebagai halaman, bukan overlay.
2. Pisahkan isi dan logika form dari pembungkus modal `profile-modal.jsx` dan `settings-modal.jsx` menjadi komponen bagian halaman. Pertahankan validasi username/password, `access.updateUser`, daftar avatar/credits, stream token, penyimpanan preferensi langsung, serta EQ lokal dan simpan ke akun. Hapus listener Escape, `role="dialog"`, backdrop, close button, dan `useModalScrollLock` khusus kedua modal setelah trigger tidak lagi memakainya.
3. Ubah handler tombol lama di `library-shell.jsx`: avatar sidebar dan Profile navigasi bawah menuju `/settings/profile`; gear sidebar menuju `/settings/preferences`. Pertahankan ikon, label, lokasi tombol, perilaku sidebar compact/offcanvas, dan penutupan sheet mobile. Tanda aktif berasal dari route Settings, bukan state modal. Jangan menambah menu Settings ke master admin karena halaman ini tersedia bagi semua akun web.
4. Satukan dua aksi clear cache yang kini berbeda. Tetapkan tindakan yang eksplisit pada UI: hapus cache aplikasi dan data lokal yang aman dibuang, pertahankan sesi login serta pilihan tema, lalu muat ulang. Gunakan modal konfirmasi web yang sudah ada sebelum pembersihan. Tampilkan versi aplikasi sekali. Letakkan logout di Account dan pertahankan `access.logout()` beserta pelepasan lease playback yang sudah berjalan.
5. Pertahankan draft username/avatar/password dan EQ saat berpindah menu di halaman Settings. Jika pengguna akan keluar dari halaman dengan perubahan yang belum disimpan, gunakan konfirmasi custom yang menjelaskan perubahan akan hilang. Preferensi yang memang disimpan langsung tidak perlu konfirmasi. Setelah simpan berhasil, sinkronkan data akun dan status EQ tanpa reload.
6. Perbarui atau hapus tes modal lama yang sudah tidak relevan. Tambah tes route dan trigger: URL langsung tiap menu, avatar/gear/menu bawah mengarah benar, Back/Forward dan active state, save profil/EQ, validasi password, token, cache/logout, serta perpindahan menu dengan draft. Uji visual desktop dan layar sempit, termasuk sidebar compact dan player yang sedang berjalan.

## Kriteria selesai

- Seluruh fungsi kedua modal tersedia di halaman Settings web. Tombol Profile dan Settings lama tetap ada dan membuka menu yang tepat; tidak ada modal Profile/Settings yang tersisa.
- Pergantian menu, refresh, URL langsung, dan riwayat browser menampilkan konten serta tanda aktif yang konsisten. Pemutaran yang sedang berjalan tidak terputus hanya karena berpindah menu.
- Profil, password, token, preferensi, EQ, clear cache, dan logout tetap bekerja sesuai kontrak saat ini. Versi dan clear cache hanya tampil sekali; perubahan yang belum disimpan tidak hilang diam-diam.
- `npm run test:web`, `npm run lint --workspace=web`, dan `npm run build --workspace=web` lulus. Tidak ada perubahan pada `mobile/`, `desktop/`, `server/`, atau migrasi.
