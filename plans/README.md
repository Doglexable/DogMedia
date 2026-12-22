# Indeks rencana implementasi

Diperbarui 2026-12-23. Tabel ini mencantumkan setiap file rencana di folder `plans/`. Nomor 001 dan 002 dipakai ulang untuk dua kelompok rencana berbeda; gunakan nama dan tautan file sebagai identitas. Nomor 038 tidak mempunyai file rencana.

Status **Selesai (tercatat)** berasal dari indeks historis pada commit `8b7054e` dan bukan hasil pengujian ulang hari ini. **Ada di kode** berarti fitur yang direncanakan sudah ditemukan dalam kode, tetapi seluruh kriteria penerimaannya belum diaudit.

## Pekerjaan yang belum tuntas

- [091 — audio Ori dan kontinuitas video web](091-browser-safe-original-video-and-single-web-player.md): kode dan tes otomatis ditambahkan; migrasi, backfill, dan penerimaan browser produksi tertunda.
- [085 — perbaikan video mini player](085-fix-video-mini-player-freeze.md): preview langsung dan kontinuitas full ↔ mini diimplementasikan; uji browser interaktif tertunda.
- [089 — pencarian subtitle gratis film dan anime](089-free-film-anime-subtitle-discovery.md): pencarian dan metadata web/server/Android diimplementasikan; adapter SubDL teruji langsung, alur akun dan GUI klien tertunda.
- [090 — posisi dan gaya subtitle pemutar video](090-redesign-subtitle-safe-area.md): diimplementasikan di web, Android, dan desktop; uji GUI nyata lintas perangkat tertunda.
- [088 — redesign katalog video dan foto lintas aplikasi](088-redesign-video-photo-lists-cross-platform.md): layout dan skeleton web, Android, serta desktop diimplementasikan; hitungan grid dan CSS web diverifikasi, GUI runtime Android/desktop tertunda.
- [083 — kualitas stream dan encode ulang audio](083-stream-quality-availability-and-preference.md): kode dan tes selesai; penerimaan manual browser masih tertunda. [084 — scroll modal web](084-lock-background-scroll-for-web-modals.md): kode dan tes selesai; penerimaan manual browser masih tertunda. [086 — kesiapan playback film/anime setelah upload](086-publish-video-after-playable-encoding.md): alur upload baru diimplementasikan dan diuji dengan dua sampel; playback browser, backfill media lama, dan replacement atomik tertunda. [087 — halaman Settings web](087-move-web-profile-and-settings-modals-to-settings-page.md): selesai; tes, build, dan pemeriksaan browser lokal lulus.
- [002 — persistensi sesi desktop](002-persist-auth-session.md): kode dan tes sudah ada; penerimaan login–restart–logout pada GUI desktop masih perlu diuji manual. [081 — pengaturan media desktop](081-desktop-media-settings-dialog.md): gate otomatis lulus; interaksi GUI native belum diuji manual.
- [064 — verifikasi APK](064-verify-android-release-artifacts.md) tertahan pada penetapan sertifikat rilis tepercaya.
- [060 — memori desktop](060-bound-desktop-ui-memory-cross-platform.md): implementasi parsial dan pemeriksaan runtime lintas platform tertunda.
- [027](027-redesign-desktop-to-match-web-vault.md), [028](028-add-desktop-mpris-controls.md), [043](043-local-folder-fallback-offline-playback.md), dan [044](044-macos-cross-compile-dmg.md): implementasi pernah dikerjakan, tetapi penerimaan host atau packaging tercatat tertahan.

## Semua rencana

