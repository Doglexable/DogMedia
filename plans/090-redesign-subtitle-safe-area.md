# Plan 090: Posisi dan gaya subtitle pemutar video

Status: Diimplementasikan (21 Desember 2026); uji GUI nyata lintas perangkat masih tertunda.

## Implementasi

- Web merender cue VTT di layer React yang mengikuti persegi video `contain`, menempatkan teks di atas kontrol ketika HUD muncul, dan menyimpan pilihan posisi/ukuran di `localStorage`. ASS tetap memakai posisi asli JASSUB. Tes geometri mencakup video lanskap dan vertikal.
- Android menghitung persegi video dari dimensi trek Expo Video, menaruh cue di dalamnya, menyediakan pilihan posisi/ukuran di `AsyncStorage`, serta tombol perluas aplikasi ketika subtitle aktif sehingga overlay tetap terlihat. Tes geometri mencakup 16:9, 4:3, dan vertikal.
- Desktop mencatat dimensi frame hasil decode, menempatkan layer subtitle di persegi video yang cocok dengan renderer `contain`, menaikkan teks ketika HUD aktif, dan menyimpan pilihan posisi/ukuran di `settings.json`.
- `npm run lint`, build web, tes geometri web dan Android, serta `cargo check --features native-ui` lulus. Uji visual langsung di browser, perangkat Android yang diputar, dan jendela desktop native belum dijalankan.

## Masalah saat ini

- Subtitle WebVTT web memakai trek native `<video>` dan `::cue`; warna dan ukuran bisa diatur, tetapi jarak dari bawah video tidak konsisten antar browser. ASS memakai JASSUB sehingga posisinya mengikuti gaya di file. Kontrol pemutar web dapat menutupi teks ketika HUD tampil.
- Android menaruh overlay pada `bottom: 52` relatif ke `visualStage`. Angka tetap ini tidak mengikuti tinggi video yang memakai `contain`, area aman perangkat, orientasi, atau HUD native.
- Desktop memakai `.video-subtitles-overlay { bottom: 96px }` dan `.subtitle-overlay { bottom: 6% }` pada permukaan yang berbeda. Hasilnya tidak mempunyai satu aturan jarak aman.

## Tujuan desain

Subtitle terbaca tanpa menempel tepi bawah gambar atau tertutup kontrol. Jarak aman dihitung dari **area gambar yang benar-benar tampil**, bukan tinggi jendela. Untuk 16:9 pada layar besar, posisi awal target berada sekitar 8–10% di atas bawah gambar; pada layar kecil tetap sekurangnya 24 px dari tepi gambar dan di atas kontrol yang sedang terlihat. Maksimal dua baris utama pada kondisi biasa, dengan ruang di kiri dan kanan serta latar belakang yang cukup kontras. Jangan memotong dialog lebih panjang hanya untuk mencapai dua baris.

## Keputusan implementasi

1. Definisikan token posisi dan tipografi yang setara untuk web, Android, dan desktop: `safeInsetBottom`, `controlClearance`, `horizontalInset`, ukuran responsif, tinggi baris, latar transparan gelap, radius, dan bayangan teks. Posisi akhir mengikuti `max(safeInsetBottom, controlClearance)` ketika HUD aktif dan kembali ke `safeInsetBottom` ketika HUD tersembunyi. Perubahan HUD dianimasikan singkat tanpa menggerakkan teks selama drag seek.
2. Web: ukur persegi video aktual di dalam player saat `object-fit: contain`, resize, fullscreen, dan perubahan orientasi. Untuk VTT yang memakai renderer browser, evaluasi batas `::cue` terhadap penempatan; bila posisi tidak dapat dijamin, tampilkan cue VTT dalam overlay React yang disinkronkan dengan `currentTime`. Pertahankan mode ASS/JASSUB dan hormati posisi khusus ASS; beri opsi `Original positioning` untuk typesetting anime bila gaya asli sengaja berada di lokasi lain.
3. Android: pindahkan overlay ke koordinat persegi video aktual dan gunakan `useSafeAreaInsets` untuk perangkat berlubang/notch serta orientasi. Jangan menonaktifkan fullscreen native hanya untuk menghindari hilangnya overlay; pilih renderer subtitle yang dapat ikut fullscreen atau alur fullscreen aplikasi dengan kontrol sendiri. Matikan overlay saat subtitle `Off`.
4. Desktop: satukan aturan `.video-subtitles-overlay` dan `.subtitle-overlay` pada layer video masing-masing. Ukur area video serta tinggi kontrol native, lalu uji resize jendela dan video letterbox. Jaga label tetap tajam pada skala UI berbeda.
5. Sediakan preferensi sederhana di menu subtitle: posisi `Normal / Lebih tinggi` dan ukuran `Kecil / Sedang / Besar`. Simpan per perangkat, bukan per file subtitle. ASS tetap punya mode gaya asli. Gunakan istilah yang sama di tiga klien.

## Penerimaan

- Uji video 16:9, 4:3, dan vertikal pada viewport 360×640, 720×1280, 1200×720, dan 1920×1080; subtitle tidak menyentuh tepi gambar atau kontrol ketika HUD muncul, hilang, maupun fullscreen.
- Uji cue satu baris, dua baris, dialog panjang, dan ASS dengan teks pada posisi atas; tidak ada pemotongan, tumpang tindih, atau perpindahan mendadak saat seek.
- Android mempertahankan subtitle pada fullscreen, termasuk saat perangkat diputar. Web dan desktop tetap menampilkan subtitle setelah ganti kualitas dan saat kembali dari mini player.
- Tes unit untuk perhitungan persegi video dan jarak aman; uji GUI nyata di web, emulator Android, serta desktop native karena screenshot saja tidak memastikan sinkronisasi subtitle dengan video.

## Batas

Plan ini mengubah penempatan dan keterbacaan subtitle. Pencarian, impor, dan izin akses tetap dicakup Plan 089.
