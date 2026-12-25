import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRotateLeft } from "@fortawesome/free-solid-svg-icons/faArrowRotateLeft";
import { faArrowRotateRight } from "@fortawesome/free-solid-svg-icons/faArrowRotateRight";
import { faBackwardStep } from "@fortawesome/free-solid-svg-icons/faBackwardStep";
import { faBookmark } from "@fortawesome/free-solid-svg-icons/faBookmark";
import { faClone } from "@fortawesome/free-solid-svg-icons/faClone";
import { faCompress } from "@fortawesome/free-solid-svg-icons/faCompress";
import { faExpand } from "@fortawesome/free-solid-svg-icons/faExpand";
import { faForwardStep } from "@fortawesome/free-solid-svg-icons/faForwardStep";
import { faList } from "@fortawesome/free-solid-svg-icons/faList";
import { faPause } from "@fortawesome/free-solid-svg-icons/faPause";
import { faPlay } from "@fortawesome/free-solid-svg-icons/faPlay";
import { faRotateLeft } from "@fortawesome/free-solid-svg-icons/faRotateLeft";
import { faVolumeHigh } from "@fortawesome/free-solid-svg-icons/faVolumeHigh";
import { faVolumeLow } from "@fortawesome/free-solid-svg-icons/faVolumeLow";
import { faVolumeXmark } from "@fortawesome/free-solid-svg-icons/faVolumeXmark";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { faClosedCaptioning } from "@fortawesome/free-solid-svg-icons/faClosedCaptioning";
import { api } from "../../api";
import { ShinyText } from "../ShinyText";
import { SettingsControl } from "./settings-panel";
import { SpotifyConnectBar } from "./spotify-connect-bar";
import { formatDuration } from "./player-utils";
import { SubtitlesMenu, formatLanguageLabel } from "./subtitles-menu";
import { containedVideoRect, subtitleBottomInset } from "./subtitle-layout";
import { SubtitleSearchDialog } from "./subtitle-search-dialog";
import { AssSubtitleController } from "./ass-subtitle-manager";
import { renderSubtitleCue } from "./subtitle-cue-content";
import { mediaViewTransitionName } from "../../utils/view-transitions";

function getVolumeIcon(volume, muted) {
  if (muted || volume <= 0) return faVolumeXmark;
  return volume < 0.5 ? faVolumeLow : faVolumeHigh;
}

export async function lockScreenToLandscape() {
  if (typeof window === "undefined") return;
  const isSmallScreen =
    window.innerWidth <= 1024 ||
    window.innerHeight <= 1024 ||
    (window.screen?.width && window.screen.width <= 1024) ||
    (window.screen?.height && window.screen.height <= 1024);

  if (!isSmallScreen) return;

  if (window.screen?.orientation && typeof window.screen.orientation.lock === "function") {
    try {
      await window.screen.orientation.lock("landscape");
      return;
    } catch {
      try {
        await window.screen.orientation.lock("landscape-primary");
        return;
      } catch {
        // Browser security policy may restrict orientation lock
      }
    }
  }

  const legacyLock =
    window.screen?.lockOrientation ||
    window.screen?.mozLockOrientation ||
    window.screen?.msLockOrientation;
  if (typeof legacyLock === "function") {
    try {
      legacyLock.call(window.screen, "landscape");
    } catch {
      // Ignored
    }
  }
}

export function unlockScreenOrientation() {
  if (typeof window === "undefined") return;
  if (window.screen?.orientation && typeof window.screen.orientation.unlock === "function") {
    try {
      window.screen.orientation.unlock();
      return;
    } catch {
      // Ignored
    }
  }

  const legacyUnlock =
    window.screen?.unlockOrientation ||
    window.screen?.mozUnlockOrientation ||
    window.screen?.msUnlockOrientation;
  if (typeof legacyUnlock === "function") {
    try {
      legacyUnlock.call(window.screen);
    } catch {
      // Ignored
    }
  }
}

