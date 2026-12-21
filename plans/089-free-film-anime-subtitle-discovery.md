# Plan 089: Cari subtitle gratis untuk film dan episode anime

Status: Jalur pertama diimplementasikan. Pada 22 Desember 2026 konfigurasi SubDL disederhanakan menjadi satu `SUBDL_API_KEY` server; uji GUI Android/desktop masih tertunda.

## Implementasi saat ini

- Migrasi 038 menyimpan nama file sumber pada upload baru, trek pribadi, serta hubungan trek yang dipromosikan admin. Tabel kredensial dari rancangan lama tetap ada agar migrasi historis tidak diubah, tetapi tidak lagi dipakai oleh aplikasi.
- Server membaca satu `SUBDL_API_KEY` dari `.env`; halaman **Subtitles** web hanya menampilkan status. Pemutar web menyediakan **Find subtitles**; pengguna dapat mencari, memilih satu berkas dan memutar trek pribadi. Admin dapat memilih **Share** untuk menjadikan trek bersama setelah konfirmasi.
- Endpoint memakai izin folder yang sama dengan media, membatasi pencarian per akun, menyimpan kandidat 10 menit di Redis, dan membatasi host serta ukuran unduhan. Paket ZIP tidak diimpor.
- Desktop menggabungkan trek bawaan dan trek pribadi melalui API; Android menyediakan pemilih dan overlay WebVTT pada pemutar video dalam aplikasi. Saat subtitle dipilih, fullscreen native Expo Video dinonaktifkan agar teks overlay tidak hilang. Perlu uji GUI untuk menetapkan alur fullscreen yang tetap mendukung subtitle.
- Nama file asli hanya tersedia pada upload sesudah migrasi. Uji langsung dengan kunci penyedia menunjukkan endpoint akun diterima, pencarian film menghasilkan kandidat, dan satu berkas subtitle dapat diunduh. Alur Cari → Impor di aplikasi tetap perlu diuji secara interaktif.
- Migrasi 039 menyimpan tipe subtitle, judul serial, tahun, season, episode, nomor absolut, IMDb ID, dan TMDB ID. Admin dapat memperbaikinya dari Edit Media; pencarian memakai ID bila ada, lalu nama file asli atau judul. Nomor episode juga ditarik dari nama rilis umum seperti `S01E03` dan `1x03`.
- Admin dapat mencari SubDL langsung dari editor media. Android dapat mencari, memilih, dan mengimpor kandidat memakai kunci server yang sama.
- Impor per akun/media/berkas dikunci sementara di Redis untuk mencegah unduhan ganda yang berjalan bersamaan.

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

Gratis untuk diunduh tidak otomatis berarti bebas didistribusikan ulang; simpan trek hasil pencarian untuk penggunaan akun yang memilihnya, dan tampilkan sumbernya. Pencarian mengirim judul/metadata rilis ke penyedia hanya setelah pengguna menekan Cari; berkas video dan isi media tidak diunggah ke penyedia.

## Alur pengguna

1. Administrator memasang `SUBDL_API_KEY` di `.env` server. Pengguna dapat melihat status ketersediaan di web Settings → Subtitles; tidak ada form kunci pada klien.
2. Pada menu subtitle pemutar web, tombol **Cari subtitle** membuka panel untuk video aktif. Bahasa awal: Indonesia dan Inggris; Jepang ditawarkan untuk episode anime. Pencarian mengisi judul dan tipe dari media, lalu pengguna bisa membetulkan judul, tahun, season, episode, atau nomor episode absolut sebelum mencari ulang.
3. Hasil menampilkan bahasa, judul/episode, rilis, format, hearing-impaired, serta tingkat kecocokan. Hasil tanpa kecocokan episode yang jelas tidak ditandai “pasti cocok”. Pengguna memilih satu berkas; tidak ada unduh massal otomatis atau impor hasil pertama secara diam-diam.
4. Subtitle pilihan disimpan **untuk akun dan media tersebut** agar dapat dipakai lagi tanpa menghabiskan kuota unduhan pada setiap pemutaran. Daftar subtitle pemutar menggabungkan trek bawaan/perpustakaan dan trek pribadi dengan label sumber. Admin dapat mempromosikan trek yang sudah diperiksa ke perpustakaan bersama melalui alur terpisah.
5. Jika hasil tidak cocok atau kuota habis, UI menjelaskan penyebabnya dan tetap menyediakan subtitle internal atau upload manual oleh admin. Tidak menjanjikan bahwa setiap film/anime memiliki subtitle Indonesia.

## Rancangan teknis

