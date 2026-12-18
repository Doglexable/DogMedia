# Plan 084: Kunci scroll halaman belakang saat modal web terbuka

Status: diimplementasikan; penerimaan manual browser masih tertunda. Cakupan hanya web.

## Hasil implementasi

- `web/src/utils/modal-scroll-lock.js` menyimpan posisi scroll dan gaya inline halaman, mengunci `html` serta `body`, dan menghitung pemilik lock. Pelepasan lock dalam urutan apa pun baru memulihkan scroll setelah pemilik terakhir selesai.
- Profile, Settings, share, dialog konfirmasi, editor admin, dialog selesai playback, panduan Dashboard, dan full player memakai hook yang sama. Perubahan `body.style.overflow` lokal sudah dihapus.
- Area isi modal yang panjang tetap bisa digulir dengan batas `100dvh` dan `overscroll-behavior: contain`, termasuk daftar avatar, lirik, dan trek yang bersarang.
- Uji utilitas mencakup pemulihan gaya/posisi, dua modal bertumpuk dalam kedua urutan penutupan, dan cleanup berulang. `npm run test:web` (394 tes), `npm run lint`, dan `npm run build` lulus pada 2026-12-19. Uji manual wheel, trackpad, dan sentuhan pada browser nyata belum dijalankan.

## Masalah yang teramati

- `ProfileModal`, `SettingsModal`, `FavoriteShareDialog`, dan `MusicReelDialog` memasang overlay tetap, tetapi tidak mengunci scroll halaman belakang.
- `ConfirmationDialog`, `AudioShareDialog`, `CategoryManager`, dan full player mengubah `document.body.style.overflow` sendiri. Cleanup satu komponen bisa memulihkan scroll ketika overlay lain masih terbuka.
- Konten panjang di dalam modal dapat discroll. Saat posisi scroll modal mencapai atas/bawah, roda mouse, trackpad, atau sentuhan dapat meneruskan gerakan ke halaman belakang. Dialog yang pendek juga tidak boleh menggerakkan halaman belakang.
- Beberapa modal memiliki area scroll bersarang, misalnya daftar avatar dan kredit di Profile. Area ini tetap harus dapat discroll di dalam modal.

## Perilaku yang dituju

1. Selama paling sedikit satu modal yang bersifat `aria-modal="true"` terbuka, posisi halaman dan area scroll aplikasi di belakang overlay tetap diam. Modal dan area scroll di dalamnya tetap dapat digunakan. Overlay yang hanya berupa popover nonmodal, misalnya kontrol volume, tidak mengambil scroll lock.
2. Scroll lock tetap aktif saat modal kedua dibuka di atas modal pertama. Menutup modal teratas tidak melepaskan lock milik modal yang masih terbuka. Setelah modal terakhir ditutup, posisi scroll semula dan gaya inline yang ada sebelumnya dipulihkan.
3. Di tepi atas/bawah konten modal, wheel, trackpad, Page Up/Down, Space, dan swipe tidak menggulir halaman belakang. Tombol keyboard masih bekerja pada elemen yang fokus di dalam modal.
4. Perubahan ukuran viewport dan keyboard virtual pada perangkat sentuh tidak membuat modal tak terjangkau. Konten panjang tetap punya area scroll dengan tinggi maksimum sesuai `100dvh` dan safe area.

## Urutan implementasi

1. Inventaris semua overlay modal di `web/src/components/` dan `web/src/pages/`, termasuk portal ke `document.body` atau `document.fullscreenElement`. Catat pemilik scroll sebenarnya pada desktop dan mobile web: dokumen, kontainer layout, sidebar, serta full player.
2. Buat hook/utilitas scroll lock bersama dengan penghitung kepemilikan, agar beberapa modal dapat memakainya sekaligus. Simpan dan pulihkan gaya yang sudah ada serta posisi scroll. Jika kontainer aplikasi punya scroll sendiri, kunci kontainer itu juga; jangan mengandalkan `body` saja. Hindari listener global yang memblokir semua `touchmove`, karena itu akan mematikan scroll di dalam modal.
3. Terapkan hook pada modal utama: Profile, Settings, share/favorites, modal admin, dialog player, dan Confirmation. Pindahkan perubahan `body.style.overflow` lokal ke utilitas bersama. Full player harus memakai kepemilikan lock yang sama supaya modal di atasnya tidak membuka scroll saat ditutup.
4. Beri `overscroll-behavior: contain` pada area scroll modal yang tepat, termasuk area scroll bersarang. Pastikan overlay menangkap interaksi di luar dialog dan hanya area isi dialog yang menggulir. Untuk browser sentuh yang tetap meneruskan scroll, tambahkan penanganan terbatas pada batas scroll modal, bukan seluruh dokumen.
5. Verifikasi modal yang dibuka dari halaman panjang, modal bertumpuk, transisi full player, serta penutupan lewat tombol, Escape, klik backdrop, navigasi, dan unmount. Setelah overlay terakhir ditutup, halaman harus kembali pada posisi yang sama.

## Verifikasi dan kriteria selesai

- Uji hook: lock pertama, dua modal bertumpuk, cleanup dalam urutan berbeda, unmount, dan pemulihan gaya inline/posisi scroll.
- Uji komponen untuk modal yang sebelumnya belum mengunci scroll dan dialog yang sudah memiliki lock lokal.
- Uji manual pada halaman Dashboard yang panjang dengan wheel dan trackpad: modal pendek; Profile/Settings di posisi isi atas dan bawah; daftar/avatar/kredit bersarang; dialog konfirmasi di atas modal admin; share dialog; full player. Ulangi pada layar sempit dengan sentuhan.
- `npm run test:web`, `npm run lint`, dan `npm run build` lulus. Tidak ada scroll halaman belakang, loncatan posisi setelah modal ditutup, atau area modal yang kehilangan kemampuan scroll.