export function VideoPlayer({
  currentMedia,
  duration,
  hasNext,
  hasPrev,
  liked,
  mediaRef,
  videoHost,
  videoParkingRef,
  muted,
  paused,
  position,
  queueOpen,
  resumePos,
  sleepTimerRemaining,
  sleepTimerMode,
  hasPlaylist,
  volume,
  quality,
  actualQuality,
  onChangeQuality,
  onAdvance,
  onChangeVolume,
  onCloseFull,
  onOpenQueue,
  onPreventMenu,
  onResume,
  onSeek,
  onToggleMute,
  onToggle,
  onToggleLike,
  onSetSleepTimer,
  conflict,
  controlsLocked = false,
  canTakeOver = false,
  onTakeOver,
}) {
  const rootRef = useRef(null);
  const cardRef = useRef(null);
  useLayoutEffect(() => {
    if (!videoHost || !cardRef.current) return;
    videoHost.className = "video-player-video-host";
    cardRef.current.prepend(videoHost);
    return () => {
      if (videoParkingRef.current) videoParkingRef.current.appendChild(videoHost);
    };
  }, [videoHost, videoParkingRef]);
  const scrubberRef = useRef(null);
  const hideHudTimeoutRef = useRef(null);
  const clickTimeoutRef = useRef(null);
  const toastTimeoutRef = useRef(null);

  const [showHud, setShowHud] = useState(true);
  const [subtitleMenuOpen, setSubtitleMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPip, setIsPip] = useState(false);
  const [canPip, setCanPip] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [hoverTime, setHoverTime] = useState(null);
  const [hoverPercent, setHoverPercent] = useState(null);
  const [toast, setToast] = useState(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [forcedRotationDeg, setForcedRotationDeg] = useState(90);

  const assControllerRef = useRef(null);
  const temporarySubtitleUrlsRef = useRef([]);
  const [subtitles, setSubtitles] = useState([]);
  const [selectedSubtitleId, setSelectedSubtitleId] = useState(null);
  const [subtitleMode, setSubtitleMode] = useState("ass");
  const [subtitlePrefs, setSubtitlePrefs] = useState(() => {
    try { return { position: "normal", size: "medium", ...JSON.parse(localStorage.getItem("dogmedia.subtitle.preferences") || "{}") }; }
    catch { return { position: "normal", size: "medium" }; }
  });
  const [subtitleRect, setSubtitleRect] = useState(null);
  const [activeCues, setActiveCues] = useState([]);
  const [subtitleSearchOpen, setSubtitleSearchOpen] = useState(false);

  useEffect(() => () => {
    for (const url of temporarySubtitleUrlsRef.current) URL.revokeObjectURL(url);
    temporarySubtitleUrlsRef.current = [];
  }, [currentMedia?.id]);

  const mediaDuration = duration || currentMedia?.duration || 0;
  const max = Math.max(mediaDuration, position, 1);
  const playedPercent = Math.min(Math.max((position / max) * 100, 0), 100);
  const volumePercent = Math.round((muted ? 0 : volume) * 100);
  const showFeedbackToast = useCallback((msg, icon = null) => {
    setToast({ message: msg, icon });
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => {
      setToast(null);
    }, 1200);
  }, []);

  // Fetch available subtitles for current media
  useEffect(() => {
    let cancelled = false;
    const mediaId = currentMedia?.id;
    if (!mediaId) {
      setSubtitles([]);
      setSelectedSubtitleId(null);
      return;
    }

    async function loadSubtitles() {
      try {
        const [res, mine] = await Promise.all([api(`/api/media/${mediaId}/subtitles`), api(`/api/media/${mediaId}/my-subtitles`)]);
        const shared = res.ok ? await res.json() : [];
        const personal = mine.ok ? await mine.json() : [];
        const data = [...(Array.isArray(shared) ? shared : []), ...(Array.isArray(personal) ? personal : [])];
        if (!cancelled && Array.isArray(data)) {
          setSubtitles(data);
          const defaultSub = data.find((s) => s.isDefault) || data[0];
          if (defaultSub) {
            setSelectedSubtitleId(defaultSub.id);
          } else {
            setSelectedSubtitleId(null);
          }
        }
      } catch {
        if (!cancelled) {
          setSubtitles([]);
          setSelectedSubtitleId(null);
        }
      }
    }

    loadSubtitles();

    return () => {
      cancelled = true;
    };
  }, [currentMedia?.id]);

  const selectedTrack = subtitles.find((s) => s.id === selectedSubtitleId);

  useEffect(() => {
    const video = mediaRef.current;
    if (!video || !selectedTrack || (subtitleMode === "ass" && selectedTrack.hasAssStyling)) return;
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.label = formatLanguageLabel(selectedTrack.language);
    track.srclang = selectedTrack.language;
    track.src = selectedTrack.vttUrl || `/api/media/${currentMedia?.id}/subtitles/${selectedTrack.id}/vtt`;
    track.default = true;
    video.appendChild(track);
    return () => track.remove();
  }, [currentMedia?.id, mediaRef, selectedTrack, subtitleMode]);

  // Manage ASS rendering and native text tracks
  useEffect(() => {
    const videoEl = mediaRef.current;
    if (!videoEl) return;

    if (selectedTrack && subtitleMode === "ass" && selectedTrack.hasAssStyling) {
      // In ASS mode, hide native browser tracks so they don't double render
      if (videoEl.textTracks) {
        for (let i = 0; i < videoEl.textTracks.length; i++) {
          videoEl.textTracks[i].mode = "disabled";
        }
      }

      if (!assControllerRef.current) {
        assControllerRef.current = new AssSubtitleController(videoEl);
      }

      const assUrl = selectedTrack.assUrl || `/api/media/${currentMedia?.id}/subtitles/${selectedTrack.id}/ass`;
      assControllerRef.current.attach(assUrl).catch((err) => {
        console.warn("Failed to render ASS styling, switching to VTT:", err);
        setSubtitleMode("vtt");
      });
    } else {
      // In VTT mode or no subtitle: tear down ASS controller
      if (assControllerRef.current) {
        assControllerRef.current.destroy();
      }

      // If in VTT mode and track is selected, enable native track
      if (videoEl.textTracks) {
        for (let i = 0; i < videoEl.textTracks.length; i++) {
          videoEl.textTracks[i].mode = selectedTrack ? "hidden" : "disabled";
        }
      }
    }
  }, [currentMedia?.id, mediaRef, selectedSubtitleId, selectedTrack, subtitleMode]);

  useEffect(() => {
    const stage = cardRef.current;
    const video = mediaRef.current;
    if (!stage || !video) return;
    const measure = () => setSubtitleRect(containedVideoRect(stage.clientWidth, stage.clientHeight, video.videoWidth, video.videoHeight));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    video.addEventListener("loadedmetadata", measure);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); video.removeEventListener("loadedmetadata", measure); window.removeEventListener("resize", measure); };
  }, [currentMedia?.id, mediaRef]);

  useEffect(() => {
    const video = mediaRef.current;
    if (!video || !selectedTrack || (subtitleMode === "ass" && selectedTrack.hasAssStyling)) { setActiveCues([]); return; }
    const track = video.textTracks?.[0];
    if (!track) { setActiveCues([]); return; }
    track.mode = "hidden";
    const update = () => setActiveCues(Array.from(track.activeCues || []));
    track.addEventListener("cuechange", update);
    video.addEventListener("seeked", update);
    update();
    return () => { track.removeEventListener("cuechange", update); video.removeEventListener("seeked", update); };
  }, [mediaRef, currentMedia?.id, selectedTrack, subtitleMode]);

  const updateSubtitlePrefs = (patch) => {
    setSubtitlePrefs((current) => {
      const next = { ...current, ...patch };
      try { localStorage.setItem("dogmedia.subtitle.preferences", JSON.stringify(next)); } catch { /* storage unavailable */ }
      return next;
    });
  };

  // Clean up ASS controller on unmount
  useEffect(() => {
    return () => {
      if (assControllerRef.current) {
        assControllerRef.current.destroy();
        assControllerRef.current = null;
      }
    };
  }, []);

  // Sync fullscreen state & orientation lock
  useEffect(() => {
    const handleFullscreenChange = async () => {
      const isFs = Boolean(
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement
      );
      setIsFullscreen(isFs);

      if (isFs) {
        await lockScreenToLandscape();
      } else {
        unlockScreenOrientation();
      }
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    document.addEventListener("mozfullscreenchange", handleFullscreenChange);
    document.addEventListener("MSFullscreenChange", handleFullscreenChange);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
      document.removeEventListener("mozfullscreenchange", handleFullscreenChange);
      document.removeEventListener("MSFullscreenChange", handleFullscreenChange);
      unlockScreenOrientation();
    };
  }, []);

  // Attempt landscape orientation on mobile/small screens while video player is open
  useEffect(() => {
    lockScreenToLandscape();

    return () => {
      unlockScreenOrientation();
    };
  }, []);

  // Auto-flip CSS landscape rotation (90deg / -90deg) using device tilt when OS keeps portrait viewport
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const handleDeviceOrientation = (event) => {
      if (typeof event.gamma !== "number") return;
      if (event.gamma > 30) {
        setForcedRotationDeg(90);
      } else if (event.gamma < -30) {
        setForcedRotationDeg(-90);
      }
    };
    window.addEventListener("deviceorientation", handleDeviceOrientation);
    return () => {
      window.removeEventListener("deviceorientation", handleDeviceOrientation);
    };
  }, []);

  // Sync picture-in-picture state
  useEffect(() => {
    const videoEl = mediaRef.current;
    if (!videoEl) return;
    if (document.pictureInPictureEnabled && typeof videoEl.requestPictureInPicture === "function") {
      setCanPip(true);
    }
    const handleEnterPip = () => setIsPip(true);
    const handleLeavePip = () => setIsPip(false);
    videoEl.addEventListener("enterpictureinpicture", handleEnterPip);
    videoEl.addEventListener("leavepictureinpicture", handleLeavePip);
    return () => {
      videoEl.removeEventListener("enterpictureinpicture", handleEnterPip);
      videoEl.removeEventListener("leavepictureinpicture", handleLeavePip);
    };
  }, [mediaRef]);

  // Auto-hide HUD when mouse is inactive and video is playing
  const resetHudTimer = useCallback(() => {
    setShowHud(true);
    if (hideHudTimeoutRef.current) clearTimeout(hideHudTimeoutRef.current);
    if (!paused && !subtitleMenuOpen) {
      hideHudTimeoutRef.current = setTimeout(() => {
        if (!isScrubbing) {
          setShowHud(false);
        }
      }, 2500);
    }
  }, [paused, isScrubbing, subtitleMenuOpen]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.addEventListener("mousemove", resetHudTimer);
    return () => root.removeEventListener("mousemove", resetHudTimer);
  }, [resetHudTimer]);

  useEffect(() => {
    if (paused || subtitleMenuOpen) {
      setShowHud(true);
      if (hideHudTimeoutRef.current) clearTimeout(hideHudTimeoutRef.current);
    } else {
      resetHudTimer();
    }
  }, [paused, resetHudTimer, subtitleMenuOpen]);

  // Fullscreen toggle
  const toggleFullscreen = useCallback(async () => {
    try {
      const isFs = Boolean(
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement
      );

      if (!isFs) {
        const el = rootRef.current;
        if (el?.requestFullscreen) {
          await el.requestFullscreen();
        } else if (el?.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        } else if (el?.mozRequestFullScreen) {
          await el.mozRequestFullScreen();
        } else if (el?.msRequestFullscreen) {
          await el.msRequestFullscreen();
        } else if (mediaRef.current?.webkitEnterFullscreen) {
          mediaRef.current.webkitEnterFullscreen();
        }
        showFeedbackToast("Fullscreen", faExpand);
        await lockScreenToLandscape();
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (document.webkitExitFullscreen) {
          await document.webkitExitFullscreen();
        } else if (document.mozCancelFullScreen) {
          await document.mozCancelFullScreen();
        } else if (document.msExitFullscreen) {
          await document.msExitFullscreen();
        }
        unlockScreenOrientation();
        showFeedbackToast("Exit Fullscreen", faCompress);
      }
    } catch {
      // Ignored
    }
  }, [mediaRef, showFeedbackToast]);

  // Picture in picture toggle
  const togglePip = useCallback(async () => {
    try {
      if (!document.pictureInPictureElement) {
        if (mediaRef.current?.requestPictureInPicture) {
          await mediaRef.current.requestPictureInPicture();
          showFeedbackToast("Picture in Picture", faClone);
        }
      } else {
        if (document.exitPictureInPicture) {
          await document.exitPictureInPicture();
        }
      }
    } catch {
      // Ignored
    }
  }, [mediaRef, showFeedbackToast]);

  // Close full player and release orientation lock
  const handleClose = useCallback(() => {
    const isFs = Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement
    );
    if (isFs) {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    }
    unlockScreenOrientation();
    onCloseFull?.();
  }, [onCloseFull]);

  // Playback speed
  const handleSelectRate = useCallback((rate) => {
    if (mediaRef.current) {
      mediaRef.current.playbackRate = rate;
    }
    setPlaybackRate(rate);
    showFeedbackToast(`Speed ${rate}x`);
  }, [mediaRef, showFeedbackToast]);

  // Skip time helper
  const handleSkipSeconds = useCallback((delta) => {
    if (controlsLocked) return;
    const nextTime = Math.min(Math.max(position + delta, 0), max);
    onSeek(nextTime);
    showFeedbackToast(delta > 0 ? `+${delta}s` : `${delta}s`, delta > 0 ? faArrowRotateRight : faArrowRotateLeft);
  }, [controlsLocked, max, onSeek, position, showFeedbackToast]);

  // Scrubber hover & seek
  const isCssRotatedLandscape = useCallback(() => {
    return typeof window !== "undefined" && Boolean(
      window.matchMedia?.("(max-width: 767px) and (orientation: portrait)")?.matches
    );
  }, []);

  const calculateScrubTime = useCallback((e) => {
    if (!scrubberRef.current) return { time: 0, percent: 0 };
    const rect = scrubberRef.current.getBoundingClientRect();
    let raw;
    if (isCssRotatedLandscape()) {
      raw = forcedRotationDeg === -90
        ? (rect.bottom - e.clientY) / Math.max(rect.height, 1)
        : (e.clientY - rect.top) / Math.max(rect.height, 1);
    } else {
      raw = (e.clientX - rect.left) / Math.max(rect.width, 1);
    }
    const percent = Math.min(Math.max(raw, 0), 1);
    return { time: percent * max, percent: percent * 100 };
  }, [forcedRotationDeg, isCssRotatedLandscape, max]);

  const handleScrubberMouseMove = (e) => {
    if (controlsLocked) return;
    const { time, percent } = calculateScrubTime(e);
    setHoverTime(time);
    setHoverPercent(percent);
    if (isScrubbing) {
      onSeek(time);
    }
  };

  const handleScrubberMouseDown = (e) => {
    if (controlsLocked) return;
    setIsScrubbing(true);
    const { time } = calculateScrubTime(e);
    onSeek(time);
    const handleMouseUp = () => {
      setIsScrubbing(false);
      window.removeEventListener("mouseup", handleMouseUp);
    };
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Video stage click & double-click interactions
  const handleStageClick = (e) => {
    if (e.target.closest("button, input, a, [role='slider'], [role='menu'], [role='menuitem'], [role='listbox'], [role='option'], .spotify-connect-bar")) return;

    if (clickTimeoutRef.current) {
      clearTimeout(clickTimeoutRef.current);
      clickTimeoutRef.current = null;
      // Double click!
      if (!cardRef.current) return;
      const rect = cardRef.current.getBoundingClientRect();
      const relativeX = isCssRotatedLandscape()
        ? (forcedRotationDeg === -90
          ? (rect.bottom - e.clientY) / Math.max(rect.height, 1)
          : (e.clientY - rect.top) / Math.max(rect.height, 1))
        : (e.clientX - rect.left) / Math.max(rect.width, 1);
      if (relativeX < 0.28) {
        handleSkipSeconds(-10);
      } else if (relativeX > 0.72) {
        handleSkipSeconds(10);
      } else {
        toggleFullscreen();
      }
    } else {
      clickTimeoutRef.current = setTimeout(() => {
        if (!controlsLocked) {
          onToggle();
        }
        clickTimeoutRef.current = null;
      }, 220);
    }
  };

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.defaultPrevented) return;
      if (subtitleSearchOpen || document.querySelector(".subtitle-search-overlay")) return;
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable) return;

      switch (e.key.toLowerCase()) {
        case " ":
        case "k":
          e.preventDefault();
          if (!controlsLocked) {
            onToggle();
          }
          break;
        case "arrowleft":
        case "j":
          e.preventDefault();
          if (!controlsLocked) {
            handleSkipSeconds(e.shiftKey ? -10 : -5);
          }
          break;
        case "arrowright":
        case "l":
          e.preventDefault();
          if (!controlsLocked) {
            handleSkipSeconds(e.shiftKey ? 10 : 5);
          }
          break;
        case "arrowup":
          e.preventDefault();
          if (controlsLocked) break;
          onChangeVolume(Math.min(volume + 0.1, 1));
          showFeedbackToast(`Volume ${Math.round(Math.min(volume + 0.1, 1) * 100)}%`, faVolumeHigh);
          break;
        case "arrowdown":
          e.preventDefault();
          if (controlsLocked) break;
          onChangeVolume(Math.max(volume - 0.1, 0));
          showFeedbackToast(`Volume ${Math.round(Math.max(volume - 0.1, 0) * 100)}%`, faVolumeLow);
          break;
        case "m":
          e.preventDefault();
          if (controlsLocked) break;
          onToggleMute();
          showFeedbackToast(muted ? "Unmuted" : "Muted", muted ? faVolumeHigh : faVolumeXmark);
          break;
        case "f":
          e.preventDefault();
          toggleFullscreen();
          break;
        case "escape":
          if (!document.fullscreenElement) {
            e.preventDefault();
            handleClose();
          }
          break;
        case "0":
        case "1":
        case "2":
        case "3":
        case "4":
        case "5":
        case "6":
        case "7":
        case "8":
        case "9":
          e.preventDefault();
          if (!controlsLocked) {
            onSeek((Number(e.key) / 10) * max);
          }
          break;
        case "c":
          if (subtitles.length > 0) {
            e.preventDefault();
            const currentIndex = subtitles.findIndex((s) => s.id === selectedSubtitleId);
            if (!selectedSubtitleId) {
              const nextSub = subtitles[0];
              setSelectedSubtitleId(nextSub.id);
              showFeedbackToast(`Subtitles: ${formatLanguageLabel(nextSub.language)}`, faClosedCaptioning);
            } else if (currentIndex < subtitles.length - 1) {
              const nextSub = subtitles[currentIndex + 1];
              setSelectedSubtitleId(nextSub.id);
              showFeedbackToast(`Subtitles: ${formatLanguageLabel(nextSub.language)}`, faClosedCaptioning);
            } else {
              setSelectedSubtitleId(null);
              showFeedbackToast("Subtitles Off", faClosedCaptioning);
            }
          }
          break;
        case "n":
          if (!controlsLocked && hasNext && onAdvance) {
            e.preventDefault();
            onAdvance("next");
          }
          break;
        case "p":
          if (!controlsLocked && hasPrev && onAdvance) {
            e.preventDefault();
            onAdvance("prev");
          }
          break;
        case "q":
          if (onOpenQueue) {
            e.preventDefault();
            onOpenQueue();
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    controlsLocked,
    handleClose,
    handleSkipSeconds,
    hasNext,
    hasPrev,
    max,
    muted,
    onAdvance,
    onChangeVolume,
    onOpenQueue,
    onSeek,
    onToggle,
    onToggleMute,
    selectedSubtitleId,
    subtitleSearchOpen,
    showFeedbackToast,
    subtitles,
    toggleFullscreen,
    volume,
  ]);

  return (
    <div
      ref={rootRef}
      className={`video-player-root ${conflict ? "has-connect-bar " : ""}${forcedRotationDeg === -90 ? "video-player-root--rotate-ccw " : ""}${!showHud && !paused ? "video-player-root--hide-cursor" : ""} ${queueOpen ? "video-player-root--with-queue-sidebar" : ""}`}
      onContextMenu={onPreventMenu}
      onClick={handleStageClick}
    >
      {/* Ambient Glow Backdrop */}
      <div className="video-player-ambient-glow" aria-hidden="true" />

      {/* Fullscreen Video Canvas Stage */}
      <div
        ref={cardRef}
        className="video-player-stage"
        style={{ viewTransitionName: mediaViewTransitionName(currentMedia?.id) }}
      >

        {activeCues.length > 0 && subtitleRect && (
          <div className={`video-player-cue video-player-cue--${subtitlePrefs.size}`} style={{ left: subtitleRect.left, top: subtitleRect.top, width: subtitleRect.width, height: subtitleRect.height }} aria-live="off">
            <span style={{ bottom: subtitleBottomInset(subtitleRect.height, showHud, subtitlePrefs.position === "higher") }}>
              {activeCues.map((cue, index) => <Fragment key={`${cue.id || index}-${index}`}>
                {index > 0 && <br />}{renderSubtitleCue(cue)}
              </Fragment>)}
            </span>
          </div>
        )}

        {/* Floating Feedback Toast */}
        {toast && (
          <div className="video-player-feedback-toast" role="status">
            {toast.icon && <FontAwesomeIcon icon={toast.icon} />}
            <span>{toast.message}</span>
          </div>
        )}

        {/* Fullscreen On-Screen HUD Overlay */}
        <div className={`video-player-hud ${showHud ? "video-player-hud--visible" : ""}`}>
          <div className="video-player-hud-scrim-top" />
          <div className="video-player-hud-scrim-bottom" />

          {/* Top HUD Bar */}
          <div className="video-player-hud-top" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3.5 min-w-0">
              <button
                type="button"
                className="video-player-btn-icon"
                aria-label="Close fullscreen player"
                title="Close (Esc)"
                onClick={handleClose}
              >
                <FontAwesomeIcon icon={faXmark} />
              </button>

              <h1 className="text-base font-bold text-white drop-shadow truncate max-w-2xl" title={currentMedia?.title}>
                <ShinyText text={currentMedia?.title || "Video"} speed={4} />
              </h1>
            </div>
          </div>

          {/* Center Play/Pause Button */}
          <div className="video-player-hud-center">
            <button
              type="button"
              className="video-player-center-btn"
              aria-label={paused ? "Play" : "Pause"}
              title={paused ? "Play (Space)" : "Pause (Space)"}
              onClick={(e) => {
                e.stopPropagation();
                onToggle();
              }}
            >
              <FontAwesomeIcon icon={paused ? faPlay : faPause} />
            </button>
          </div>

          {/* Bottom HUD Bar */}
          <div className="video-player-hud-bottom" onClick={(e) => e.stopPropagation()}>
            {/* Scrubber */}
            <div
              ref={scrubberRef}
              className={`video-player-scrubber-wrap ${controlsLocked ? "opacity-50 pointer-events-none" : ""}`}
              onMouseMove={handleScrubberMouseMove}
              onMouseLeave={() => {
                setHoverTime(null);
                setHoverPercent(null);
              }}
              onMouseDown={handleScrubberMouseDown}
              role="slider"
              aria-disabled={controlsLocked}
              aria-label="Seek slider"
              aria-valuemin={0}
              aria-valuemax={max}
              aria-valuenow={position}
              aria-valuetext={formatDuration(position)}
            >
              <div className="video-player-scrubber-track">
                <div
                  className="video-player-scrubber-played"
                  style={{ width: `${playedPercent}%` }}
                />
                <div
                  className="video-player-scrubber-thumb"
                  style={{ left: `${playedPercent}%` }}
                />
              </div>

              {hoverTime !== null && hoverPercent !== null && (
                <div
                  className="video-player-scrubber-tooltip"
                  style={{ left: `${hoverPercent}%` }}
                >
                  {formatDuration(hoverTime)}
                </div>
              )}
            </div>

            {/* Controls Bar Row */}
            <div className="video-player-controls-row">
              {/* Left Controls */}
              <div className="video-player-controls-group">
                <button
                  type="button"
                  className="video-player-ctrl-btn video-player-ctrl-btn--primary"
                  aria-label={paused ? "Play" : "Pause"}
                  aria-keyshortcuts="Space"
                  title={paused ? "Play (Space)" : "Pause (Space)"}
                  disabled={controlsLocked}
                  onClick={onToggle}
                >
                  <FontAwesomeIcon icon={paused ? faPlay : faPause} />
                </button>

                <button
                  type="button"
                  className="video-player-ctrl-btn"
                  aria-label="Previous"
                  disabled={controlsLocked || !hasPrev}
                  title="Previous video"
                  onClick={() => onAdvance?.("prev")}
                >
                  <FontAwesomeIcon icon={faBackwardStep} />
                </button>

                <button
                  type="button"
                  className="video-player-ctrl-btn"
                  aria-label="Rewind 10 seconds"
                  title="Rewind 10s (Left Arrow)"
                  disabled={controlsLocked}
                  onClick={() => handleSkipSeconds(-10)}
                >
                  <FontAwesomeIcon icon={faArrowRotateLeft} />
                </button>

                <button
                  type="button"
                  className="video-player-ctrl-btn"
                  aria-label="Forward 10 seconds"
                  title="Forward 10s (Right Arrow)"
                  disabled={controlsLocked}
                  onClick={() => handleSkipSeconds(10)}
                >
                  <FontAwesomeIcon icon={faArrowRotateRight} />
                </button>

                <button
                  type="button"
                  className="video-player-ctrl-btn"
                  aria-label="Next"
                  disabled={controlsLocked || !hasNext}
                  title="Next video"
                  onClick={() => onAdvance?.("next")}
                >
                  <FontAwesomeIcon icon={faForwardStep} />
                </button>

                {/* Volume Slider */}
                <div className="video-player-volume-group">
                  <button
                    type="button"
                    className="video-player-ctrl-btn"
                    aria-label={muted || volume <= 0 ? "Unmute (M)" : "Mute (M)"}
                    disabled={controlsLocked}
                    title={muted || volume <= 0 ? "Unmute (M)" : "Mute (M)"}
                    onClick={onToggleMute}
                  >
                    <FontAwesomeIcon icon={getVolumeIcon(volume, muted)} />
                  </button>
                  <div className="video-player-volume-slider-wrap">
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={volumePercent}
                      aria-label="Volume"
                      aria-valuetext={muted ? "Muted" : `${volumePercent}%`}
                      title={`Volume ${volumePercent}%`}
                      onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
                      disabled={controlsLocked}
                      className="video-player-volume-range"
                    />
                  </div>
                </div>

                {/* Timestamps */}
                <div className="video-player-time-display">
                  <span>{formatDuration(position)}</span>
                  <span className="opacity-50 mx-1">/</span>
                  <span className="opacity-75">{formatDuration(max)}</span>
                </div>
              </div>

              {/* Right Controls */}
              <div className="video-player-controls-group">
                {/* Subtitles Menu */}
                {(
                  <SubtitlesMenu
                    subtitles={subtitles}
                    selectedSubtitleId={selectedSubtitleId}
                    subtitleMode={subtitleMode}
                    subtitlePrefs={subtitlePrefs}
                    onOpenChange={setSubtitleMenuOpen}
                    onSubtitlePrefsChange={updateSubtitlePrefs}
                    onSearch={() => setSubtitleSearchOpen(true)}
                    onSelectSubtitle={(id) => {
                      setSelectedSubtitleId(id);
                      const track = subtitles.find((s) => s.id === id);
                      if (track) {
                        showFeedbackToast(
                          `Subtitles: ${formatLanguageLabel(track.language)}`,
                          faClosedCaptioning
                        );
                      } else {
                        showFeedbackToast("Subtitles Off", faClosedCaptioning);
                      }
                    }}
                    onSelectMode={(mode) => {
                      setSubtitleMode(mode);
                      showFeedbackToast(
                        mode === "ass" ? "Subtitles: Full ASS Styling" : "Subtitles: Standard WebVTT",
                        faClosedCaptioning
                      );
                    }}
                  />
                )}

                {/* Unified Settings — Quality / Speed / Timer */}
                <SettingsControl
                  disabled={controlsLocked}
                  variant="video-ctrl"
                  showSpeed
                  currentMedia={currentMedia}
                  quality={quality}
                  actualQuality={actualQuality}
                  onChangeQuality={onChangeQuality}
                  playbackRate={playbackRate}
                  onSelectRate={handleSelectRate}
                  sleepTimerRemaining={sleepTimerRemaining}
                  sleepTimerMode={sleepTimerMode}
                  hasPlaylist={hasPlaylist}
                  onSetSleepTimer={onSetSleepTimer}
                />

                {/* Favorite */}
                <button
                  type="button"
                  className={`video-player-ctrl-btn ${liked ? "video-player-ctrl-btn--active" : ""}`}
                  aria-label={liked ? "Remove from favorites" : "Add to favorites"}
                  title={liked ? "Remove from favorites" : "Add to favorites"}
                  onClick={onToggleLike}
                >
                  <FontAwesomeIcon icon={faBookmark} />
                </button>

                {/* Queue Toggle */}
                {onOpenQueue && (
                  <button
                    type="button"
                    className={`video-player-ctrl-btn ${queueOpen ? "video-player-ctrl-btn--active" : ""}`}
                    aria-label="Queue (Q)"
                    aria-pressed={queueOpen}
                    title="Queue (Q)"
                    onClick={onOpenQueue}
                  >
                    <FontAwesomeIcon icon={faList} />
                  </button>
                )}

                {/* Picture in Picture */}
                {canPip && (
                  <button
                    type="button"
                    className={`video-player-ctrl-btn ${isPip ? "video-player-ctrl-btn--active" : ""}`}
                    aria-label="Picture in picture"
                    title="Picture in Picture"
                    onClick={togglePip}
                  >
                    <FontAwesomeIcon icon={faClone} />
                  </button>
                )}

                {/* Fullscreen Button */}
                <button
                  type="button"
                  className="video-player-ctrl-btn"
                  aria-label={isFullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"}
                  title={isFullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"}
                  onClick={toggleFullscreen}
                >
                  <FontAwesomeIcon icon={isFullscreen ? faCompress : faExpand} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Resume Playback Prompt Banner */}
      {resumePos !== null && (
        <div className="fixed left-1/2 bottom-20 -translate-x-1/2 z-50">
          <button
            type="button"
            onClick={onResume}
            className="px-5 py-2.5 rounded-full bg-rose-600/90 hover:bg-rose-500 text-white font-bold text-sm shadow-xl backdrop-blur-md flex items-center gap-2 transition-transform hover:scale-105"
          >
            <FontAwesomeIcon icon={faRotateLeft} />
            Resume from {formatDuration(resumePos)}
          </button>
        </div>
      )}

      {/* Spotify Connect Bar */}
      <SpotifyConnectBar
        className="video-player-connect-bar"
        conflict={conflict}
        canTakeOver={canTakeOver}
        onTakeOver={onTakeOver}
      />
      {subtitleSearchOpen && currentMedia && <SubtitleSearchDialog
        media={currentMedia}
        sharedTracks={subtitles}
        onClose={() => setSubtitleSearchOpen(false)}
        onImported={(track) => {
          let selected = track;
          if (track.temporary && track.vtt) {
            const vttUrl = URL.createObjectURL(new Blob([track.vtt], { type: "text/vtt" }));
            temporarySubtitleUrlsRef.current.push(vttUrl);
            selected = { ...track, vttUrl, vtt: undefined };
          }
          setSubtitles((current) => [...current.filter((item) => item.id !== selected.id), selected]);
          setSelectedSubtitleId(selected.id);
        }}
      />}
    </div>
  );
}

export default VideoPlayer;
