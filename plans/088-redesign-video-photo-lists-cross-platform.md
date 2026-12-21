# Plan 088: Redesign katalog video dan foto di web, Android, dan desktop

Status: Sebagian berjalan (20 Desember 2026). Layout katalog telah diimplementasikan pada web, Android, dan desktop. Pemeriksaan visual pada perangkat/jendela nyata masih tertunda.

## Hasil implementasi awal

- Web: filter Video memakai kartu thumbnail 16:9 dengan durasi dan judul; filter Foto memakai grid thumbnail 4:3. Daftar musik/campuran tetap berupa baris. Virtualizer menghitung jumlah baris berdasarkan jumlah kolom dan lebar kontainer. Kartu video yang dilaporkan belum siap oleh server tidak dapat diputar. Koreksi visual: aturan grid baris lama sempat menyisakan kolom kosong di kanan thumbnail; kartu visual kini memakai lebar penuh. Label folder generik seperti “Film” dan garis rose di bawah gambar dihapus.
- Android: browse memiliki tombol siklus jenis media di kepala daftar, bukan deretan pill baru di bawah pencarian. Video dan foto memakai grid `FlatList` dengan dua kolom pada telepon dan tiga pada layar lebar; pencarian, folder, dan cursor mengirim filter jenis ke server. Video yang belum siap tidak dapat diketuk untuk diputar.
- Desktop: filter Video dan Photo memakai grid dengan artwork dari cache aplikasi; satu halaman visual dibatasi 24 item agar permintaan gambar tidak sebesar daftar trek 100 item. Model media membaca status playback dan mencegah pemutaran video yang belum siap.
- Verifikasi otomatis awal: `npm run test:web` (403 lulus), `npm run test:mobile` (180 lulus), lint web/mobile, build web, serta `cargo test --manifest-path desktop/Cargo.toml` (127 lulus). Hasil pemeriksaan lanjutan dicatat di bawah.

## Lanjutan verifikasi (20 Desember 2026)

- Filter Video/Foto kini langsung menampilkan grid tanpa panel Featured di atasnya pada web dan desktop. Loading memakai skeleton yang mengikuti bentuk kartu visual, dan empty state desktop membentang selebar grid.
- Tombol menu pada kartu Android memakai target sentuh 44×44 px; kartu web pada perangkat sentuh juga membesarkan target menu menjadi 44×44 px.
- Pengukuran virtualizer web direset ketika jenis media, jumlah kolom, atau lebar kontainer berubah. Hitungan galeri foto diuji pada lebar konten 350, 728, dan 1240 px; hasilnya 2, 4, dan 7 kolom. Kartu video masing-masing 1, 2, dan 4 kolom.
- Chromium headless dengan fixture yang memakai CSS asli memastikan pada lebar 1280 px kartu video 298 px dan thumbnail 296 px (selisih 2 px adalah border), serta pada konten selebar 350 px kartu 350 px dan thumbnail 348 px. Ini memverifikasi perbaikan kolom kosong di kanan thumbnail, tetapi bukan screenshot aplikasi terautentikasi.
- Gate ulang: `npm run test:web` 405 lulus, `npm run test:mobile` 180 lulus, `npm run lint` lulus, `npm run build --workspace=web` lulus, `cargo test --manifest-path desktop/Cargo.toml` 127 lulus.
- Pemeriksaan GUI Android dan desktop dengan media nyata masih tertunda: `adb devices` tidak menampilkan perangkat dan layanan aplikasi lokal pada port 8030/5173 tidak berjalan saat pemeriksaan. Status tetap **Sebagian berjalan** sampai kartu, viewer, fokus, scroll, dan fallback gambar diperiksa di runtime.

## Tujuan dan cakupan

Dogmedia adalah pustaka media pribadi. Pengguna harus bisa mengenali video dari gambarnya dan menelusuri foto secara visual, tanpa kehilangan konteks folder. Redesign berlaku pada daftar video dan foto di web, Android, dan desktop, termasuk hasil pencarian serta isi folder. Pemutar video dan viewer foto tetap menjadi tujuan saat item dibuka. Daftar musik tetap memakai pola baris.

## Kondisi kode saat ini

