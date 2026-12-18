# Plan 082: Embed favorit musik pengguna

Status: implemented. The share page uses the generic Dogmedia mark for social metadata and preview audio is generated on first request, then cached by media source version.

## Tujuan dan keputusan produk

Pemilik akun dapat membagikan link favorit yang menampilkan kartu saat ditempel di chat dan menyediakan iframe ringkas untuk situs lain. Versi awal menampilkan daftar lagu, artis, artwork yang diizinkan, dan jumlah trek. Pemutaran preview memerlukan pilihan terpisah dari pemilik akun. Share yang sudah ada tetap hanya menampilkan judul sampai pemilik akun mengaktifkan fitur baru.

Mode preview yang disarankan: cuplikan audio terenkode maksimal 30 detik per trek. Jangan memakai sesi login, playback lease, queue akun, URL stream privat, atau bot stream token. Publik dapat menyimpan audio apa pun yang dapat diputar; jelaskan konsekuensi ini sebelum pemilik mengaktifkan preview.

## Kondisi sekarang

- `POST/GET/DELETE /api/likes/share` membuat, memeriksa, dan mencabut satu token share per pengguna. Server menyimpan hash token di `liked_music_shares`.
- `GET /api/public/liked-music/:token` mengembalikan judul saja. `/shared/likes/:token` merender daftar itu tanpa autentikasi.
- Belum ada tombol pengelolaan link favorit di web.
- Nginx mengirim `X-Frame-Options: DENY` dan `frame-ancestors 'none'` untuk seluruh halaman; HTML SPA juga tidak punya metadata Open Graph khusus per share.

## Kontrak yang diusulkan

1. Tambah `allow_preview` dan `updated_at` pada `liked_music_shares`; keberadaan baris tetap menjadi penanda share aktif. Migrasi mempertahankan token lama sebagai `allow_preview = false`. Rotasi token dan pencabutan harus menghentikan akses link serta sesi preview lama.
2. Endpoint publik untuk data embed mengembalikan `ownerDisplayName`, `trackCount`, dan trek dengan `id`, `title`, `artists`, `artworkUrl`, `duration` serta `previewAvailable`. Terapkan izin kategori pemilik akun pada setiap pembacaan. Kembalikan 404 untuk token dicabut/tidak valid dan jangan kirim path file, identitas akun internal, atau URL stream privat.
3. Halaman publik `/shared/likes/:token` mendapat tampilan kartu yang bisa dibagikan; halaman `/embed/likes/:token` adalah player mini responsif dengan daftar trek, play/pause, progress, dan tautan “Buka di Dogmedia”. Embed mengikuti favorit terkini (koleksi hidup), bukan snapshot, dan menampilkan keadaan kosong dengan jelas.
4. Jika `allow_preview` aktif, endpoint exchange token share menerbitkan sesi publik pendek dan terikat pada share serta media yang masih disukai. Endpoint preview mengirim hanya cuplikan terenkode dengan Range, MIME, dan rate limit. Periksa token, izin folder, status favorit, serta pencabutan pada tiap permintaan atau gunakan sesi yang segera tidak berlaku setelah rotasi. Jangan membuka media asli atau seluruh durasi lagu.
5. Kirim metadata Open Graph/Twitter dari HTML server untuk URL share (judul, deskripsi, gambar khusus share, canonical URL). Perayap tidak mengandalkan React untuk metadata. Gambar OG tidak memuat artwork privat tanpa izin; fallback ke kartu Dogmedia umum.
6. Ubah header framing hanya untuk `/embed/likes/:token`: izinkan HTTPS frame ancestors, hilangkan `X-Frame-Options: DENY` pada respons HTML embed, dan pertahankan CSP ketat untuk script, koneksi, media, dan frame child. Halaman aplikasi lain tetap tidak bisa di-iframe. Periksa juga header dari Apache/proxy publik.
7. Tambah kontrol di tampilan Favorites web: aktifkan/nonaktifkan share, aktifkan preview secara eksplisit, salin link, salin kode `<iframe>`, putar token, dan cabut. Tampilkan status serta pesan bahwa siapa pun yang memegang link dapat melihat daftar dan, bila preview aktif, mendengar cuplikan.

## Urutan implementasi

1. Migrasi dan API data publik, termasuk kompatibilitas share lama.
2. UI pengelolaan share di Favorites dan halaman share publik yang diperbarui.
3. Halaman iframe dan konfigurasi header proxy khusus route embed.
4. Metadata HTML/OG dan gambar share.
5. Sesi preview, pembatasan audio, dan kontrol pemutaran setelah jalur baca saja stabil.

## Verifikasi

- Token yang tidak valid/dicabut memberi 404 pada halaman, API, dan preview; rotasi memutus link sebelumnya.
- Trek dari kategori yang tidak boleh diakses pemilik tidak muncul; perubahan izin/favorit langsung tercermin.
- Iframe bekerja di situs HTTPS, menyesuaikan lebar kecil, dan halaman utama tetap menolak framing.
- Link menghasilkan judul/deskripsi/gambar yang benar pada pengambil metadata tanpa JavaScript.
- Mode daftar tidak mengirim byte audio; preview berhenti pada batas 30 detik dan tidak pernah menggunakan stream privat atau queue.
- Tes server untuk izin, token, rotasi, rate limit, Range, dan batas preview; tes web untuk pengaturan share, keadaan kosong, dan player embed. Jalankan lint, tes terkait, dan build web.
