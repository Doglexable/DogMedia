# Plan 091: Audio Ori kompatibel browser dan satu elemen video web

Status: **Sebagian berjalan** (23 Desember 2026). Kode selesai; migrasi, backfill, dan uji ID 1675 pada server produksi belum dijalankan.

## Implementasi saat ini

- Migrasi 041 mengizinkan varian `ori` per `source_version`. Source upload tetap di `media_assets.file_path`; `ori` video hanya muncul setelah varian playback kompatibel berstatus `ready`.
- Setelah Low siap, High masuk antrean encoding terjadwal. Setelah High `ready` atau `skipped`, worker menyiapkan Ori. H.264 yang kompatibel disalin tanpa encode video; audio AC-3 diubah ke AAC stereo dalam file MP4 terpisah. Source mentah tidak dihapus.
- Backfill worker mengantrekan video lama yang belum punya Ori kompatibel. File hasil dicek sebelum dipublikasikan, dan ruang disk diperiksa sebelum membuat salinan besar.
- Web memakai satu elemen video di provider. Host elemen berpindah antara panggung Full dan Mini melalui tempat singgah yang tetap terpasang, tanpa mengganti `src`.
- Tes FFmpeg nyata dengan sumber H.264/AC-3 lulus. Tes server 436/436, web 412/412, lint, serta build lulus pada workspace. Uji Chromium lokal menunjukkan pemindahan node langsung tidak memicu `loadstart` ulang; pelepasan sementara memicu `pause`, sehingga host kini diparkir pada node yang tetap terpasang.
- Migrasi SQL belum dapat diuji dengan PostgreSQL lokal karena sandbox menolak koneksi TCP dan Unix socket. Perlu diuji saat penerapan di server.

## Temuan dan batas masalah

- Video produksi ID 1675 (`151/1675.mp4`) memiliki H.264 Main dan audio AC-3 enam channel. Decode 30 detik dengan FFmpeg menghasilkan `mean_volume -35.3 dB` dan `max_volume -11.9 dB`: audio source ada.
- Rendition Low memakai H.264 High dan AAC-LC stereo; pada rentang yang sama `mean_volume -31.3 dB` dan `max_volume -11.9 dB`. Browser pengguna menampilkan video Ori tanpa suara, sementara Low bersuara. Karena dukungan codec browser bervariasi, audio AC-3 pada MP4 Ori adalah mekanisme yang paling masuk akal; penerimaan perlu mengulang pada browser yang bermasalah.
- `/api/media/:id/stream?quality=ori` sekarang memakai `media_assets.file_path` langsung. `playback_status = ready` ditetapkan setelah rendition pertama siap, sehingga belum membuktikan Ori dapat diputar browser.
- Full dan mini video web memasang dua elemen `<video>` berbeda. Saat beralih, URL sesi dan posisi dipertahankan, tetapi elemen dan buffer browser hilang. Dua tangkapan DevTools dari Windows pada ID 1675 menunjukkan request `GET /api/media/1675/stream?quality=ori` bertipe `media` muncul lagi sesudah Full → Mini, dengan sekitar 9,3 MB transfer pada tampilan Mini. Pengguna mengonfirmasi status **206 Partial Content**, `Content-Length: 5307173684`, dan `Content-Range: bytes 0-5307173683/5307173684`: respons menawarkan rentang seluruh file 5,31 GB dari byte nol. Angka header adalah panjang body yang mungkin dikirim; tangkapan menunjukkan transfer aktual jauh lebih kecil karena browser dapat menghentikan pembacaan setelah buffer cukup. Bandingkan transfer aktual dan urutan byte range tiap request sebelum/sesudah transisi untuk mengukur pengambilan ulang.
- Plan ini melanjutkan Plan 083, 085, dan 086. Kontrak kualitas, status kesiapan video, dan jalur mobile/desktop harus tetap konsisten.

## Keputusan produk

1. **Ori untuk playback web** berarti kualitas video asli dengan audio yang dapat diputar browser. File upload mentah tetap disimpan terpisah. Jangan ubah file aktif di tempat.
2. Pilihan Ori disembunyikan dari semua pengguna, termasuk admin, sampai salinan playback kompatibel tersedia. Endpoint sesi, status, dan stream harus menerapkan aturan yang sama; permintaan langsung `quality=ori` sebelum siap mendapat respons pending/galat yang jelas tanpa mengirim AC-3 mentah.
3. Normalisasi audio Ori baru boleh mulai setelah encoding High untuk `source_version` yang sama selesai dan berstatus `ready`. Jika kebijakan kualitas menetapkan High `skipped` karena sumber di bawah tier High, perlakukan `skipped` sebagai keputusan terminal yang tercatat, lalu lanjutkan tanpa menunggu selamanya. `failed` tidak membuka Ori. Low tetap dapat diputar saat High dan Ori diproses.
4. Video web memakai satu elemen `<video>` yang tetap terpasang ketika tampilan Full dan Mini berganti. Pergantian kualitas atau media memang boleh mengganti `src`; perubahan tampilan saja tidak.

## Urutan implementasi

