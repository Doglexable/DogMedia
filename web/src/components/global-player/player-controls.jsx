import { memo, useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faAlarmClock } from "@fortawesome/free-solid-svg-icons/faAlarmClock";
import { faBackwardStep } from "@fortawesome/free-solid-svg-icons/faBackwardStep";
import { faForwardStep } from "@fortawesome/free-solid-svg-icons/faForwardStep";
import { faInfinity } from "@fortawesome/free-solid-svg-icons/faInfinity";
import { faList } from "@fortawesome/free-solid-svg-icons/faList";
import { faPause } from "@fortawesome/free-solid-svg-icons/faPause";
import { faPlay } from "@fortawesome/free-solid-svg-icons/faPlay";
import { faRepeat } from "@fortawesome/free-solid-svg-icons/faRepeat";
import { faShuffle } from "@fortawesome/free-solid-svg-icons/faShuffle";
import { faSignal } from "@fortawesome/free-solid-svg-icons/faSignal";
import { faUpRightFromSquare } from "@fortawesome/free-solid-svg-icons/faUpRightFromSquare";
import { faVolumeHigh } from "@fortawesome/free-solid-svg-icons/faVolumeHigh";
import { faVolumeLow } from "@fortawesome/free-solid-svg-icons/faVolumeLow";
import { faVolumeXmark } from "@fortawesome/free-solid-svg-icons/faVolumeXmark";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { getLoopButtonTitle } from "./player-utils";
import { visibleMediaQualities } from "../../media-quality";
import { usePopoverClamp } from "./use-popover-clamp";

const SLEEP_TIMER_PRESETS = [5, 15, 30, 45, 60];
const QUALITY_OPTIONS = [
  { value: "ori", label: "Original", badge: "ORI" },
  { value: "high", label: "High", badge: "HD" },
  { value: "med", label: "Medium", badge: "MED" },
  { value: "low", label: "Low", badge: "LOW" },
];

function LoopIcon({ mode }) {
  return (
    <span className="player-loop-icon">
      <FontAwesomeIcon icon={faRepeat} />
      {mode === "queue" && (
        <span className="player-loop-badge" aria-hidden="true">
          <FontAwesomeIcon icon={faInfinity} />
        </span>
      )}
      {mode === "media" && <span className="player-loop-badge" aria-hidden="true">1</span>}
    </span>
  );
}

export const ShuffleButton = memo(function ShuffleButton({ active, disabled = false, onClick }) {
  return (
    <button type="button" className={`player-ghost-button ${active ? "text-[var(--primary)]" : "text-muted"}`} aria-label="Shuffle" aria-pressed={active} disabled={disabled} onClick={onClick} title="Shuffle">
      <FontAwesomeIcon icon={faShuffle} />
    </button>
  );
});

export const LoopButton = memo(function LoopButton({ mode, disabled = false, onClick }) {
  return (
    <button type="button" className={`player-ghost-button ${mode !== "none" ? "text-[var(--primary)]" : "text-muted"}`} aria-label={getLoopButtonTitle(mode)} aria-pressed={mode !== "none"} disabled={disabled} onClick={onClick} title={getLoopButtonTitle(mode)}>
      <LoopIcon mode={mode} />
    </button>
  );
});

export function PlayerModeControls({ loopMode, queueOpen, shuffleEnabled, onOpenQueue, onToggleLoop, onToggleShuffle }) {
  return (
    <>
      <ShuffleButton active={shuffleEnabled} onClick={onToggleShuffle} />
      <LoopButton mode={loopMode} onClick={onToggleLoop} />
      {onOpenQueue && (
        <button type="button" className={`player-ghost-button ${queueOpen ? "text-[var(--primary)]" : "text-muted"}`} aria-label="Queue" aria-pressed={queueOpen} onClick={onOpenQueue} title="Queue">
          <FontAwesomeIcon icon={faList} />
        </button>
      )}
    </>
  );
}

