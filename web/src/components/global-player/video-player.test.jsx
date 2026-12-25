import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { VideoPlayer } from "./video-player";

describe("VideoPlayer", () => {
  const dummyMedia = {
    id: 114,
    title: "DWI-REJEKI-UBE",
    duration: 10,
    mime_type: "video/mp4",
    file_path: "13/114.mp4",
    created_at: "2026-09-16T10:04:33Z",
    category_path: "Film",
    folder: "Film",
  };

  const dummyMeta = {
    icon: {},
    label: "Video",
  };

  it("renders persistent video host, ShinyText title, controls, and metadata", () => {
    const markup = renderToStaticMarkup(
      <VideoPlayer
        autoPlay={false}
        currentMedia={dummyMedia}
        duration={10}
        hasNext={true}
        hasPrev={false}
        liked={false}
        loopMode="none"
        mediaRef={{ current: null }}
        meta={dummyMeta}
        muted={false}
        paused={true}
        position={2}
        queueOpen={false}
        resumePos={null}
        sleepTimerRemaining={null}
        streamSrc="/api/media/114/stream"
        volume={0.85}
        quality="ori"
        actualQuality="ori"
        onChangeQuality={vi.fn()}
        onAdvance={vi.fn()}
        onChangeVolume={vi.fn()}
        onEnded={vi.fn()}
        onLoadedMetadata={vi.fn()}
        onCloseFull={vi.fn()}
        onOpenQueue={vi.fn()}
        onPause={vi.fn()}
        onPlay={vi.fn()}
        onPreventMenu={vi.fn()}
        onResume={vi.fn()}
        onSeek={vi.fn()}
        onTimeUpdate={vi.fn()}
        onToggleLoop={vi.fn()}
        onToggleMute={vi.fn()}
        onToggle={vi.fn()}
        onToggleLike={vi.fn()}
        onSetSleepTimer={vi.fn()}
      />
    );

    expect(markup).toContain("video-player-root");
    expect(markup).toContain("DWI-REJEKI-UBE");
    expect(markup).toContain("video-player-stage");
    expect(markup).not.toContain("<video");
    expect(markup).toContain("shiny-text");
    expect(markup).not.toContain("magnet-wrapper");
    expect(markup).toContain('aria-keyshortcuts="Space"');
    expect(markup).toContain('title="Play (Space)"');
    expect(markup).not.toContain("video-player-hud-badge");
    expect(markup).not.toContain("now-playing-sidebar");
  });

  it("renders resume prompt when resumePos is present", () => {
    const markup = renderToStaticMarkup(
      <VideoPlayer
        autoPlay={false}
        currentMedia={dummyMedia}
        duration={10}
        hasNext={false}
        hasPrev={false}
        liked={false}
        loopMode="none"
        mediaRef={{ current: null }}
        meta={dummyMeta}
        muted={false}
        paused={true}
        position={0}
        queueOpen={false}
        resumePos={4}
        sleepTimerRemaining={null}
        streamSrc="/api/media/114/stream"
        volume={0.85}
        quality="ori"
        actualQuality="ori"
        onChangeQuality={vi.fn()}
        onAdvance={vi.fn()}
        onChangeVolume={vi.fn()}
        onEnded={vi.fn()}
        onLoadedMetadata={vi.fn()}
        onCloseFull={vi.fn()}
        onOpenQueue={vi.fn()}
        onPause={vi.fn()}
        onPlay={vi.fn()}
        onPreventMenu={vi.fn()}
        onResume={vi.fn()}
        onSeek={vi.fn()}
        onTimeUpdate={vi.fn()}
        onToggleLoop={vi.fn()}
        onToggleMute={vi.fn()}
        onToggle={vi.fn()}
        onToggleLike={vi.fn()}
        onSetSleepTimer={vi.fn()}
      />
    );

    expect(markup).toContain("Resume from 0:04");
  });

  it("uses z-index 500 so active session floating pill and panels stay underneath", () => {
    const vaultCss = readFileSync(new URL("../../vault-theme.css", import.meta.url), "utf8");
    const themeCss = readFileSync(new URL("../../theme.css", import.meta.url), "utf8");
    const nowPlayingCss = readFileSync(new URL("../dashboard/now-playing.css", import.meta.url), "utf8");

    // video-player-root must be z-index 500 to match fullscreen-player and sit above dashboard floating pill (310) and panel (320)
    expect(vaultCss).toMatch(/\.video-player-root\s*\{[^}]*z-index:\s*500/s);

    // player-expanded must hide the floating pill and panel
    expect(themeCss).toContain("body.player-expanded .now-playing-floating-pill");
    expect(nowPlayingCss).toContain("body.player-expanded .now-playing-floating-pill");
  });

  it("locks screen orientation to landscape on small screens and unlocks when requested", async () => {
    const { lockScreenToLandscape, unlockScreenOrientation } = await import("./video-player");
    const lockMock = vi.fn().mockResolvedValue(undefined);
    const unlockMock = vi.fn();

    const hadWindow = "window" in globalThis;
    const originalWindow = globalThis.window;

    try {
      globalThis.window = {
        innerWidth: 412,
        innerHeight: 892,
        screen: {
          width: 412,
          height: 892,
          orientation: {
            lock: lockMock,
            unlock: unlockMock,
          },
        },
      };

      await lockScreenToLandscape();
      expect(lockMock).toHaveBeenCalledWith("landscape");

      unlockScreenOrientation();
      expect(unlockMock).toHaveBeenCalled();
    } finally {
      if (hadWindow) {
        globalThis.window = originalWindow;
      } else {
        delete globalThis.window;
      }
    }
  });

  it("does not lock screen orientation on large desktop displays", async () => {
    const { lockScreenToLandscape } = await import("./video-player");
    const lockMock = vi.fn().mockResolvedValue(undefined);

    const hadWindow = "window" in globalThis;
    const originalWindow = globalThis.window;

    try {
      globalThis.window = {
        innerWidth: 1920,
        innerHeight: 1080,
        screen: {
          width: 1920,
          height: 1080,
          orientation: {
            lock: lockMock,
          },
        },
      };

      await lockScreenToLandscape();
      expect(lockMock).not.toHaveBeenCalled();
    } finally {
      if (hadWindow) {
        globalThis.window = originalWindow;
      } else {
        delete globalThis.window;
      }
    }
  });

  it("provides landscape orientation responsiveness and safe-area insets in CSS", () => {
    const vaultCss = readFileSync(new URL("../../vault-theme.css", import.meta.url), "utf8");

    expect(vaultCss).toContain("env(safe-area-inset-top)");
    expect(vaultCss).toContain("env(safe-area-inset-bottom)");
    expect(vaultCss).toMatch(/@media\s*\(max-height:\s*500px\)\s*and\s*\(orientation:\s*landscape\)/);
  });

  it("wraps video player controls on narrow screens so right-side buttons do not clip", () => {
    const vaultCss = readFileSync(new URL("../../vault-theme.css", import.meta.url), "utf8");

    expect(vaultCss).toMatch(
      /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?\.video-player-controls-row\s*\{[^}]*flex-wrap:\s*wrap/
    );
    expect(vaultCss).toMatch(
      /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?\.video-player-controls-group\s*\{[^}]*flex-wrap:\s*wrap/
    );
  });
});
