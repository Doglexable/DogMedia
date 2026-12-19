# Plan 086: Tampilkan film dan anime setelah rendition pertama siap diputar

Status: implementasi alur upload baru selesai; verifikasi playback browser dan penggantian sumber secara atomik masih terbuka. Cakupan utama: server dan web; aturan kesiapan berlaku untuk semua video baru, termasuk `film`, `video_episode`, dan `video`. Kontrak daftar media berlaku juga untuk mobile dan desktop.

## Hasil eksekusi 20 Desember 2026

- Migrasi `037` menambah `playback_status` dan `playback_error`. Media lama tetap `ready`; video baru dan penggantian file video masuk `preparing` sampai rendition pertama berhasil. User biasa tidak melihat item tersebut di daftar, browse, antrean otomatis, detail, sesi playback, stream, dan thumbnail. Admin tetap melihat status dan dapat retry.
- Finalization worker mengantrekan low di urgent lane untuk semua video baru. Low selalu dibuat meskipun bitrate sumber di bawah preset. Permintaan high yang tidak layak membuat low sebagai fallback. Jika low sudah siap, stream menyajikannya dan mengantrekan kualitas yang diminta. Validasi hasil memeriksa stream, codec, container, dan durasi.
- Uji langsung pada media `276`: `preparing → low processing → ready`, hasil MP4 4,83 detik berisi H.264 dan AAC 4,8 detik. Media senyap `275` juga menjadi `ready` dengan rendition low tanpa audio. Migrasi dijalankan dan layanan lokal dibangun ulang; audit database lokal menemukan 4 video, semuanya memiliki rendition siap, tanpa status `preparing`/`failed` tersisa.
- Penggantian file saat ini disembunyikan selama encode, sehingga file yang belum siap tidak tampil. Pergantian atomik yang mempertahankan playback versi lama selama proses baru masih perlu implementasi. Backfill video lama yang belum mempunyai rendition juga masih perlu audit dan reconcile. Uji dengar/seek dan kualitas pada browser, mobile, dan desktop masih perlu dilakukan.

## Temuan dari alur saat ini

1. `persistMediaUpload()` dan `replaceMediaFiles()` menulis `media_assets`, lalu hanya mengantrekan finalisasi. `processUploadCompletionJob()` menandai upload `completed` setelah langkah itu, bukan setelah normalisasi sumber atau rendition siap. `GET /api/media` dan `/browse` langsung membaca baris tersebut. Akibatnya kartu film/anime dapat muncul ketika sumber MKV masih diproses dan belum ada stream yang dapat dimainkan user biasa.
2. Finalisasi MKV untuk `film`/`video_episode` berjalan terpisah. Jika normalisasi gagal, `processMediaFinalizationJob()` mencatat peringatan dan mempertahankan sumber asli. Browser dapat menerima MKV atau MP4 dengan codec audio yang tidak didukung. Tanpa contoh file bermasalah, kegagalan codec/track ini masih hipotesis; jangan menyimpulkan semua video tanpa suara berasal dari encoder.
3. Rendition video memakai `-map 0:a:0?` (hanya audio pertama). `validateEncodedStreams()` membuktikan keberadaan stream audio jika sumber punya audio, tetapi belum membuktikan codec hasil, durasi yang wajar, atau bahwa audio pertama adalah track yang diinginkan. Untuk film/anime yang memang tidak memiliki audio di sumber, proses saat ini masih boleh menghasilkan video tanpa suara.
4. `shouldCreateVariant("video", source, preset)` melewati encode jika tinggi dan bitrate sumber tidak melampaui preset. Sumber 360p/700 kbps melewati **low, med, high** sekaligus. Stream user biasa lalu mengembalikan `ENCODING_NOT_READY`; `enqueueEncodingQuality()` tidak mengantrekan ulang baris `skipped`, sehingga media dapat macet permanen. Ini direproduksi dengan pemanggilan helper terhadap preset yang ada.
5. `preparePlaybackStream()` pada web mencoba paling banyak 60 kali dengan jeda minimal 5 detik dari server (sekitar lima menit). Film yang lebih lama dienkode akan berakhir sebagai timeout. Lease diperbarui oleh probe stream, tetapi UI tidak menampilkan progres encode yang jelas. Jika rendition rendah sudah siap dan dipakai sebagai fallback, endpoint stream tidak mengantrekan kualitas lebih tinggi yang diminta.
6. Sampel lokal yang diunggah pada 20 Desember 2026 adalah media `275` di kategori **Film**. Database mencatat `content_kind=video`, `video/mp4`, durasi 11 detik, dan belum ada baris `media_encoding_variants`. File `data/media/13/275.mp4` berdurasi 10,57 detik; `ffprobe` menemukan H.264 1920×1080 dan **tidak menemukan stream audio**. Dekode penuh dengan FFmpeg berhasil. Pengguna mengonfirmasi sampel ini memang sengaja tanpa audio. Jadi sampel ini berguna untuk menguji publikasi/encode video senyap, bukan untuk membuktikan audio hilang saat encoding. Nama kategori Film tidak otomatis membuat `content_kind=film`; pilihan jenis konten saat upload perlu diaudit.
7. Sampel kedua, media `276` berjudul **dengan audio**, juga tersimpan di kategori Film dengan `content_kind=video`. MP4 sumber berdurasi 4,87 detik dan memiliki H.264 1280×720 serta AAC stereo 48 kHz selama 4,8 detik. Dekode penuh berhasil; level audio terukur rata-rata −20,9 dB dan puncak −1,5 dB. Jadi audio sudah ada dalam file yang disimpan server. Saat diperiksa, belum ada baris rendition untuk media ini. Reproduksi encode low di direktori sementara menghasilkan H.264 **dan** AAC dengan durasi audio 4,8 detik. Ini tidak menunjukkan kehilangan audio pada encoder untuk sampel tersebut; uji playback aplikasi masih diperlukan.
8. Probe media `276` memberi bitrate total sekitar 413 kbps. `shouldCreateVariant()` memilih `low=true`, `med=false`, `high=false`. `createPlaybackSession()` di web memakai kualitas default `high`; bila kualitas itu yang diminta pertama dan belum ada low, worker menandai high `skipped` tanpa membuat low. Ini jalur konkret menuju `ENCODING_NOT_READY` yang berulang meski sumber punya audio dan playable.