1. **Status dan penyimpanan Ori.** Tambahkan metadata per `source_version` untuk status/path/MIME salinan Ori kompatibel dan status/progres kegagalannya. Jangan memakai `media_assets.file_path` sebagai path playback Ori setelah metadata baru tersedia. Periksa migrasi, cleanup, replacement, dan perubahan versi agar file lama tidak ditampilkan atau dihapus sebelum pengganti valid. Sinkronkan `available_qualities`, `/encoding/status`, sesi playback, stream, dan aturan tier Ori yang sudah ada. Audit pemanggil offline/mobile/desktop sebelum mengubah makna path Ori.
2. **Urutan job.** Setelah Low siap, pastikan High terantre secara idempoten dan `source_version` ikut di setiap job. Saat High `ready` atau terminal `skipped`, antrekan job Ori kompatibel. Pindahkan normalisasi MKV yang sekarang berjalan saat finalization sebelum Low/High ke tahap setelah High agar semua perubahan audio source mengikuti urutan yang diminta; encoding rendition tetap membaca file upload mentah yang valid. Gunakan penguncian/status persisten agar retry dan worker paralel tidak menggandakan pekerjaan. Jika High gagal, tampilkan alasan dan retry admin; jangan membuka Ori. Perhitungkan High saat ini dapat menunggu jendela encode malam dan file 2–3 jam pada HDD; hindari konversi video penuh yang tidak perlu.
3. **Pembuatan file playback.** Probe source sebelum proses. Untuk kasus H.264 + AC-3 seperti ID 1675, salin video (`-c:v copy`) dan encode audio terpilih ke AAC-LC stereo; petakan track secara eksplisit, atur `+faststart`, dan simpan ke file sementara pada volume yang sama. Tentukan aturan track audio default/bahasa dan subtitle; jangan diam-diam memilih track yang salah. Untuk source yang sudah H.264/AAC dan kompatibel, hindari encode ulang. Validasi hasil dengan `ffprobe`, decode sampel audio, durasi mendekati source, ukuran >0, serta seek sebelum rename atomik dan status `ready`. Gagal atau job usang tidak boleh menimpa file versi aktif.
4. **Media lama.** Backfill hanya media yang relevan, termasuk ID 1675, tanpa menyembunyikan rendition Low/Med/High yang sudah sehat. Untuk setiap item, audit status High, buat/lanjutkan job Ori secara idempoten, lalu buka Ori setelah validasi. Catat jumlah item pending, skipped, failed, dan ready untuk operator.
5. **Kontinuitas Full/Mini web.** Angkat satu elemen video ke `GlobalPlayerProvider` dan tampilkan node yang sama di wadah Full atau Mini tanpa remount; sesuaikan CSS, poster, subtitle/ASS controller, fullscreen/PiP, dan pengukuran area video. Jaga `currentTime`, paused, volume, playbackRate, lease, dan `streamSrc`. Pastikan perubahan rute/tampilan tidak membuat sesi playback baru, tidak memanggil `load()`, dan tidak memicu handler `pause/play` palsu. Untuk audio, pertahankan elemen `<audio>` yang sudah berada di provider.
6. **Ukur request transisi.** Rekam `Range`/`Content-Range`, Initiator, dan timing untuk GET stream 206 saat Full → Mini. Salah satu respons yang diamati menawarkan rentang byte 0 sampai akhir file; verifikasi apakah itu request akibat remount dan berapa byte yang benar-benar diterima. Setelah satu node video dipertahankan, ulangi pengukuran untuk memastikan request tambahan akibat remount hilang. Byte range baru karena seek atau kebutuhan buffer tetap diperbolehkan. Jangan membatasi ukuran respons Range di server hanya berdasarkan `Content-Length` besar tanpa bukti transfer besar.

## Verifikasi dan penerimaan

- Tes server membuktikan Ori tersembunyi di metadata dan ditolak oleh stream selama High queued/processing/failed serta selama job Ori belum ready; Low tetap dapat diputar. High ready memicu job Ori sekali; High skipped yang sah tidak menggantung; source version lama, retry, restart worker, dan job paralel tidak mempublikasikan hasil usang.
- Tes FFmpeg pada sampel AC-3 enam channel membuktikan file upload tetap AC-3, file Ori playback berisi H.264 asli dan AAC-LC stereo bersuara, durasi/seeking valid, serta High yang sudah dibuat tidak berubah. Uji juga AAC sumber, multi-track, file tanpa audio, dan kegagalan encode dengan cleanup file sementara.
- Uji browser manual ID 1675: Low dapat diputar selama Ori pending; sesudah High dan Ori selesai, pilihan Ori muncul dan audio terdengar pada browser Windows yang semula bermasalah. Periksa header `X-Media-Quality`, range seek, subtitle, dan hasil setelah reload.
- Uji Full ↔ Mini berkali-kali sambil memutar dan pause: node video tetap sama, `src` tidak berubah, posisi dan suara kontinu, dan tidak ada request GET stream 206 baru yang disebabkan remount. Catat byte range yang tetap diminta karena seek atau buffering normal.
- Jalankan migrasi di database uji, tes server/web terkait, `npm run lint`, dan `npm run build`. Uji performa pada file panjang tanpa menyalin ulang video penuh bila video codec bisa di-copy.

## Kriteria selesai

Plan selesai jika Ori ID 1675 bersuara di browser bermasalah setelah High selesai, Ori tidak dapat diakses lebih awal lewat UI maupun API, file upload asli tetap utuh, dan perpindahan Full/Mini tidak me-mount ulang elemen video atau memulai ulang stream karena pergantian tampilan.