| Aplikasi | Daftar sekarang | Titik perubahan utama |
| --- | --- | --- |
| Web | `Dashboard.jsx` memilih filter media, lalu `VirtualMediaGrid` merender semua jenis media sebagai baris bernomor, berjudul, folder, tanggal, durasi. `media-card.jsx` tidak menampilkan thumbnail. Virtualizer menghitung tinggi baris 56/60 px. | `web/src/pages/Dashboard.jsx`, `web/src/components/dashboard/virtual-media-grid.jsx`, `media-card.jsx`, `web/src/vault-theme.css` |
| Android | `dashboard-screen.jsx` memakai satu `FlatList` dengan `MediaCard layout="row"` untuk seluruh hasil. Baris punya thumbnail kecil, tetapi foto dan video tetap dibaca seperti trek. | `mobile/src/screens/dashboard-screen.jsx`, `mobile/src/components/media-card.jsx`, tema mobile |
| Desktop | `library.rs` memakai `track-list` dan `media-track` untuk seluruh filter; daftar dibagi halaman 100 item. Ada cache artwork di `ui/mod.rs`, tetapi baris katalog tidak memakainya. | `desktop/src/ui/views/library.rs`, `desktop/assets/native.css`, jalur `ensure_artwork` |

API browse sudah menerima filter `video` dan `photo` serta cursor. Metadata yang terlihat mencakup `mime_type`, judul, folder, tanggal, durasi, dan akses thumbnail. Dimensi foto asli belum tampak sebagai bagian kontrak browse; audit sebelum memilih layout foto dengan tinggi variabel. Status kesiapan playback video pada Plan 086 perlu dibaca konsisten agar kartu yang belum playable tidak menawarkan aksi putar yang gagal.

## Acuan dan keputusan desain