1. Tambahkan `original_filename` pada `media_assets` dan isi saat upload/replacement berikutnya. Berkas lama tetap `NULL`; jangan mengisi dari nama penyimpanan `<id>.<ext>`. Simpan metadata pencocokan opsional per media: jenis film/episode, judul serial, tahun, season, episode, nomor absolut, dan IMDb/TMDB ID jika tersedia. Jangan menganggap `track_order` sebagai nomor episode tanpa konfirmasi.
2. Buat adapter penyedia di server untuk SubDL v2: pencarian dengan ID eksternal jika tersedia, lalu nama file asli, lalu judul yang dapat dikoreksi. Beri skor dari kecocokan ID, season/episode, rilis, bahasa, dan format; hasil ambigu tetap membutuhkan pilihan manusia. Batasi bahasa dan jumlah hasil. Tidak ada panggilan penyedia pada setiap render pemutar; pencarian hanya ketika diminta, dengan cache pendek per akun/media/kueri.
3. API terautentikasi dan terikat izin folder: `GET /api/media/:id/subtitle-candidates` untuk hasil yang dinormalisasi; `POST /api/media/:id/subtitle-candidates/import` dengan token kandidat berumur pendek, bukan URL bebas; `GET /api/media/:id/my-subtitles` dan endpoint berkas pribadi. Semua memverifikasi akses media. Hanya admin yang boleh mempromosikan trek menjadi `media_subtitles` bersama. Kunci server tidak pernah dicatat di log atau respons API.
4. Tambahkan tabel trek subtitle pribadi dengan `user_id`, `media_id`, provider, ID berkas penyedia, bahasa, format, path VTT/ASS, waktu impor, dan kendala unik untuk mencegah unduhan ganda. Biarkan `GET /api/media/:id/subtitles` lama tetap kompatibel. Klien menggabungkan dua daftar dengan kunci UI bernamespace seperti `library:12` dan `mine:7`; jangan mengasumsikan ID dari dua tabel bisa dibandingkan sebagai satu integer.
5. Unduhan hanya dari host penyedia yang diizinkan, termasuk redirect yang divalidasi. Terapkan batas ukuran respons, batas jumlah/ukuran berkas ZIP, dan hanya terima SRT/VTT/ASS/SSA yang valid. Pilih tepat satu berkas untuk episode; gunakan pipeline normalisasi WebVTT/ASS yang sama dengan upload manual dan sanitasi teks sebelum render. Simpan berkas dan baris DB secara aman, bersihkan berkas gagal/orphan, serta hapus trek pribadi ketika media atau akun dihapus.
6. Tangani `429`, kuota harian, kunci salah, timeout, dan hasil kosong sebagai state UI yang berbeda. Batasi pencarian per akun di server; jangan mengulang permintaan berkuota secara otomatis. UI menampilkan sisa kuota hanya bila penyedia mengirimkannya. Jangan menampilkan tautan video, torrent, atau sumber film dari hasil penyedia.

## Urutan implementasi

1. **Server dan web: diimplementasikan.** Satu kunci penyedia pada server, adapter SubDL, pencarian/preview, impor pribadi, dan pemilihan trek di pemutar web. Adapter teruji langsung; alur aplikasi terautentikasi masih perlu uji GUI.
2. **Admin web: diimplementasikan.** Kandidat dapat dicari dari editor; impor bersama memakai konfirmasi. Metadata film/episode bisa diperbaiki. Pemeriksaan GUI masih tertunda.
3. **Desktop dan Android: diimplementasikan, uji GUI tertunda.** Desktop menggabungkan trek pribadi. Android memiliki pemilih, overlay VTT, dan pencarian dari API yang sama; tidak ada pengaturan kunci pada klien.
4. **Penyedia cadangan: dievaluasi, belum diintegrasikan.** OpenSubtitles.com REST dan Jimaku membutuhkan kunci tambahan dan tes respons nyata.

## Kriteria penerimaan

- Pencarian film dengan judul/ID benar menampilkan kandidat yang relevan; pencarian episode anime tidak mencampur season atau nomor episode lain sebagai kecocokan pasti. Media lama tanpa nama file asli tetap dapat dicari dengan judul/metadata yang dikoreksi.
- Pengguna biasa hanya dapat mencari dan membuka subtitle pada media/folder yang boleh diakses. Trek pribadi akun A tidak terlihat oleh akun B; admin dapat menambah trek bersama tanpa merusak trek bawaan.
- Memilih hasil yang sama dua kali tidak mengunduh ulang. ZIP multi-file tidak memasukkan semua episode sekaligus. Subtitle SRT/ASS terpilih dapat diputar sebagai VTT, dan ASS tetap tersedia bila klien mendukung gaya penuh.
- Kunci tidak tampil di respons, log, URL, atau browser storage. Respons provider `429`/kuota habis menampilkan pesan yang dapat ditindaklanjuti. Download dan ekstraksi memiliki batas ukuran dan tidak menerima URL arbitrer.
- Tes adapter menggunakan respons fixture, termasuk hasil salah episode, ZIP berbahaya, kuota habis, dan akses akun/folder. Jalankan `npm run test:server`, `npm run test:web`, `npm run test:mobile`, `npm run lint`, `npm run build`, serta tes desktop saat tahap kliennya dikerjakan. Uji manual dengan kunci gratis milik penguji dan media yang berhak digunakan; jangan menggunakan kuota penyedia pada CI.

## Batas tahap pertama

Tidak ada penerjemahan AI, pencarian film bajakan, scraping web, atau impor otomatis untuk seluruh pustaka. Ketersediaan bahasa bergantung pada unggahan komunitas dan kuota penyedia.