export const QueueButton = memo(function QueueButton({ active, onClick }) {
  return (
    <button type="button" className={`player-ghost-button ${active ? "text-[var(--primary)]" : "text-muted"}`} aria-label="Queue" aria-pressed={active} onClick={onClick} title="Queue">
      <FontAwesomeIcon icon={faList} />
    </button>
  );
});

function formatSleepTimer(seconds) {
  if (!seconds) return "Sleep timer";
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return minutes > 0
    ? `${minutes}:${String(remainingSeconds).padStart(2, "0")}`
    : `0:${String(remainingSeconds).padStart(2, "0")}`;
}

export const SleepTimerControl = memo(function SleepTimerControl({
  remainingSeconds = 0,
  sleepTimerMode = null,
  hasPlaylist = false,
  onSetSleepTimer,
  variant = "ghost",
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const popoverRef = useRef(null);

  usePopoverClamp(popoverRef, open);

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    }
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const active = Boolean(sleepTimerMode) || remainingSeconds > 0;
  const activeLabel = sleepTimerMode === "media"
    ? "end of this media"
    : sleepTimerMode === "playlist"
      ? "end of playlist"
      : `${formatSleepTimer(remainingSeconds)} remaining`;
  const badgeLabel = sleepTimerMode === "media"
    ? "Media"
    : sleepTimerMode === "playlist"
      ? "List"
      : formatSleepTimer(remainingSeconds);
  const label = active ? `Sleep timer: ${activeLabel}` : "Sleep timer";

  const buttonClass = variant === "fullscreen"
    ? `fullscreen-player-icon-button ${active ? "fullscreen-player-icon-button--active" : ""}`
    : variant === "video-ctrl"
      ? `video-player-ctrl-btn ${active ? "video-player-ctrl-btn--active" : ""}`
      : `player-ghost-button ${active ? "text-[var(--primary)]" : "text-muted"}`;

  return (
    <div
      ref={containerRef}
      className={`player-sleep-control ${active ? "player-sleep-control--active" : ""} ${variant === "fullscreen" ? "player-sleep-control--fullscreen" : ""} ${variant === "video-ctrl" ? "player-sleep-control--video-ctrl" : ""} ${open ? "player-sleep-control--open" : ""}`}
    >
      <button
        type="button"
        className={buttonClass}
        aria-label={label}
        aria-pressed={active}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={label}
        onClick={() => setOpen((prev) => !prev)}
      >
        <FontAwesomeIcon icon={faAlarmClock} />
        {active && <span className="player-sleep-badge">{badgeLabel}</span>}
      </button>
      <div ref={popoverRef} className="player-sleep-popover" aria-label="Sleep timer options">
        <div className="player-sleep-presets">
          <button
            type="button"
            className={`player-sleep-preset player-sleep-preset--boundary ${sleepTimerMode === "media" ? "player-sleep-preset--active" : ""}`}
            onClick={() => {
              onSetSleepTimer("media");
              setOpen(false);
            }}
          >
            End of this media
          </button>
          {hasPlaylist && (
            <button
              type="button"
              className={`player-sleep-preset player-sleep-preset--boundary ${sleepTimerMode === "playlist" ? "player-sleep-preset--active" : ""}`}
              onClick={() => {
                onSetSleepTimer("playlist");
                setOpen(false);
              }}
            >
              End of playlist
            </button>
          )}
          {SLEEP_TIMER_PRESETS.map((minutes) => (
            <button
              type="button"
              key={minutes}
              className="player-sleep-preset"
              onClick={() => {
                onSetSleepTimer(minutes);
                setOpen(false);
              }}
            >
              {minutes}m
            </button>
          ))}
        </div>
        <button
          type="button"
          className="player-sleep-clear"
          onClick={() => {
            onSetSleepTimer(0);
            setOpen(false);
          }}
          disabled={!active}
          title="Clear sleep timer"
          aria-label="Clear sleep timer"
        >
          <FontAwesomeIcon icon={faXmark} />
        </button>
      </div>
    </div>
  );
});