## Perilaku yang dituju

- Upload selesai berarti file sudah diterima; status **menyiapkan media** tetap terpisah. Semua video baru tampil sebagai item yang dapat diputar oleh user biasa hanya setelah finalisasi selesai dan paling sedikit satu rendition video yang sudah diverifikasi tersedia. Admin tetap dapat melihat item, progres, alasan gagal, dan tombol retry.
- Rendition awal video selalu dibuat untuk semua jenis video, termasuk sumber kecil/bitrate rendah. Resolusi dan bitrate tidak dinaikkan sekadar untuk memenuhi preset. Hasil memakai container/codec yang didukung pemutar web dan membawa audio jika sumber memiliki audio. Video yang memang tanpa audio tetap dapat diputar sebagai video senyap; admin perlu melihat indikator sumber tanpa audio agar kesalahan upload film/anime mudah dikenali.
- Setelah rendition awal siap, permintaan kualitas lebih tinggi yang belum tersedia diantrekan tanpa menghentikan pemutaran rendition yang sudah siap. UI membedakan kualitas diminta, kualitas yang diputar, dan progres kualitas tambahan.
- Kegagalan finalisasi atau encode menghasilkan status yang persisten dan bisa di-retry; tidak ada item yang selamanya `processing` tanpa pekerjaan aktif. Pergantian sumber tidak memutus rendition lama sebelum pengganti dapat dimainkan.

## Urutan implementasi

### 1. Reproduksi dan instrumentasi

1. Gunakan media senyap `275` dan media bersuara `276` untuk membuktikan urutan publikasi dan status rendition. Pada lingkungan uji, catat `content_kind`, MIME, `source_version`, status varian, log worker, serta `ffprobe` untuk **sumber dan rendition**: codec video/audio, jumlah track, bahasa/default track, durasi, dan ukuran. Jangan menyalin media atau token ke log.
2. Tambahkan fixture kecil yang terkontrol: MKV H.264 + audio AAC, MKV dengan audio yang perlu transcode, video 360p/bitrate rendah, film tanpa audio, sumber dengan beberapa audio track, dan sumber yang gagal normalisasi subtitle. Simpan fixture hasil generate di test temporary directory.
3. Uji urutan kejadian upload → baris database → finalisasi → encode → respons daftar/stream. Tetapkan batas jelas antara `upload completed`, `source finalized`, dan `playback ready`.
4. Pastikan pilihan Film/Anime di form upload menghasilkan `content_kind` yang sesuai. Kategori bernama Film saja tidak cukup; gunakan field jenis konten yang tersimpan, bukan nama folder, untuk menentukan kebijakan kesiapan media.

### 2. Status publikasi yang persisten

1. Tambah status per `media_assets`/`source_version`, misalnya `preparing`, `ready`, `failed`, plus error aman untuk admin dan timestamp. Sumber lama tetap `ready` selama replacement diproses; gunakan staging baru dan pergantian atomik setelah verifikasi. Jangan menimpa file sumber aktif sebelum pengganti siap.
2. Saat upload baru dibuat, status `preparing`. Finalization worker menandai source finalized dan mengantrekan **satu rendition awal video** di urgent lane setelah path/MIME final tersimpan. Encoding worker baru menandai `ready` jika versi masih cocok dan file berhasil diverifikasi. Jika retry habis, tandai `failed` dan berikan retry admin yang benar benar memasukkan ulang pekerjaan.
3. Migrasi lama tidak boleh menyembunyikan seluruh katalog. Backfill baris lama secara konservatif, lalu sediakan audit/reconcile yang memeriksa file dan rendition nyata serta menandai item bermasalah untuk diperbaiki. Jadikan transisi status idempotent terhadap job duplikat dan versi lama.

### 3. Rendition yang selalu playable dan bersuara

