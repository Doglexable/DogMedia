# Plan 085: Fix video mini player visual freeze on playback

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. When done, update the status row for this plan in
> `plans/README.md`.
>
> **Drift check (run first)**: `git diff --stat f71da27..HEAD -- web/src/components/GlobalPlayer.jsx web/src/components/global-player/mini-player.jsx web/src/components/global-player/video-player.jsx`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: None
- **Category**: bugfix
- **Planned at**: commit `f71da27`, 2026-12-19
- **Execution status**: Diimplementasikan; uji browser interaktif tertunda

## Implementasi

- Preview mini player kini memakai video aktif ketika URL stream tersedia; thumbnail menjadi fallback saat stream belum siap.
- Posisi dan status putar disimpan pada kedua arah perpindahan full ↔ mini, lalu diterapkan sebelum playback dimulai pada elemen baru. Minimize tidak lagi memaksa video pause.
- Tes utilitas handoff dan markup preview mini sudah ditambahkan. Uji interaktif di browser tetap diperlukan untuk memastikan transisi visual dan sinkronisasi pada koneksi lambat.

## Why this matters

When a user plays a video from the web mini player (`VideoMiniPlayer`), audio and the progress timer advance, but the mini player preview image stays frozen on a static thumbnail. Switching between full player and mini player also forces the video to pause and remount a separate `<video>` element.

## Current state

1. **Static thumbnail instead of live `<video>` in `VideoMiniPlayer`** (`web/src/components/global-player/mini-player.jsx:58-75`):
   - `VideoMiniPlayer` only renders `<img src={thumbSrc} className="video-mini-thumb" />` inside `.video-mini-preview`.
   - Meanwhile, `GlobalPlayer.jsx:2277-2295` mounts a separate `<video ref={mediaRef} style={hiddenMediaStyle} />` (`width: 1, height: 1, opacity: 0, pointerEvents: "none"`).
   - Because the visible mini player preview is an `<img>`, pressing Play in the mini player plays audio and updates the scrubber/timer while the preview remains visually frozen.
2. **Separate `<video>` elements and forced pause on Full ↔ Mini transition** (`web/src/components/GlobalPlayer.jsx:1544-1561`, `web/src/components/GlobalPlayer.jsx:2277-2295`, `web/src/components/global-player/video-player.jsx:663`):
   - `GlobalPlayer.jsx` and `VideoPlayer` render two distinct `<video>` DOM nodes (mounted/unmounted based on `isFullPlayer`).
   - `closeFullPlayer` forces `mediaRef.current.pause()` and `setPaused(true)`, and switching back or toggling play in mini player forces the newly mounted `<video>` to reload `streamSrc` and wait for `onLoadedMetadata`.

## Implementation steps

1. **Render live `<video>` inside `VideoMiniPlayer`** (`web/src/components/global-player/mini-player.jsx`, `web/src/components/GlobalPlayer.jsx`, `web/src/vault-theme.css` / `web/src/theme.css`):
   - Pass `mediaRef`, `streamSrc`, `muted`, `volume`, `onPlay`, `onPause`, `onTimeUpdate`, `onLoadedMetadata`, `onEnded`, and `onPreventMenu` to `MiniPlayer` / `VideoMiniPlayer`.
   - Render `<video>` inside `.video-mini-preview` (using `poster={thumbSrc}` or fallback thumbnail when `streamSrc` is not yet ready), styled with `object-fit: cover` to fill the 16:9 preview box.
   - Remove the hidden `<video>` (`style={hiddenMediaStyle}`) at `web/src/components/GlobalPlayer.jsx:2277-2295` when `VideoMiniPlayer` renders it directly.
2. **Preserve playback state and position across Full ↔ Mini switches** (`web/src/components/GlobalPlayer.jsx`):
   - In `openFullPlayer` and `closeFullPlayer`, save `mediaRef.current.currentTime` to `pendingSeekPositionRef.current` and preserve `!paused` via `setShouldAutoPlay(!paused)` (avoid forcing `pause()` on `closeFullPlayer` if mini player supports live video playback).
   - Ensure `handleLoadedMetadata` restores position and resumes playback smoothly when `shouldAutoPlay` is true.
3. **Update tests and verify**:
   - Update `web/src/components/global-player/mini-player.test.jsx` to verify `VideoMiniPlayer` renders a live `<video>` element when `streamSrc` is provided and falls back to thumbnail/icon otherwise.
   - Run `npm run lint`, `npm run test:web`, and `npm run build`.