export function formatBitrate(bps) {
  if (!bps || typeof bps !== "number") return null;
  if (bps >= 1_000_000) {
    const mbps = (bps / 1_000_000).toFixed(1);
    return `${mbps.endsWith(".0") ? mbps.slice(0, -2) : mbps} Mbps`;
  }
  return `${Math.round(bps / 1000)} kbps`;
}

export function getQualityBitrateLabel(optValue, currentMedia) {
  const mime = currentMedia?.mime_type || "";
  const isVideo = mime.startsWith("video/");
  const isAudio = mime.startsWith("audio/");

  const variant = currentMedia?.encoding_status?.[optValue];
  if (variant?.bitrate) {
    const formatted = formatBitrate(variant.bitrate);
    if (isVideo && variant.height) {
      return `${variant.height}p • ${formatted}`;
    }
    return formatted;
  }

  if (isVideo) {
    if (optValue === "high") return "1080p • ~5 Mbps";
    if (optValue === "med") return "720p • ~2.5 Mbps";
    if (optValue === "low") return "480p • ~1 Mbps";
    if (optValue === "ori") return "Source file";
  }

  if (isAudio) {
    if (optValue === "high") return "256 kbps";
    if (optValue === "med") return "160 kbps";
    if (optValue === "low") return "96 kbps";
    if (optValue === "ori") return "Source file";
  }

  return null;
}

export const QualityControl = memo(function QualityControl({ currentMedia, quality = "ori", actualQuality, onChangeQuality, variant = "ghost" }) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const popoverRef = useRef(null);

  usePopoverClamp(popoverRef, open);

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    }
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const displayedQuality = actualQuality || quality;
  const activeOption = QUALITY_OPTIONS.find((opt) => opt.value === displayedQuality) || QUALITY_OPTIONS[0];
  const visible = visibleMediaQualities(currentMedia?.available_qualities);
  const visibleOptions = QUALITY_OPTIONS.filter((option) => visible.includes(option.value));
  const isModified = displayedQuality !== "ori";
  const activeBitrate = getQualityBitrateLabel(displayedQuality, currentMedia);
  const title = `Quality: ${activeOption.label}${activeBitrate ? ` (${activeBitrate})` : ""}`;

  const buttonClass = variant === "fullscreen"
    ? `fullscreen-player-icon-button ${isModified ? "fullscreen-player-icon-button--active" : ""}`
    : variant === "video-ctrl"
      ? `video-player-ctrl-btn ${isModified ? "video-player-ctrl-btn--active" : ""}`
      : `player-ghost-button ${isModified ? "text-[var(--primary)]" : "text-muted"}`;

  return (
    <div
      ref={containerRef}
      className={`player-quality-control ${variant === "fullscreen" ? "player-quality-control--fullscreen" : ""} ${variant === "video-ctrl" ? "player-quality-control--video-ctrl" : ""} ${open ? "player-quality-control--open" : ""}`}
    >
      <button
        type="button"
        className={buttonClass}
        aria-label={title}
        aria-expanded={open}
        aria-haspopup="listbox"
        title={title}
        onClick={() => setOpen((prev) => !prev)}
      >
        <FontAwesomeIcon icon={faSignal} />
        <span className="player-quality-badge">{activeOption.badge}</span>
      </button>

      <div ref={popoverRef} className="player-quality-popover" role="listbox" aria-label="Media quality options">
        <div className="player-quality-header">
          <span>Quality</span>
          {activeBitrate && (
            <span className="player-quality-bitrate-active">{activeBitrate}</span>
          )}
        </div>
        <div className="player-quality-presets">
          {visibleOptions.map((opt) => {
            const isSelected = opt.value === displayedQuality;
            const bitrateLabel = getQualityBitrateLabel(opt.value, currentMedia);
            return (
              <button
                type="button"
                key={opt.value}
                role="option"
                aria-selected={isSelected}
                className={`player-quality-preset ${isSelected ? "player-quality-preset--active" : ""}`}
                onClick={() => {
                  onChangeQuality(opt.value);
                  setOpen(false);
                }}
              >
                <div className="player-quality-preset-info">
                  <span className="player-quality-preset-name">{opt.label}</span>
                  {bitrateLabel && (
                    <span className="player-quality-preset-bitrate">{bitrateLabel}</span>
                  )}
                </div>
                <span className="player-quality-preset-tag">{opt.badge}</span>
              </button>
            );
          })}
          {visibleOptions.length === 0 && <span className="player-quality-preset-info">Preparing quality options…</span>}
        </div>
      </div>
    </div>
  );
});