1. Untuk rendition awal video, jangan gunakan aturan `shouldCreateVariant()` yang bisa membuat semua kualitas `skipped`. Buat low H.264/AAC tanpa upscale; gunakan batas bitrate sumber saat masuk akal. Jika file sumber sudah kompatibel, remux/copy hanya setelah probe membuktikan codec dan audio kompatibel.
2. Pilih track audio secara deterministik (default stream, lalu bahasa yang dipilih/track pertama yang valid). Catat pilihan untuk diagnosis. Validasi hasil dengan `ffprobe`: video H.264, audio AAC jika diwajibkan, container MP4, ukuran >0, durasi mendekati sumber, serta stream audio yang benar. Keberadaan stream saja tidak dianggap bukti bahwa suara dapat didengar; uji playback fixture dan contoh pengguna.
3. Pisahkan ekstraksi subtitle dari keberhasilan membuat sumber/rendition video. Jika subtitle tidak dapat dikonversi ke `mov_text`, pertahankan subtitle hasil ekstraksi atau tampilkan kegagalan subtitle tersendiri; jangan jatuh diam diam ke sumber MKV yang tidak playable.
4. Saat stream menerima permintaan `high`/`med` tetapi hanya `low` siap, segera antrekan kualitas yang diminta secara idempotent dan sajikan `low` dengan `X-Media-Quality: low`. Hanya status `ready` dengan file yang ada dan tervalidasi boleh dipakai.

### 4. Daftar, queue, dan pengalaman pemutar

1. Filter media `preparing`/`failed` dari daftar normal, pencarian, favorites, queue otomatis, rekomendasi, dan pembacaan ID langsung untuk user biasa. Admin melihat item dengan status/progres dan alasan gagal. Audit hitungan kategori/dashboard agar tidak menjanjikan jumlah playable yang salah. Izin kategori tetap diterapkan sebelum status dipaparkan.
2. Upload queue admin menampilkan tahap transfer, finalisasi sumber, encode rendition awal, siap, atau gagal; `completed` transfer tidak berarti siap diputar. Saat siap, refresh daftar secara otomatis tanpa reload penuh.
3. Untuk playback media yang sudah `ready`, fallback rendah dapat dimainkan selama kualitas tambahan diproses. Jika rendition aktif hilang, tampilkan status persiapan atau galat yang bisa dipahami; jangan pasang `src` video yang belum siap. Ganti timeout lima menit yang generik dengan status/progres yang persisten serta retry/cancel yang tidak membocorkan atau menahan lease eksklusif tanpa perlu.
4. Pertahankan respons API lama yang dibaca mobile/desktop bila memungkinkan. Bila field baru ditambah, buat klien lama tetap aman; uji setidaknya satu alur playback mobile dan desktop terhadap kontrak pending/ready yang baru.

## Verifikasi dan kriteria selesai

- Tes server membuktikan: video 360p tetap menghasilkan rendition awal; audio sumber dipertahankan pada hasil; video sumber senyap tetap playable tanpa membuat audio palsu dan indikatornya terlihat oleh admin; normalisasi/subtitle gagal tidak mempublikasikan sumber yang tidak playable; kualitas tinggi diantrekan sambil fallback rendah dimainkan; job duplikat dan source version lama tidak mempublikasikan hasil salah; replacement mempertahankan versi lama sampai baru siap.
- Tes route/API membuktikan user biasa tidak melihat item `preparing`/`failed` lewat daftar, pencarian, queue, favorites, atau ID langsung; admin melihat progres dan dapat retry. Kartu baru muncul sesudah file rendition benar benar bisa dibaca. Tes web membuktikan UI upload membedakan transfer dari kesiapan playback dan tidak memulai `<video>` sebelum siap.
- Uji manual satu film/anime bermasalah dan fixture beberapa audio track di browser: unggah, lihat progres admin, tunggu sampai tampil bagi user biasa, lalu putar dari awal, seek, ganti kualitas, dan dengarkan audio. Ulangi setelah restart worker dan saat encode lebih dari lima menit.
- Jalankan migrasi pada database uji, `npm run test:server`, `npm run test:web`, `npm run lint`, dan `npm run build`. Catat hasil `ffprobe` sumber/rendition serta respons stream (`Content-Type`, `X-Media-Quality`, Range) tanpa menyimpan media pengguna di repo.

## Batasan dan keputusan produk

- Plan 056 sebelumnya memilih encoding sepenuhnya on demand. Plan ini mengubah **semua video baru** menjadi encode satu rendition awal sebelum publikasi; kualitas lain tetap on demand. Ini diperlukan karena kedua sampel di folder Film tersimpan sebagai `content_kind=video` dan agar katalog user biasa tidak berisi item yang tak mungkin diputar.
- Jangan membuka akses ke file original untuk user biasa sebagai jalan pintas. Jangan menyembunyikan item setelah admin kehilangan pekerjaan tanpa status gagal/retry. Sampel media `275` memang senyap; jangan menganggap tidak adanya audio sebagai kegagalan encode untuk sampel itu.