| No. | Rencana | Status |
|---|---|---|
| 001 | [Granular Signal Updates](001-granular-signal-updates.md) | Sebagian ada; perlu audit |
| 001 | [Sanitize Uploaded Media Extensions to Prevent Path Traversal](001-sanitize-upload-extensions.md) | Selesai (tercatat) |
| 002 | [Eliminate Client IP Spoofing on Loopback Proxy Hops](002-fix-ip-spoofing.md) | Selesai (tercatat) |
| 002 | [Persist Auth Session in Desktop Client](002-persist-auth-session.md) | Diimplementasikan; uji GUI manual tertunda |
| 003 | [Increase Stream Claim Idle Timeouts in Encoding and Music Reel Workers](003-worker-claim-timeouts.md) | Selesai (tercatat) |
| 004 | [Prevent Infinite Retry Loops in Media Finalization Worker](004-finalization-worker-retry.md) | Selesai (tercatat) |
| 005 | [Evict Rejected Offline Events to Prevent Mobile Outbox Deadlock](005-mobile-offline-outbox-eviction.md) | Selesai (tercatat) |
| 006 | [Remove Full Redis Keyspace Scan on Active Session Polling](006-remove-redis-keyspace-scan.md) | Selesai (tercatat) |
| 007 | [Isolate 1-Second Now-Playing Interval to Avoid Full Dashboard Re-Renders](007-isolate-now-playing-tick.md) | Selesai (tercatat) |
| 008 | [Align Browse Search Query with GIN Trigram Index](008-optimize-browse-trigram-search.md) | Selesai (tercatat) |
| 009 | [Wrap Database Migrations in Transactions and Ensure Idempotency](009-transactional-migrations.md) | Selesai (tercatat) |
| 010 | [Prevent Duplicate Concurrent Execution of Background Cleanup Schedulers](010-deduplicate-cleanup-schedulers.md) | Selesai (tercatat) |
| 011 | [Configure Mobile ESLint and Enable React Hooks Linting](011-mobile-eslint-hooks.md) | Selesai (tercatat) |
| 012 | [Correct authentication documentation](012-correct-agents-jwt-docs.md) | Selesai (tercatat) |
| 013 | [Add Component and Workflow Tests for Admin Workspace](013-admin-integration-tests.md) | Selesai (tercatat) |
| 014 | [Decompose Monolithic Admin Page into Feature Modules](014-decompose-admin-workspace.md) | Digantikan |
| 015 | [Replace Hardcoded RGB Fallbacks in Site Footer with Design Tokens](015-fix-site-footer-rgb-tokens.md) | Selesai (tercatat) |
| 016 | [Historical whitelist route guard](016-secure-whitelist-localhost-guard.md) | Selesai (tercatat) |
| 017 | [Terminate Infinite Retry Loop on Missing Source Files in Encoding Worker](017-encoding-worker-missing-source-retry.md) | Selesai (tercatat) |
| 018 | [Guard Chunk Upload Null Manifest and Drain Unconsumed Streams](018-guard-upload-null-manifest-and-stream-drain.md) | Selesai (tercatat) |
| 019 | [Batch Media Variant and Music Reel Queries to Eliminate N+1 Database Calls](019-batch-offline-variant-queries.md) | Selesai (tercatat) |
| 020 | [Enforce TTL on Redis Queue Keys and Replace Keyspace SCAN in Upload Queue](020-redis-queue-ttl-and-active-upload-set.md) | Selesai (tercatat) |
| 021 | [Prevent Audio Playback Overlap and Leaks with Sequence Guard in Mobile Player](021-mobile-player-audio-sequence-lock.md) | Selesai (tercatat) |
| 022 | [Implement Automated Test Suite for Mobile SQLite Offline Store](022-mobile-offline-sync-test-suite.md) | Selesai (tercatat) |
| 023 | [Decompose Monolithic CategoryManager Component into Feature Modules](023-decompose-category-manager.md) | Selesai (tercatat) |
| 024 | [Upgrade Fastify, Find-My-Way, and React-Router-DOM to Remediate Security Advisories](024-upgrade-vulnerable-dependencies.md) | Selesai (tercatat) |
| 025 | [Align AGENTS.md and PROJECT_CONTEXT.md with Mobile Workspace and Container Architecture](025-update-agents-and-project-context-docs.md) | Selesai (tercatat) |
| 026 | [Ship a Native Linux Desktop Client in Rust](026-native-linux-desktop-client.md) | Digantikan |
| 027 | [Redesign the Native Desktop Application to Match the Web Vault UI](027-redesign-desktop-to-match-web-vault.md) | Tertahan |
| 028 | [Expose Desktop Pause, Previous, and Next Controls Through MPRIS](028-add-desktop-mpris-controls.md) | Tertahan |
| 029 | [Enforce original quality tier restriction on offline download endpoint](029-enforce-offline-download-quality-tier.md) | Selesai (tercatat) |
| 030 | [Restore Redis queue key TTL after item deletion](030-restore-queue-ttl-on-item-delete.md) | Selesai (tercatat) |
| 031 | [Fix dashboard infinite scroll loading deadlock on filter change](031-fix-dashboard-infinite-scroll-deadlock.md) | Selesai (tercatat) |
| 032 | [Send correct playback action in desktop heartbeat while paused](032-fix-desktop-heartbeat-pause-action.md) | Selesai (tercatat) |
| 033 | [Guard Redis resume value JSON parsing against corrupted entries](033-guard-resume-json-parse.md) | Selesai (tercatat) |
| 034 | [Remove orphaned subtitle files on media deletion](034-cleanup-orphan-subtitle-files.md) | Selesai (tercatat) |
| 035 | [Add HTTP security headers to prevent clickjacking and MIME sniffing](035-add-http-security-headers.md) | Selesai (tercatat) |
| 036 | [Prune historical playback events in Redis to prevent unbounded memory growth](036-add-playback-events-redis-ttl.md) | Selesai (tercatat) |
| 037 | [Bind Compose database and cache ports to localhost only](037-bind-compose-ports-to-localhost.md) | Selesai (tercatat) |
| 039 | [Make exclusive playback conflicts identify the active client safely](039-exclusive-playback-holder-contract.md) | Selesai (tercatat) |
| 040 | [Show the exclusive session holder consistently on web, desktop, and mobile](040-exclusive-session-ui-all-clients.md) | Selesai (tercatat) |
| 041 | [Finish account-bound realtime playback over WebSocket](041-realtime-playback-websocket.md) | Selesai (tercatat) |
| 042 | [Release mobile video leases when session creation finishes after unmount](042-release-abandoned-mobile-video-lease.md) | Selesai (tercatat) |
| 043 | [Local folder fallback for offline desktop playback](043-local-folder-fallback-offline-playback.md) | Tertahan |
| 044 | [Cross-compile desktop for macOS (.dmg) and Windows (.exe) from Linux](044-macos-cross-compile-dmg.md) | Tertahan |
| 045 | [Scope media mutations to the caller's accessible categories](045-scope-media-mutations-to-accessible-categories.md) | Selesai (tercatat) |
| 046 | [Restore Redis TTL on queue write paths](046-restore-queue-ttl-on-write-paths.md) | Selesai (tercatat) |
| 047 | [Reject silently-truncated direct uploads over the size cap](047-reject-truncated-direct-uploads.md) | Selesai (tercatat) |
| 048 | [Upgrade @fastify/multipart past the busboy CRLF-injection advisory](048-upgrade-multipart-past-busboy-advisory.md) | Selesai (tercatat) |
| 049 | [Validate numeric resource IDs (historical account migration note)](049-validate-whitelist-and-resource-ids.md) | Selesai (tercatat) |
| 050 | [Replace correlated per-category counts with grouped aggregates](050-grouped-category-counts.md) | Selesai (tercatat) |
| 051 | [Batch wrapped-report child writes into single INSERTs](051-batch-wrapped-child-inserts.md) | Selesai (tercatat) |
| 052 | [Index browse search and paginate media list with Admin compatibility](052-browse-search-index-and-list-pagination.md) | Selesai; diverifikasi di PostgreSQL sementara |
| 053 | [Refresh stale docs and complete .env.example](053-refresh-docs-and-env-example.md) | Selesai (tercatat) |
| 054 | [Revise the blocked realtime playback WebSocket (plan 041 delta)](054-revise-blocked-playback-websocket.md) | Selesai (tercatat) |
| 055 | [Ship the December annual Wrapped experience](055-december-annual-wrapped.md) | Selesai (tercatat) |
| 056 | [Migrate media renditions to on-demand encoding (full cutover)](056-on-demand-encoding-cutover.md) | Selesai (tercatat) |
| 057 | [Diagnose and fix desktop memory growth during playback](057-diagnose-desktop-playback-memory.md) | Selesai (tercatat) |
| 058 | [Compile the desktop integration module on macOS](058-portable-desktop-integration-module.md) | Selesai (tercatat) |
| 059 | [Gate desktop playback-tick writes that re-render 10×/s while paused](059-gate-desktop-playback-tick-rerenders.md) | Selesai (tercatat) |
| 060 | [Bound desktop UI memory on Linux, macOS, and Windows](060-bound-desktop-ui-memory-cross-platform.md) | Sebagian berjalan |
| 061 | [Run server, web, and mobile checks in CI](061-add-workspace-ci.md) | Selesai (tercatat) |
| 062 | [Expire abandoned Android release uploads](062-expire-abandoned-mobile-release-uploads.md) | Diimplementasikan; belum di-commit |
| 063 | [Reuse one playback snapshot for each socket broadcast](063-reuse-playback-snapshot-per-socket-broadcast.md) | Selesai; sudah masuk main |
| 064 | [Verify Android release APKs before publishing](064-verify-android-release-artifacts.md) | Tertahan |
| 065 | [Downscale desktop video decode and texture upload for mini-player](065-downscale-desktop-mini-player-video.md) | Selesai (tercatat) |
| 066 | [Profile Modal and Navigation Integration (Sidebar & Bottom Bar)](066-profile-modal-and-navigation-integration.md) | Selesai (tercatat) |
| 067 | [Scope category mutations to the caller's accessible tree](067-scope-category-mutations.md) | Selesai (tercatat) |
| 068 | [Restrict lyrics writes to accessible media](068-scope-lyrics-mutations.md) | Selesai (tercatat) |
| 069 | [Wait for a playable stream after an encoding-pending response](069-wait-for-pending-playback.md) | Selesai (tercatat) |
| 070 | [Return offline metadata for the file the user can download](070-align-offline-quality-contract.md) | Selesai (tercatat) |
| 071 | [Revoke older account sessions when the password changes](071-revoke-sessions-on-password-change.md) | Selesai (tercatat) |
| 072 | [Reset mobile pagination when browse filters change](072-reset-mobile-browse-pagination.md) | Selesai (tercatat) |
| 073 | [Ignore stale mobile dashboard summary responses](073-ignore-stale-mobile-summaries.md) | Selesai (tercatat) |
| 074 | [Keep cancelled mobile downloads from reappearing](074-prevent-cancelled-download-resurrection.md) | Selesai (tercatat) |
| 075 | [Show a runnable migration command in the README](075-correct-readme-migration-command.md) | Selesai (tercatat) |
| 076 | [Show the remote playback owner on Android while the socket is unavailable](076-observe-mobile-lease-without-socket.md) | Selesai (tercatat) |
| 077 | [Prevent a second web tab from replacing the active tab's playback](077-isolate-web-playback-per-tab.md) | Selesai (tercatat) |
| 078 | [Preserve the observer mini player across exclusive-lease transitions](078-retain-observer-mini-player.md) | Selesai (tercatat) |
| 079 | [Keep the web owner's exclusive lease while playback is paused](079-retain-web-lease-while-paused.md) | Selesai (tercatat) |
| 080 | [Port Web Media Settings Sheet (Quality, Speed, Sleep Timer) to Mobile Client](080-mobile-media-settings-sheet.md) | Selesai; tes dan lint mobile lulus |
| 081 | [Port Media Settings (Quality, Speed, Sleep Timer) to Native Desktop Client](081-desktop-media-settings-dialog.md) | Selesai; gate otomatis lulus, uji GUI native tertunda |
| 082 | [Embed favorit musik pengguna](082-embed-favorite-music.md) | Diimplementasikan; belum di-commit |
| 083 | [Ketersediaan kualitas stream dan preferensi kualitas tinggi](083-stream-quality-availability-and-preference.md) | Diimplementasikan; uji browser manual tertunda |
| 084 | [Kunci scroll halaman belakang saat modal web terbuka](084-lock-background-scroll-for-web-modals.md) | Diimplementasikan; uji browser manual tertunda |
| 085 | [Perbaiki video mini player yang freeze saat diputar](085-fix-video-mini-player-freeze.md) | Diimplementasikan; uji browser interaktif tertunda |
| 086 | [Tampilkan film dan anime setelah rendition pertama siap diputar](086-publish-video-after-playable-encoding.md) | Alur upload baru diimplementasikan; penerimaan browser dan replacement atomik tertunda |
| 087 | [Pindahkan Profile dan Settings web ke halaman Settings](087-move-web-profile-and-settings-modals-to-settings-page.md) | Selesai |
| 088 | [Redesign katalog video dan foto di web, Android, dan desktop](088-redesign-video-photo-lists-cross-platform.md) | Sebagian berjalan; uji GUI manual tertunda |
| 089 | [Cari subtitle gratis untuk film dan episode anime](089-free-film-anime-subtitle-discovery.md) | Jalur pertama dan metadata diimplementasikan; adapter SubDL teruji, GUI tertunda |
| 090 | [Posisi dan gaya subtitle pemutar video](090-redesign-subtitle-safe-area.md) | Diimplementasikan; uji GUI manual tertunda |
| 091 | [Audio Ori kompatibel browser dan satu elemen video web](091-browser-safe-original-video-and-single-web-player.md) | Sebagian berjalan; kode selesai, penerimaan produksi tertunda |

## Memperbarui indeks

Saat pekerjaan berubah, perbarui status di dokumen rencananya dan baris tabel ini pada perubahan yang sama. Gunakan status `Direncanakan`, `Sebagian berjalan`, `Tertahan`, `Selesai`, atau `Digantikan`, serta tulis hambatan atau bukti penyelesaian di dokumen rencana. Status historis yang belum diperiksa ulang jangan diubah menjadi `Selesai` baru tanpa verifikasi.