function getVolumeIcon(volume, muted) {
  if (muted || volume <= 0) return faVolumeXmark;
  return volume < 0.5 ? faVolumeLow : faVolumeHigh;
}

export const VolumeControl = memo(function VolumeControl({ isImage, muted, volume = 1, onChangeVolume, onToggleMute }) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const popoverRef = useRef(null);

  usePopoverClamp(popoverRef, open);

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    }
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (isImage) return null;

  const safeVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
  const volumePercent = Math.round(safeVolume * 100);
  const effectivePercent = muted ? 0 : volumePercent;
  const label = muted || safeVolume <= 0 ? "Volume (Muted)" : `Volume ${effectivePercent}%`;

  return (
    <div
      ref={containerRef}
      className={`player-volume-control ${muted || safeVolume <= 0 ? "player-volume-control--muted" : ""} ${open ? "player-volume-control--open" : ""}`}
      style={{ "--player-volume-percent": `${effectivePercent}%` }}
    >
      <button
        type="button"
        className="player-volume-button"
        aria-label={label}
        aria-pressed={muted || safeVolume <= 0}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={label}
        onClick={() => setOpen((prev) => !prev)}
        onDoubleClick={onToggleMute}
      >
        <FontAwesomeIcon icon={getVolumeIcon(safeVolume, muted)} />
      </button>
      <div ref={popoverRef} className="player-volume-popover" role="dialog" aria-label="Volume controls">
        <button
          type="button"
          className="player-volume-popover-mute"
          aria-label={muted || safeVolume <= 0 ? "Unmute" : "Mute"}
          title={muted || safeVolume <= 0 ? "Unmute" : "Mute"}
          onClick={onToggleMute}
        >
          <FontAwesomeIcon icon={getVolumeIcon(safeVolume, muted)} />
        </button>
        <input
          type="range"
          className="player-volume-range"
          min="0"
          max="100"
          step="1"
          value={volumePercent}
          aria-label="Volume"
          aria-valuetext={muted ? "Muted" : `${volumePercent}%`}
          title={`Volume ${effectivePercent}%`}
          onChange={(event) => onChangeVolume?.(Number(event.target.value) / 100)}
        />
        <span className="player-volume-percent-label">{effectivePercent}%</span>
      </div>
    </div>
  );
});

export const TransportControls = memo(function TransportControls({ disabled = false, hasNext, hasPrev, isImage, paused, onAdvance, onToggle }) {
  return (
    <>
      <button type="button" className="player-transport-button" aria-label="Previous" disabled={disabled || !hasPrev} onClick={() => onAdvance("prev")} title="Previous">
        <FontAwesomeIcon icon={faBackwardStep} />
      </button>
      <button
        type="button"
        className="player-play-button"
        aria-label={isImage ? "Open media" : paused ? "Play" : "Pause"}
        aria-keyshortcuts={isImage ? undefined : "Space"}
        disabled={disabled}
        onClick={onToggle}
        title={isImage ? "Open media" : paused ? "Play (Space)" : "Pause (Space)"}
      >
        <FontAwesomeIcon icon={isImage ? faUpRightFromSquare : paused ? faPlay : faPause} />
      </button>
      <button type="button" className="player-transport-button" aria-label="Next" disabled={disabled || !hasNext} onClick={() => onAdvance("next")} title="Next">
        <FontAwesomeIcon icon={faForwardStep} />
      </button>
    </>
  );
});
