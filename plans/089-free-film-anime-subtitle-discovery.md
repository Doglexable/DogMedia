# Plan 089: Cari subtitle gratis untuk film dan episode anime

Status: Jalur pertama diimplementasikan. Pada 22 Desember 2026 konfigurasi SubDL disederhanakan menjadi satu `SUBDL_API_KEY` server; uji GUI Android/desktop masih tertunda.

## Implementasi saat ini

- Migrasi 038 menyimpan nama file sumber pada upload baru dan trek pribadi lama. Tabel kredensial dari rancangan lama tetap ada agar migrasi historis tidak diubah, tetapi tidak lagi dipakai oleh aplikasi. Migrasi 040 mencatat asal SubDL pada trek bersama.
- Server membaca satu `SUBDL_API_KEY` dari `.env`; halaman **Subtitles** web hanya menampilkan status. Pemutar web menyediakan **Find subtitles**. User biasa dapat memakai subtitle yang belum tersedia selama sesi pemutaran tanpa menyimpannya ke database. Hanya admin dapat menyimpan atau mengganti trek bersama secara permanen.
- Endpoint memakai izin folder yang sama dengan media, membatasi pencarian per akun, menyimpan kandidat 10 menit di Redis, dan membatasi host serta ukuran unduhan. Paket ZIP tidak diimpor.
- Desktop menggabungkan trek bawaan dan trek pribadi lama melalui API; Android menyediakan pemilih dan overlay WebVTT pada pemutar video dalam aplikasi. Saat subtitle dipilih, fullscreen native Expo Video dinonaktifkan agar teks overlay tidak hilang. Perlu uji GUI untuk menetapkan alur fullscreen yang tetap mendukung subtitle.
- Nama file asli hanya tersedia pada upload sesudah migrasi. Uji langsung dengan kunci penyedia menunjukkan endpoint akun diterima, pencarian film menghasilkan kandidat, dan satu berkas subtitle dapat diunduh. Alur Cari → Impor di aplikasi tetap perlu diuji secara interaktif.
- Migrasi 039 menyimpan tipe subtitle, judul serial, tahun, season, episode, nomor absolut, IMDb ID, dan TMDB ID. Admin dapat memperbaikinya dari Edit Media; pencarian memakai ID bila ada, lalu nama file asli atau judul. Nomor episode juga ditarik dari nama rilis umum seperti `S01E03` dan `1x03`.
- Admin dapat mencari SubDL langsung dari editor media. Android dapat mencari dan memakai kandidat sementara; admin yang mengimpor dari Android menyimpan trek bersama memakai kunci server yang sama.
- Impor dikunci sementara di Redis untuk mencegah unduhan ganda yang berjalan bersamaan. Hasil sementara dibersihkan setelah respons; trek admin disimpan sebagai baris `media_subtitles` dan berkas media.

## Tujuan

Pengguna dapat mencari subtitle untuk video miliknya, menilai kecocokan bahasa dan episode, lalu memilih satu berkas untuk diputar. Film dan episode anime mengikuti alur yang sama, tetapi episode harus dicocokkan dengan nomor yang tepat. Pencarian dan unduhan memakai kunci API yang dikonfigurasi administrator server; fitur tidak mengandalkan layanan terjemahan berbayar atau scraping situs.

## Kondisi sebelum implementasi

- Server sudah mengekstrak subtitle internal video saat dibutuhkan dan melayani berkas WebVTT/ASS lewat `server/src/routes/subtitles.js`. Admin dapat mengunggah SRT, VTT, ASS, atau SSA; hasilnya masuk ke `media_subtitles` dan tersedia untuk semua akun yang boleh mengakses media.
- Web sudah memiliki menu pemilihan subtitle pada pemutar dan editor subtitle pada modal Edit Media. Desktop sudah membaca daftar subtitle dan menampilkannya. Android belum memiliki UI pemilihan subtitle atau jalur untuk memuat WebVTT/ASS.
- `media_assets.content_kind` membedakan `film` dan `video_episode`, dan ada `track_order`. Server menyimpan berkas upload sebagai `<mediaId>.<ext>`; nama file sumber asli tidak disimpan. Karena itu rilis, season, dan episode tidak bisa selalu disimpulkan dari media lama. `track_order` bukan jaminan nomor episode anime.

## Pilihan sumber