| Acuan | Pola yang diambil | Penyesuaian untuk Dogmedia |
| --- | --- | --- |
| [YouTube: thumbnail dan judul](https://support.google.com/youtube/answer/12340300?hl=en) | Gambar dan judul adalah informasi pertama untuk memilih video. | Kartu video 16:9, judul maksimum dua baris, durasi di sudut gambar. Tidak meniru branding YouTube. |
| [Netflix: browse per jenis konten](https://help.netflix.com/en/node/47765) | Pintasan dan kelompok konten membantu menyaring katalog. | Filter Video/Photo yang ada menjadi penentu layout; hasil pencarian dan folder tetap terhubung dengan filter. Tidak membuat baris rekomendasi personal tanpa data. |
| [Google Photos: jelajah grid dan pembukaan foto](https://support.google.com/photos/answer/6220402?co=GENIE.Platform%3DAndroid&hl=en), [pilih banyak foto](https://support.google.com/photos/answer/14169846?hl=en-AU-u-fw-mon-mu-celsius) | Foto mengisi galeri rapat, lalu dibuka untuk dilihat lebih besar. | Grid foto tanpa metadata permanen di setiap ubin; judul/folder muncul saat hover, fokus, atau di viewer. Seleksi massal ditunda sampai aksi massal Dogmedia ditentukan. |

Identitas tetap Dogmedia: permukaan gelap/terang mengikuti tema, aksen rose hanya untuk item aktif/fokus. Kartu browse menampilkan isi media dan judul tanpa mengulang label folder generik. Konteks folder tetap tersedia di navigasi kategori. Konten pengguna menjadi pusat layar; tidak perlu hero promosi baru.

Token awal untuk prototipe, lalu petakan ke token light/dark yang ada: latar `#111214`, permukaan `#1D1E21`, teks `#F5F5F6`, teks sekunder `#A4A6AB`, aksen `#E11D48`, fokus `#FB7185`. Gunakan font display/body aplikasi saat ini dan angka utilitas monospace untuk durasi. Jangan menambah font jaringan hanya untuk grid.

## Bentuk layar yang dituju

1. **Video:** grid kartu 16:9 dengan thumbnail, badge durasi, judul, dan aksi tambahan yang muncul saat fokus/hover atau lewat tombol menu pada sentuh. Jangan menampilkan label folder generik di bawah judul. Episode/film tetap mengikuti urutan server ketika membuka folder; grid tidak mengubah urutan antrean. Posisi tonton hanya ditampilkan jika datanya memang tersedia.
2. **Foto:** grid thumbnail berukuran stabil agar virtualisasi dan pagination tetap ringan. Preview boleh dipotong (`cover`) dengan indikasi bahwa gambar penuh tersedia saat dibuka; viewer memakai gambar penuh (`contain`). Foto tidak menampilkan `duration: "-"` atau tombol `Play`. Ubin awal 1:1 di Android dan mendekati 4:3 di web/desktop; uji dengan potret, lanskap, panorama, dan gambar animasi. Grid justified/masonry dipertimbangkan setelah dimensi foto tersedia secara andal dan biayanya diukur.
3. **Semua media / hasil campuran:** pertahankan baris ringkas pada tahap awal. Ketika filter Video atau Foto aktif, pakai layout visual masing-masing. Hindari grid campuran yang membuat ukuran dan makna kartu tidak konsisten.
4. **Interaksi:** klik/tap item membuka player atau viewer yang ada. Label aksi foto “Lihat foto”, video “Putar video”; menu sekunder tetap tersedia. Queue hanya ditampilkan bila sesuai perilaku media saat ini. Kartu yang belum siap putar menunjukkan status jelas dan tidak memicu error stream. Loading, thumbnail gagal, hasil kosong, dan akhir pagination punya fallback.

Sketsa browse terfilter:

```text
Filter: Semua  Musik  [Video]  Foto       Cari…
Folder / jumlah item
┌────────── 16:9 ──────────┐  ┌────────── 16:9 ──────────┐
│ gambar             12:34 │  │ gambar              8:21 │
└──────────────────────────┘  └──────────────────────────┘
Judul video                   Judul video

Filter: Semua  Musik  Video  [Foto]
┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐
│ gambar │ │ gambar │ │ gambar │ │ gambar │
└────────┘ └────────┘ └────────┘ └────────┘
```

## Tahap implementasi

1. **Audit kontrak dan visual:** kumpulkan contoh video film/episode dan foto potret/lanskap dari data lokal tanpa menyalin file pribadi ke dokumen. Pastikan endpoint thumbnail dapat dipakai seluruh klien; tetapkan fallback, status playable, metadata tersedia, ukuran thumbnail, dan biaya memori. Dimensi foto atau posisi tonton yang belum ada dicatat sebagai peningkatan API terpisah.
2. **Web:** pecah renderer browse menjadi baris musik/campuran, grid video, dan grid foto. Buat kartu dengan fokus keyboard. Hitung virtualizer berdasarkan jumlah baris grid menurut lebar kontainer; pergantian kolom tidak boleh membuat posisi scroll dan load-more meloncat. Pertahankan search, filter, kategori, favorites, dan panel unggulan yang relevan. Skeleton mengikuti rasio kartu.
3. **Android:** gunakan `FlatList` grid untuk filter video/foto dengan jumlah kolom responsif dan `key` berbeda saat jumlah kolom berubah; musik/campuran tetap baris. Memoisasi `renderItem` dan style agar daftar panjang tidak memunculkan peringatan performa. Cache gambar tetap memakai `expo-image` dan `protectedMediaSource`. Menu aksi bisa disentuh tanpa bergantung pada long press.
4. **Desktop:** tampilkan grid video/foto di `library.rs` tanpa mengubah pemutar. Muat artwork untuk item yang terlihat saja melalui cache yang ada, dengan placeholder saat gagal. Tinjau pagination 100 item, fokus keyboard, scroll, dan jendela kecil. Hindari data URL gambar penuh untuk seluruh katalog; pakai cache artwork yang dibatasi.
5. **Penyelarasan:** samakan label, fallback, badge durasi, dan status belum siap di tiga klien, sambil mempertahankan pola interaksi native. Review screenshot pada tema terang/gelap dan input mouse, keyboard, sentuh. Seleksi massal foto dan grid aspect-ratio-aware menjadi peningkatan lanjutan.

## Kriteria penerimaan

- Filter Video menampilkan thumbnail 16:9 yang memenuhi lebar kartu, judul, durasi, dan aksi buka yang benar di tiga aplikasi; label folder generik tidak muncul di bawah judul. Filter Foto menampilkan galeri yang mudah dipindai dan membuka gambar penuh, tanpa metadata audio/video palsu.
- Search, folder, favorites, dan pagination tidak kehilangan atau menggandakan item ketika filter/ukuran layar berubah. Video yang belum playable tidak menawarkan play yang berakhir error.
- Thumbnail gagal dan jaringan lambat tidak menggeser kartu; hanya gambar di sekitar layar yang dimuat. Scroll katalog panjang tetap lancar dan memori desktop tetap terbatas.
- Aksi utama/menu bisa diakses dengan keyboard di web/desktop dan target sentuh Android cukup besar. Kontras/fokus terlihat di dua tema; animasi menghormati reduced motion.
- Gate: `npm run test:web`, `npm run test:mobile`, `npm run lint`, `npm run build`, `cargo test --manifest-path desktop/Cargo.toml`, serta pemeriksaan GUI desktop. Uji manual web 390/768/1280 px, Android telepon/tablet, desktop 720p/jendela sempit, foto potret/lanskap, dan video playable/belum siap.

## Dependensi dan batas

- Plan 086 menjadi sumber status playable yang benar. Redesign tidak boleh menganggap semua hasil browse langsung playable.
- Akses folder dan stream mengikuti izin server yang ada. Grid dasar tidak memerlukan endpoint atau hak akses baru.
- Plan 085 (video mini player freeze) terpisah; perubahan katalog tidak menyelesaikan pemutaran mini player.