| Penyedia | Kegunaan | Keputusan |
| --- | --- | --- |
| [SubDL API v2](https://subdl.com/developers) | Mencari subtitle film, TV, dan anime melalui judul, IMDb/TMDB, nama berkas, season/episode, dan bahasa. | **Penyedia pertama.** Administrator mengatur satu kunci di server. Gunakan endpoint v2 resmi dan unduh satu berkas episode dari `unpack_files` bila hasil berupa paket season. |
| [OpenSubtitles.com REST API](https://opensubtitles.tawk.help/article/about-the-api) | Sumber cadangan untuk judul/bahasa yang tidak tersedia di SubDL. | Tahap berikutnya melalui adapter terpisah jika kebutuhan kredensial dan batas penggunaan sudah diverifikasi. Jangan memakai API `opensubtitles.org` lama karena [pihak OpenSubtitles menyatakan API tersebut ditutup](https://forum.opensubtitles.com/t/opensubtitles-org-api-final-shutdown-notice-for-non-vip-users/5045). |
| [Jimaku API](https://jimaku.cc/api/docs) | Kandidat tambahan untuk subtitle Jepang dan rilis anime. | Evaluasi setelah API, batas penggunaan, dan izin unduhan diverifikasi dengan dokumen penyedia yang dapat dibaca. Jangan memasukkannya ke MVP atau memakai scraping halaman. |

Evaluasi pada 20 Desember 2026: [OpenSubtitles.com REST](https://opensubtitles.tawk.help/article/getting-started) memerlukan API key tambahan. Batas unduh yang disebut dua halaman bantuannya berbeda, sehingga kuota harus dibaca dari respons saat integrasi dibuat. [Jimaku](https://jimaku.cc/api/docs) belum menyediakan dokumentasi yang bisa dibaca otomatis pada pemeriksaan ini; [panduan asbplayer](https://docs.asbplayer.dev/docs/guides/online-subtitles/) mengonfirmasi kebutuhan API key. Keduanya tidak diaktifkan sebagai fallback tanpa kunci dan verifikasi format respons nyata.

Administrator bertanggung jawab mengelola kunci dan kuota penyedia sesuai penggunaan server. Kunci tetap di `.env` server dan tidak pernah dikirim ke klien; Settings web hanya menampilkan status ketersediaan. Biaya dan kuota dapat berubah, sehingga batas yang tampil di UI harus berasal dari respons penyedia atau konfigurasi yang diverifikasi ulang, bukan angka permanen di kode.

Gratis untuk diunduh tidak otomatis berarti bebas didistribusikan ulang; administrator perlu memeriksa subtitle sebelum menyimpannya sebagai trek bersama. Pencarian mengirim judul/metadata rilis ke penyedia hanya setelah pengguna menekan Cari; berkas video dan isi media tidak diunggah ke penyedia.

## Alur pengguna

1. Administrator memasang `SUBDL_API_KEY` di `.env` server. Pengguna dapat melihat status ketersediaan di web Settings → Subtitles; tidak ada form kunci pada klien.
2. Pada menu subtitle pemutar web, tombol **Cari subtitle** membuka panel untuk video aktif. Bahasa awal: Indonesia dan Inggris; Jepang ditawarkan untuk episode anime. Pencarian mengisi judul dan tipe dari media, lalu pengguna bisa membetulkan judul, tahun, season, episode, atau nomor episode absolut sebelum mencari ulang.
3. Hasil menampilkan bahasa, judul/episode, rilis, format, hearing-impaired, serta tingkat kecocokan. Hasil tanpa kecocokan episode yang jelas tidak ditandai “pasti cocok”. Pengguna memilih satu berkas; tidak ada unduh massal otomatis atau impor hasil pertama secara diam-diam.
4. User biasa memakai subtitle pilihan selama pemutaran tanpa menyimpan berkas atau baris DB baru. Admin menyimpan pilihan ke trek bersama pada media, atau mengganti trek dengan bahasa yang sama. Trek bersama dapat dipakai ulang oleh semua akun yang memiliki akses tanpa mengunduh ulang dari SubDL. Trek pribadi dari impor lama tetap dapat dibaca.
5. Jika hasil tidak cocok atau kuota habis, UI menjelaskan penyebabnya dan tetap menyediakan subtitle internal atau upload manual oleh admin. Tidak menjanjikan bahwa setiap film/anime memiliki subtitle Indonesia.

## Rancangan teknis

1. Tambahkan `original_filename` pada `media_assets` dan isi saat upload/replacement berikutnya. Berkas lama tetap `NULL`; jangan mengisi dari nama penyimpanan `<id>.<ext>`. Simpan metadata pencocokan opsional per media: jenis film/episode, judul serial, tahun, season, episode, nomor absolut, dan IMDb/TMDB ID jika tersedia. Jangan menganggap `track_order` sebagai nomor episode tanpa konfirmasi.
2. Buat adapter penyedia di server untuk SubDL v2: pencarian dengan ID eksternal jika tersedia, lalu nama file asli, lalu judul yang dapat dikoreksi. Beri skor dari kecocokan ID, season/episode, rilis, bahasa, dan format; hasil ambigu tetap membutuhkan pilihan manusia. Batasi bahasa dan jumlah hasil. Tidak ada panggilan penyedia pada setiap render pemutar; pencarian hanya ketika diminta, dengan cache pendek per akun/media/kueri.
3. API terautentikasi dan terikat izin folder: `GET /api/media/:id/subtitle-candidates` untuk hasil yang dinormalisasi; `POST /api/media/:id/subtitle-candidates/import` dengan token kandidat berumur pendek, bukan URL bebas. User biasa menerima WebVTT sementara; admin menyimpan langsung ke `media_subtitles` atau mengganti trek yang dipilih. Endpoint trek pribadi tetap ada untuk data lama. Semua memverifikasi akses media. Kunci server tidak pernah dicatat di log atau respons API.
4. Migrasi 040 menambahkan provider dan ID berkas SubDL pada trek bersama untuk mengenali impor yang sudah disimpan. Biarkan `GET /api/media/:id/subtitles` lama tetap kompatibel. Klien masih menggabungkan trek bersama dengan trek pribadi lama tanpa mengasumsikan ID dari dua tabel bisa dibandingkan sebagai satu integer.
5. Unduhan hanya dari host penyedia yang diizinkan, termasuk redirect yang divalidasi. Terapkan batas ukuran respons, batas jumlah/ukuran berkas ZIP, dan hanya terima SRT/VTT/ASS/SSA yang valid. Pilih tepat satu berkas untuk episode; gunakan pipeline normalisasi WebVTT/ASS yang sama dengan upload manual dan sanitasi teks sebelum render. Simpan trek admin secara aman dan bersihkan berkas sementara setelah respons.
6. Tangani `429`, kuota harian, kunci salah, timeout, dan hasil kosong sebagai state UI yang berbeda. Batasi pencarian per akun di server; jangan mengulang permintaan berkuota secara otomatis. UI menampilkan sisa kuota hanya bila penyedia mengirimkannya. Jangan menampilkan tautan video, torrent, atau sumber film dari hasil penyedia.

## Urutan implementasi

1. **Server dan web: diimplementasikan.** Satu kunci penyedia pada server, adapter SubDL, pencarian, pemakaian sementara untuk user biasa, dan penyimpanan bersama oleh admin. Adapter teruji langsung; alur aplikasi terautentikasi masih perlu uji GUI.
2. **Admin web: diimplementasikan.** Kandidat dapat dicari dari editor; impor bersama memakai konfirmasi. Metadata film/episode bisa diperbaiki. Pemeriksaan GUI masih tertunda.
3. **Desktop dan Android: diimplementasikan, uji GUI tertunda.** Desktop menggabungkan trek pribadi. Android memiliki pemilih, overlay VTT, dan pencarian dari API yang sama; tidak ada pengaturan kunci pada klien.
4. **Penyedia cadangan: dievaluasi, belum diintegrasikan.** OpenSubtitles.com REST dan Jimaku membutuhkan kunci tambahan dan tes respons nyata.

## Kriteria penerimaan

- Pencarian film dengan judul/ID benar menampilkan kandidat yang relevan; pencarian episode anime tidak mencampur season atau nomor episode lain sebagai kecocokan pasti. Media lama tanpa nama file asli tetap dapat dicari dengan judul/metadata yang dikoreksi.
- Pengguna biasa hanya dapat mencari dan memakai sementara subtitle pada media/folder yang boleh diakses. Hanya admin dapat menambah atau mengganti trek bersama dari SubDL; trek pribadi lama akun A tidak terlihat oleh akun B.
- Memilih hasil yang sama dua kali tidak mengunduh ulang. ZIP multi-file tidak memasukkan semua episode sekaligus. Subtitle SRT/ASS terpilih dapat diputar sebagai VTT, dan ASS tetap tersedia bila klien mendukung gaya penuh.
- Kunci tidak tampil di respons, log, URL, atau browser storage. Respons provider `429`/kuota habis menampilkan pesan yang dapat ditindaklanjuti. Download dan ekstraksi memiliki batas ukuran dan tidak menerima URL arbitrer.
- Tes adapter menggunakan respons fixture, termasuk hasil salah episode, ZIP berbahaya, kuota habis, dan akses akun/folder. Jalankan `npm run test:server`, `npm run test:web`, `npm run test:mobile`, `npm run lint`, `npm run build`, serta tes desktop saat tahap kliennya dikerjakan. Uji manual dengan kunci gratis milik penguji dan media yang berhak digunakan; jangan menggunakan kuota penyedia pada CI.

## Batas tahap pertama

Tidak ada penerjemahan AI, pencarian film bajakan, scraping web, atau impor otomatis untuk seluruh pustaka. Ketersediaan bahasa bergantung pada unggahan komunitas dan kuota penyedia.
