import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { matchPath, useLocation, useNavigate } from "react-router-dom";
import { api, createPlaybackSession, forceReleasePlaybackLease, getPlaybackLease, heartbeatPlaybackLease, mediaThumbnailUrl, playbackSocketUrl, preparePlaybackStream, releasePlaybackLease, requestPlaybackSocketTicket, resumePlaybackSession } from "../api";
import { useAccess } from "../access-context";
import { conflictFromError, shouldHandleLeaseLoss } from "./global-player/exclusive-session";
import { createPlaybackSocket } from "./global-player/playback-socket";
import { clearStoredPlaybackSession, getStoredPlaybackSession, readStoredPlaybackSession, storePlaybackSession } from "./global-player/playback-session-storage";
import { fetchLyrics, getCachedLyrics, isLyricsLoaded, fetchMediaItem } from "./global-player/lyrics-cache";
import { MiniPlayer } from "./global-player/mini-player";
import { lazyWithRetry } from "../utils/lazy-with-retry";
import {
  getMediaSessionMetadata,
  registerMediaSessionActionHandlers,
} from "./global-player/media-session";
import { hiddenMediaStyle } from "./global-player/player-styles";
import {
  LOOP_MODES,
  PAUSE_CACHE_TTL_MS,
  addStoredRecentMediaId,
  getAutoQueueEndpoint,
  getCategoryQuery as categoryQuery,
  getCompletionAction,
  getVideoHandoff,
  getMediaMeta as mediaMeta,
  getNextLoopMode as nextLoopMode,
  getPlaylistSuggestionRoute,
  getQueueBoundaryParams,
  handlePlaybackBeforeUnload,
  isPauseTimeoutExpired,
  isRangeTarget,
  seekAndMaybePlay,
  shouldCompleteSleepTimer,
  shouldHandleMediaHotkeys,
  shouldHandleSpaceKey,
  shouldPreventPageUnload,
  shouldSuggestSiblingMedia,
} from "./global-player/player-utils";
import { actualMediaQuality, MEDIA_QUALITY_STORAGE_KEY, readMediaQuality } from "../media-quality";
import { useEqualizer } from "./global-player/use-equalizer";
import { runViewTransition } from "../utils/view-transitions";
import { animateCollectionAdd, captureCollectionOrigin } from "./collection-flight";
import { getPlaybackDocumentTitle } from "./global-player/document-title";
import { SETTINGS_KEYS, getAppSetting } from "../utils/settings";

const PlayerContext = createContext(null);
const PlayerLibraryContext = createContext(null);
const FullPlayer = lazyWithRetry(() => import("./global-player/full-player").then((module) => ({ default: module.FullPlayer })));
const QueuePanel = lazyWithRetry(() => import("./global-player/queue-panel").then((module) => ({ default: module.QueuePanel })));
const SleepTimerCompleteDialog = lazyWithRetry(() => import("./global-player/sleep-timer-complete-dialog").then((module) => ({ default: module.SleepTimerCompleteDialog })));
const PlaylistCompleteDialog = lazyWithRetry(() => import("./global-player/playlist-complete-dialog").then((module) => ({ default: module.PlaylistCompleteDialog })));
const DEFAULT_DOCUMENT_TITLE = "Dogmedia";
const PLAYER_VOLUME_KEY = "pfs:player-volume";
const PLAYER_MUTED_KEY = "pfs:player-muted";
const DEFAULT_VOLUME = 0.85;
const NOW_PLAYING_PAUSE_DEBOUNCE_MS = 1500;
const SLEEP_TIMER_MAX_MINUTES = 60;

export function useGlobalPlayer() {
  return useContext(PlayerContext);
}

export function useGlobalPlayerLibrary() {
  return useContext(PlayerLibraryContext);
}

function readMediaItem(response) {
  if (!response.ok) throw new Error("Media unavailable");
  return response.json();
}

function clampVolume(value) {
  if (!Number.isFinite(value)) return DEFAULT_VOLUME;
  return Math.min(Math.max(value, 0), 1);
}

function readStoredVolume() {
  if (typeof window === "undefined") return DEFAULT_VOLUME;
  const stored = Number.parseFloat(window.localStorage.getItem(PLAYER_VOLUME_KEY));
  return clampVolume(stored);
}

function readStoredMuted() {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(PLAYER_MUTED_KEY) === "true";
}

export function GlobalPlayerProvider({ children }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { tier = 0, id: accountId } = useAccess() || {};
  const mediaRef = useRef(null);
  const videoParkingRef = useRef(null);
  const [videoHost] = useState(() => typeof document === "undefined" ? null : document.createElement("div"));
  const loadSeqRef = useRef(0);
  const queueLoadSeqRef = useRef(0);
  const appliedResumeRef = useRef(false);
  const lastResumeSaveRef = useRef(0);
  const lastActiveUpdateRef = useRef(0);
  const pendingSeekPositionRef = useRef(null);
  const takeoverAutoplayRef = useRef(false);
  const activeRestoreStartedRef = useRef(false);
  const pendingRestoredPauseRef = useRef(null);
  const nowPlayingPauseTimerRef = useRef(null);
  const nowPlayingPauseControllerRef = useRef(null);
  const mediaSessionActionsRef = useRef(null);
  const lastTriggerRef = useRef("user");
  const pauseStartedAtRef = useRef(null);
  const pauseDropTimerRef = useRef(null);
  const playbackSessionIdRef = useRef(null);
  const replacingSessionIdRef = useRef(null);
  const playbackSocketRef = useRef(null);
  const leaseHandlerRef = useRef(null);
  const leaseEventIdRef = useRef(0);
  const takeoverPendingRef = useRef(false);
  const [socketStatus, setSocketStatus] = useState("connecting");
  const leaseStaleRef = useRef(false);
  const resumeSeqRef = useRef(0);
  const currentMediaRef = useRef(null);
  const playlistSuggestionRequestRef = useRef(0);
  const sleepTimerModeRef = useRef(null);
  const prefetchedNextIdRef = useRef(null);
  const [currentMedia, setCurrentMedia] = useState(null);
  currentMediaRef.current = currentMedia;
  const currentMediaId = currentMedia?.id;
  const currentMediaNeedsRefresh = currentMedia?.mime_type?.startsWith("video/") && (
    currentMedia.playback_status === "preparing"
    || currentMedia.file_path?.toLowerCase().endsWith(".mkv")
    || ["queued", "processing"].includes(currentMedia.encoding_status?.med?.status)
  );
  useEffect(() => {
    if (!currentMediaId || !currentMediaNeedsRefresh) return undefined;
    let stopped = false;
    let loading = false;
    const refresh = async () => {
      if (loading) return;
      loading = true;
      try {
        const fresh = await readMediaItem(await api(`/api/media/${currentMediaId}`));
        if (stopped) return;
        setCurrentMedia((previous) => {
          if (previous?.id !== currentMediaId) return previous;
          const oldQualities = (previous.available_qualities || []).join(",");
          const newQualities = (fresh.available_qualities || []).join(",");
          const oldMediumStatus = previous.encoding_status?.med?.status;
          const newMediumStatus = fresh.encoding_status?.med?.status;
          if (previous.file_path === fresh.file_path && previous.mime_type === fresh.mime_type
            && previous.playback_status === fresh.playback_status && oldQualities === newQualities
            && oldMediumStatus === newMediumStatus) return previous;
          return { ...previous, ...fresh };
        });
      } catch {
        // The player may be closed or access may change while encoding continues.
      } finally {
        loading = false;
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 5_000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [currentMediaId, currentMediaNeedsRefresh]);
  const [lyrics, setLyrics] = useState(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [categoryId, setCategoryId] = useState(null);
  const [paused, setPaused] = useState(true);
  const [shouldAutoPlay, setShouldAutoPlay] = useState(true);
  const [activeSessionChecked, setActiveSessionChecked] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [hasPrev, setHasPrev] = useState(false);
  const [queueIds, setQueueIds] = useState([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [queueOffset, setQueueOffset] = useState(0);
  const [queueTotal, setQueueTotal] = useState(0);
  const [queueRevision, setQueueRevision] = useState(0);
  const [queueItems, setQueueItems] = useState([]);
  const [hiddenQueueIds, setHiddenQueueIds] = useState(new Set());
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [queueMounted, setQueueMounted] = useState(false);

  useEffect(() => {
    if (queueOpen) {
      setQueueMounted(true);
    } else {
      const timer = setTimeout(() => {
        setQueueMounted(false);
      }, 260);
      return () => clearTimeout(timer);
    }
  }, [queueOpen]);

  const [loopMode, setLoopMode] = useState("none");
  const [shuffleEnabled, setShuffleEnabled] = useState(false);
  const [resumePos, setResumePos] = useState(null);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [likedIds, setLikedIds] = useState(new Set());
  const [volume, setVolume] = useState(readStoredVolume);
  const [muted, setMuted] = useState(readStoredMuted);
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState(null);
  const [sleepTimerRemaining, setSleepTimerRemaining] = useState(0);
  const [sleepTimerMode, setSleepTimerMode] = useState(null);
  const [sleepTimerCompleted, setSleepTimerCompleted] = useState(false);
  sleepTimerModeRef.current = sleepTimerMode;
  const [playlistSuggestion, setPlaylistSuggestion] = useState(null);
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const [preferredQuality, setPreferredQuality] = useState(readMediaQuality);
  const [manualQuality, setManualQuality] = useState(null);
  const [servedQuality, setServedQuality] = useState(null);
  const [streamSrc, setStreamSrc] = useState("");
  const [playbackAccessError, setPlaybackAccessError] = useState("");
  const [playbackConflict, setPlaybackConflict] = useState(null);
  const [observingExclusiveSession, setObservingExclusiveSession] = useState(false);
  const [retainedWithoutSession, setRetainedWithoutSession] = useState(false);

  // EQ — hoisted here so AudioContext persists across full/mini player switches
  useEqualizer(mediaRef);

  const fullMatch = matchPath("/media/:id", location.pathname);
  const fullMediaId = fullMatch?.params?.id ? Number(fullMatch.params.id) : null;
  const isRouteFullPlayer = Number.isFinite(fullMediaId);
  const isFullPlayer = isRouteFullPlayer || playerExpanded;
  const currentMime = typeof currentMedia?.mime_type === "string" ? currentMedia.mime_type : "";
  const isAudio = currentMime.startsWith("audio/");
  const isVideo = currentMime.startsWith("video/");
  const isImage = currentMime.startsWith("image/");
  const quality = currentMedia?.id != null && manualQuality?.mediaId === currentMedia.id
    ? manualQuality.value
    : preferredQuality;
  const actualQuality = currentMedia?.id != null && servedQuality?.mediaId === currentMedia.id && servedQuality.requested === quality
    ? servedQuality.value
    : actualMediaQuality(quality, currentMedia?.available_qualities);
  const thumbSrc = mediaThumbnailUrl(currentMedia);
  const meta = mediaMeta(currentMime);
  const hasQueueNext = queueTotal > 0 && queueIndex < queueTotal - 1;
  const hasQueuePrev = queueTotal > 0 && queueIndex > 0;
  const hasLinearNext = hasNext || hasQueueNext;
  const hasLinearPrev = hasPrev || hasQueuePrev;
  const canGoNext = hasLinearNext || (loopMode === "queue" && queueTotal > 1);
  const canGoPrev = hasLinearPrev || (loopMode === "queue" && queueTotal > 1);

  const visibleQueueItems = useCallback((items) => (
    Array.isArray(items)
      ? items.filter((item) => !hiddenQueueIds.has(Number(item.id)))
      : null
  ), [hiddenQueueIds]);

  useEffect(() => {
    const applyPreference = (value) => {
      const media = mediaRef.current;
      if (media) {
        pendingSeekPositionRef.current = media.currentTime || 0;
        setShouldAutoPlay(!media.paused);
      }
      setPreferredQuality(value);
    };
    const onSettingsChange = (event) => {
      if (event.detail?.key === SETTINGS_KEYS.HIGH_QUALITY) {
        applyPreference(event.detail.value ? "high" : "med");
      }
    };
    const onStorageChange = (event) => {
      if (event.key === MEDIA_QUALITY_STORAGE_KEY || event.key === SETTINGS_KEYS.HIGH_QUALITY) {
        applyPreference(event.key === SETTINGS_KEYS.HIGH_QUALITY
          ? event.newValue === "false" ? "med" : "high"
          : readMediaQuality());
      }
    };
    window.addEventListener("pfs:settings-updated", onSettingsChange);
    window.addEventListener("storage", onStorageChange);
    return () => {
      window.removeEventListener("pfs:settings-updated", onSettingsChange);
      window.removeEventListener("storage", onStorageChange);
    };
  }, []);

  useEffect(() => {
    document.title = getPlaybackDocumentTitle({
      media: currentMedia,
      isAudio,
      playlistSuggestion: sleepTimerCompleted ? null : playlistSuggestion,
      sleepTimerCompleted,
      sleepTimerMode,
      sleepTimerRemaining,
    });

    return () => {
      document.title = DEFAULT_DOCUMENT_TITLE;
    };
  }, [currentMedia, isAudio, playlistSuggestion, sleepTimerCompleted, sleepTimerMode, sleepTimerRemaining]);

  useEffect(() => {
    if (!shouldPreventPageUnload({ currentMedia, paused, isImage })) return undefined;

    window.addEventListener("beforeunload", handlePlaybackBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handlePlaybackBeforeUnload);
    };
  }, [currentMedia, isImage, paused]);

  useEffect(() => {
    window.localStorage.setItem(PLAYER_VOLUME_KEY, String(volume));
  }, [volume]);

  useEffect(() => {
    window.localStorage.setItem(PLAYER_MUTED_KEY, String(muted));
  }, [muted]);

  useEffect(() => {
    const controller = new AbortController();
    setStreamSrc("");
    if (observingExclusiveSession || retainedWithoutSession) return () => controller.abort();
    setPlaybackConflict(null);
    setPlaybackAccessError("");
    if (!currentMedia) return () => controller.abort();
    if (quality === "ori"
      && Array.isArray(currentMedia.available_qualities)
      && !currentMedia.available_qualities.includes("ori")) {
      setManualQuality(null);
      return () => controller.abort();
    }

    const replacingSessionId = playbackSessionIdRef.current;
    const request = { replacingSessionId };
    replacingSessionIdRef.current = request;
    const storedSessionId = readStoredPlaybackSession(accountId, currentMedia.id, quality);
    (async () => {
      let session = storedSessionId
        ? await resumePlaybackSession(currentMedia.id, storedSessionId, quality, { signal: controller.signal })
        : null;
      const reused = Boolean(session);
      if (!session) {
        if (storedSessionId) clearStoredPlaybackSession(storedSessionId);
        if (controller.signal.aborted) return;
        session = await createPlaybackSession(currentMedia.id, quality, { signal: controller.signal });
        if (controller.signal.aborted) {
          releasePlaybackLease(session.sessionId);
          return;
        }
        storePlaybackSession(accountId, currentMedia.id, quality, session.sessionId);
      }
      if (controller.signal.aborted) return;
      try {
        await preparePlaybackStream(session, {
          signal: controller.signal,
          onReady: (value) => {
            if (!controller.signal.aborted && value) {
              setServedQuality({ mediaId: currentMedia.id, requested: quality, value });
            }
          },
        });
        if (controller.signal.aborted) {
          if (!reused) {
            clearStoredPlaybackSession(session.sessionId);
            releasePlaybackLease(session.sessionId);
          }
          return;
        }
        if (replacingSessionIdRef.current === request) replacingSessionIdRef.current = null;
        takeoverPendingRef.current = false;
        playbackSessionIdRef.current = session.sessionId;
        playbackSocketRef.current?.bind(session.sessionId);
        setPlaybackConflict(null);
        setStreamSrc(session.streamUrl);
        const restoredPause = pendingRestoredPauseRef.current;
        if (restoredPause?.mediaId === Number(currentMedia.id)) {
          pendingRestoredPauseRef.current = null;
          api("/api/playback/active", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Playback-Session": session.sessionId },
            body: JSON.stringify(restoredPause),
          }).catch(() => {});
        }
      } catch (error) {
        if (!reused) {
          clearStoredPlaybackSession(session.sessionId);
          releasePlaybackLease(session.sessionId);
        }
        throw error;
      }
    })().catch((error) => {
      if (replacingSessionIdRef.current === request) replacingSessionIdRef.current = null;
      if (error.name !== "AbortError") {
        pendingRestoredPauseRef.current = null;
        takeoverAutoplayRef.current = false;
        takeoverPendingRef.current = false;
        setShouldAutoPlay(false);
        setPaused(true);
        const conflict = conflictFromError(error);
        setPlaybackConflict(conflict);
        setObservingExclusiveSession(Boolean(conflict));
        if (conflict) setPlayerExpanded(false);
        setPlaybackAccessError(error.message);
      }
    });

    return () => {
      controller.abort();
      if (replacingSessionIdRef.current === request) replacingSessionIdRef.current = null;
    };
  }, [accountId, currentMedia?.id, observingExclusiveSession, quality, retainedWithoutSession]);

  useEffect(() => {
    const mediaId = Number(currentMedia?.id);
    if (!mediaId || !isAudio) {
      setLyrics(null);
      setLyricsLoading(false);
      return undefined;
    }

    if (isLyricsLoaded(mediaId)) {
      setLyrics(getCachedLyrics(mediaId));
      setLyricsLoading(false);
      return undefined;
    }

    setLyrics(null);
    setLyricsLoading(true);
    let active = true;
    const controller = new AbortController();

    fetchLyrics(mediaId, { signal: controller.signal })
      .then((data) => {
        if (active) {
          setLyrics(data);
          setLyricsLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setLyrics(null);
          setLyricsLoading(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [currentMedia?.id, isAudio]);

  const handleLeaseLost = useCallback((error) => {
    mediaRef.current?.pause?.();
    clearStoredPlaybackSession(playbackSessionIdRef.current);
    playbackSessionIdRef.current = null;
    setStreamSrc("");
    setPaused(true);
    setShouldAutoPlay(false);
    const conflict = conflictFromError(error);
    setPlaybackConflict(conflict);
    setObservingExclusiveSession(Boolean(conflict));
    if (conflict) setPlayerExpanded(false);
    setPlaybackAccessError(error.message);
  }, []);

  useEffect(() => {
    if (socketStatus === "ready" || !playbackSessionIdRef.current || !currentMedia || isImage) return;
    let stopped = false;
    const heartbeat = () => {
      const sessionId = playbackSessionIdRef.current;
      if (!sessionId) return;
      heartbeatPlaybackLease(sessionId).then(() => {
        leaseStaleRef.current = false;
      }).catch((error) => {
        if (stopped) return;
        handleLeaseLost(error);
      });
    };
    // 5s heartbeat vs the 30s server lease (EXCLUSIVE_PLAYBACK_LEASE_SECONDS):
    // takeover detected within ~5s, tolerant to ~5 missed beats.
    const interval = window.setInterval(heartbeat, 5_000);
    return () => {
      stopped = true;
      window.clearInterval(interval);
    };
  }, [currentMedia?.id, handleLeaseLost, isImage, socketStatus, streamSrc]);

  const playWithFreshLease = useCallback(() => {
    if (!mediaRef.current || !currentMedia || isImage) return;
    // The lease was left to lapse while paused: re-acquire before playing so
    // the stream cookie is valid again. The element src is unchanged, so the
    // position is preserved. A 409 here means another device took over.
    if (!leaseStaleRef.current) {
      mediaRef.current.play().catch(() => {});
      return;
    }
    const seq = (resumeSeqRef.current += 1);
    leaseStaleRef.current = false;
    createPlaybackSession(currentMedia.id, quality)
      .then((session) => {
        if (resumeSeqRef.current !== seq) return;
        playbackSessionIdRef.current = session.sessionId;
        storePlaybackSession(accountId, currentMedia.id, quality, session.sessionId);
        playbackSocketRef.current?.bind(session.sessionId);
        setPlaybackConflict(null);
        setPlaybackAccessError("");
        mediaRef.current?.play()?.catch(() => {});
      })
      .catch((error) => {
        if (resumeSeqRef.current !== seq) return;
        handleLeaseLost(error);
      });
  }, [accountId, currentMedia, handleLeaseLost, isImage, quality]);

  // A document unload also unmounts the provider. Keep the lease for a short
  // refresh window; the next document validates and reuses the same session.

  const changeQuality = useCallback((nextQuality) => {
    if (observingExclusiveSession) return;
    const nextPosition = mediaRef.current?.currentTime || position || 0;
    pendingSeekPositionRef.current = nextPosition;
    setShouldAutoPlay(!paused);
    setManualQuality({ mediaId: currentMedia?.id, value: nextQuality });
  }, [currentMedia?.id, observingExclusiveSession, paused, position]);

  useEffect(() => {
    if (!mediaRef.current || isImage) return;
    mediaRef.current.volume = volume;
    mediaRef.current.muted = muted || volume <= 0;
  }, [currentMedia?.id, isFullPlayer, isImage, muted, volume]);

  const refreshQueueState = useCallback((queue, mediaId) => {
    if (!Array.isArray(queue)) {
      setQueueIds([]);
      setQueueIndex(0);
      setQueueOffset(0);
      setQueueTotal(0);
      setHasPrev(false);
      setHasNext(false);
      return;
    }

    const normalizedQueue = queue.map(Number);
    const idx = normalizedQueue.indexOf(Number(mediaId));
    setQueueIds((current) => (
      current.length === normalizedQueue.length && current.every((id, index) => id === normalizedQueue[index])
        ? current
        : normalizedQueue
    ));
    setQueueIndex(idx > -1 ? idx : 0);
    setQueueOffset(0);
    setQueueTotal(normalizedQueue.length);
    setHasPrev(idx > 0);
    setHasNext(idx > -1 && idx < normalizedQueue.length - 1);
  }, []);

  const applyQueueWindow = useCallback((data) => {
    const items = visibleQueueItems(data?.items) || [];
    setQueueItems(items);
    setQueueIds(items.map((item) => Number(item.id)));
    setQueueOffset(Number(data?.offset) || 0);
    setQueueTotal(Number(data?.total) || 0);
    setQueueIndex(Number(data?.currentIndex) || 0);
    setQueueRevision(Number(data?.revision) || 0);
    setHasPrev(Boolean(data?.total) && Number(data.currentIndex) > 0);
    setHasNext(Boolean(data?.total) && Number(data.currentIndex) < Number(data.total) - 1);
    return data;
  }, [visibleQueueItems]);

  const applyCompactQueueResponse = useCallback((data) => {
    setQueueTotal(Number(data?.total) || 0);
    setQueueIndex(Number(data?.currentIndex) || 0);
    setQueueRevision(Number(data?.revision) || 0);
    setHasPrev(Boolean(data?.total) && Number(data.currentIndex) > 0);
    setHasNext(Boolean(data?.total) && Number(data.currentIndex) < Number(data.total) - 1);
    return data;
  }, []);

  const refreshQueue = useCallback(() => {
    return api("/api/queue/window?limit=15")
      .then((response) => response.json())
      .then((data) => applyQueueWindow(data));
  }, [applyQueueWindow]);

  const fetchingMoreQueueRef = useRef(false);

  const fetchMoreQueue = useCallback((count = 10) => {
    if (fetchingMoreQueueRef.current) return Promise.resolve();
    const nextOffset = queueOffset + queueItems.length;
    if (nextOffset >= queueTotal) return Promise.resolve();

    fetchingMoreQueueRef.current = true;
    return api(`/api/queue/window?offset=${nextOffset}&limit=${count}`)
      .then((res) => res.json())
      .then((data) => {
        if (!data?.items?.length) return;
        const newItems = visibleQueueItems(data.items);
        setQueueItems((prev) => {
          const existing = new Set(prev.map((item) => Number(item.id)));
          const uniqueNew = newItems.filter((item) => !existing.has(Number(item.id)));
          return [...prev, ...uniqueNew];
        });
        setQueueIds((prev) => {
          const existing = new Set(prev);
          const uniqueNew = newItems.map((item) => Number(item.id)).filter((id) => !existing.has(id));
          return [...prev, ...uniqueNew];
        });
        if (data.revision) setQueueRevision(Number(data.revision));
      })
      .catch(() => {})
      .finally(() => {
        fetchingMoreQueueRef.current = false;
      });
  }, [queueItems.length, queueOffset, queueTotal, visibleQueueItems]);

  useEffect(() => {
    const applyExternalQueueChange = () => {
      refreshQueue().catch(() => {});
    };
    window.addEventListener("queue-changed", applyExternalQueueChange);
    return () => window.removeEventListener("queue-changed", applyExternalQueueChange);
  }, [refreshQueue]);

  useEffect(() => {
    refreshQueue().catch(() => refreshQueueState(null));
  }, [refreshQueue, refreshQueueState]);

  const refreshLikedIds = useCallback(() => {
    api("/api/likes")
      .then((response) => response.json())
      .then((items) => {
        if (Array.isArray(items)) {
          setLikedIds(new Set(items.map((item) => Number(item.id))));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshLikedIds();
    const handleFavoritesChanged = (event) => {
      const addedIds = event?.detail?.addedIds;
      const removedIds = event?.detail?.removedIds;
      if (Array.isArray(addedIds) && addedIds.length > 0) {
        setLikedIds((prev) => {
          const next = new Set(prev);
          for (const id of addedIds) next.add(Number(id));
          return next;
        });
      } else if (Array.isArray(removedIds) && removedIds.length > 0) {
        setLikedIds((prev) => {
          const next = new Set(prev);
          for (const id of removedIds) next.delete(Number(id));
          return next;
        });
      } else {
        refreshLikedIds();
      }
    };
    window.addEventListener("favorites-changed", handleFavoritesChanged);
    return () => window.removeEventListener("favorites-changed", handleFavoritesChanged);
  }, [refreshLikedIds]);

  const initializeQueue = useCallback((mediaId, nextCategoryId = null, queueContext = null) => {
    const queueEndpoint = getAutoQueueEndpoint(mediaId, nextCategoryId, queueContext);

    api(queueEndpoint, { method: "POST" })
      .then((r) => r.json())
      .then((data) => {
        applyCompactQueueResponse(data);
        return refreshQueue();
      })
      .catch(() => refreshQueueState(null));
  }, [applyCompactQueueResponse, refreshQueue, refreshQueueState]);

  const resetForMedia = useCallback((mediaItem, options = {}) => {
    const { autoplay = true, observing = false, startPosition = 0 } = options;
    const nextPosition = Math.floor(startPosition || 0);

    takeoverAutoplayRef.current = false;
    prefetchedNextIdRef.current = null;
    setRetainedWithoutSession(false);
    setObservingExclusiveSession(observing);
    if (!observing) setPlaybackConflict(null);
    setCurrentMedia(mediaItem);
    playlistSuggestionRequestRef.current += 1;
    setPlaylistSuggestion(null);
    setPosition(nextPosition);
    setDuration(mediaItem.duration || 0);
    setPaused(!autoplay);
    setShouldAutoPlay(autoplay);
    setResumePos(null);
    setThumbFailed(false);
    appliedResumeRef.current = false;
    pendingSeekPositionRef.current = nextPosition > 0 ? nextPosition : null;
    lastResumeSaveRef.current = nextPosition;
    lastActiveUpdateRef.current = nextPosition;

    if (mediaRef.current && currentMediaRef.current?.id === mediaItem?.id) {
      if (Math.abs((mediaRef.current.currentTime || 0) - nextPosition) > 0.5) {
        mediaRef.current.currentTime = nextPosition;
      }
      if (autoplay) {
        playWithFreshLease();
      }
    }
  }, [playWithFreshLease]);

  leaseHandlerRef.current = async (message) => {
    const eventId = ++leaseEventIdRef.current;
    if (takeoverPendingRef.current) return;
    if (message.state === "available") {
      if (playbackSessionIdRef.current) leaseStaleRef.current = true;
      // An observer must not reacquire the lease just because its owner left.
      if (observingExclusiveSession) {
        setRetainedWithoutSession(true);
        setObservingExclusiveSession(false);
        setPaused(true);
        setShouldAutoPlay(false);
      }
      setPlaybackConflict(null);
      return;
    }
    if (message.state === "owned") {
      if (observingExclusiveSession && !playbackSessionIdRef.current) {
        setRetainedWithoutSession(true);
        setObservingExclusiveSession(false);
        setPaused(true);
        setShouldAutoPlay(false);
        setPlaybackConflict(null);
      }
      return;
    }
    if (message.state !== "busy" || !message.activeSession) return;
    if (playbackSessionIdRef.current) {
      playbackSocketRef.current?.bind(null);
      handleLeaseLost({ code: "PLAYBACK_LEASE_LOST", message: "Playback is active on another device", activeSession: message.activeSession });
    }
    const holder = message.activeSession;
    setPlaybackConflict({ holder, message: `Playback is active on ${holder.deviceLabel}` });
    setObservingExclusiveSession(true);
    setRetainedWithoutSession(false);
    const snapshot = holder.playback;
    const mediaId = Number(snapshot?.mediaId || holder.mediaId);
    if (mediaId > 0 && Number(currentMediaRef.current?.id) !== mediaId) {
      try {
        const response = await api(`/api/media/${mediaId}`);
        const mediaItem = await readMediaItem(response);
        if (eventId === leaseEventIdRef.current) {
          resetForMedia(mediaItem, { autoplay: false, observing: true, startPosition: snapshot?.position || 0 });
        }
      } catch {}
    } else if (snapshot) {
      setPosition(snapshot.position);
      setDuration(snapshot.duration || currentMediaRef.current?.duration || 0);
      setPaused(snapshot.action !== "play");
      setLoopMode(snapshot.loopMode);
      setShuffleEnabled(snapshot.shuffleEnabled);
    }
  };

  useEffect(() => {
    const service = createPlaybackSocket({
      getTicket: requestPlaybackSocketTicket,
      url: playbackSocketUrl,
      onStatus: setSocketStatus,
      onLease: (message) => leaseHandlerRef.current?.(message),
      onError: (message) => {
        if (shouldHandleLeaseLoss(message, playbackSessionIdRef.current, replacingSessionIdRef.current?.replacingSessionId)) {
          handleLeaseLost({ code: message.code, message: message.message });
        }
      },
    });
    playbackSocketRef.current = service;
    service.start();
    return () => {
      playbackSocketRef.current = null;
      service.stop();
    };
  }, [handleLeaseLost]);

  const loadResumePosition = useCallback((mediaId) => {
    const request = playbackSocketRef.current?.getResume(mediaId)
      || Promise.reject(new Error("Playback socket unavailable"));
    request
      .catch(() => api(`/api/playback/resume/${mediaId}`).then((response) => response.json()))
      .then((data) => {
        if (data.position != null) setResumePos(Math.floor(data.position));
      })
      .catch(() => {});
  }, []);

  const playMedia = useCallback((mediaItem, nextCategoryId = null, options = {}) => {
    if (!mediaItem) return;
    const context = options?.context || (nextCategoryId === "liked" ? "liked" : null);
    const resolvedCategoryId = nextCategoryId === "liked" ? null : nextCategoryId;
    setCategoryId(resolvedCategoryId);
    resetForMedia(mediaItem, { autoplay: true });
    initializeQueue(mediaItem.id, resolvedCategoryId, context);
    loadResumePosition(mediaItem.id);

    const isAudioMedia = mediaItem.mime_type?.startsWith("audio/");
    if (!isAudioMedia) {
      setPlayerExpanded(true);
    }
  }, [initializeQueue, loadResumePosition, resetForMedia]);

  const playMediaById = useCallback((mediaId, nextCategoryId = null, options = {}) => {
    if (!Number.isFinite(Number(mediaId))) return;

    const { autoplay = true, loadResume = true, preserveQueue = false, startPosition = 0, context = null } = options;
    const numericId = Number(mediaId);
    const resolvedContext = context || (nextCategoryId === "liked" ? "liked" : null);
    const resolvedCategoryId = nextCategoryId === "liked" ? null : nextCategoryId;
    setCategoryId(resolvedCategoryId);
    if (!preserveQueue) initializeQueue(numericId, resolvedCategoryId, resolvedContext);

    if (currentMedia?.id === numericId) {
      setShouldAutoPlay(autoplay);
      setPaused(!autoplay);
      const nextPosition = Math.floor(startPosition || 0);
      setPosition(nextPosition);
      if (mediaRef.current) {
        if (Math.abs((mediaRef.current.currentTime || 0) - nextPosition) > 0.5) {
          mediaRef.current.currentTime = nextPosition;
        }
        if (autoplay) {
          playWithFreshLease();
        }
      }
      const isAudioMedia = currentMedia?.mime_type?.startsWith("audio/");
      if (!isAudioMedia) {
        setPlayerExpanded(true);
      }
      return;
    }

    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;
    api(`/api/media/${numericId}`)
      .then(readMediaItem)
      .then((mediaItem) => {
        if (loadSeqRef.current !== seq) return;
        resetForMedia(mediaItem, { autoplay, startPosition });
        if (loadResume) loadResumePosition(mediaItem.id);
        const isAudioMedia = mediaItem?.mime_type?.startsWith("audio/");
        if (!isAudioMedia) {
          setPlayerExpanded(true);
        }
      })
      .catch(() => {});
  }, [currentMedia?.id, currentMedia?.mime_type, initializeQueue, loadResumePosition, playWithFreshLease, resetForMedia]);

  // Fresh load while another device holds the exclusive lease: enter
  // observer mode immediately so the mini player follows the holder's media
  // instead of staying empty until the user taps play and hits 409.
  useEffect(() => {
    if (socketStatus === "ready") return undefined;
    let stopped = false;
    getPlaybackLease()
      .then((status) => {
        if (stopped || takeoverPendingRef.current) return;
        if (status.state === "busy" && status.activeSession) {
          setPlaybackConflict({
            holder: status.activeSession,
            message: `Playback is active on ${status.activeSession.deviceLabel}`,
          });
          setObservingExclusiveSession(true);
        }
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [socketStatus]);

  useEffect(() => {
    if (!observingExclusiveSession || socketStatus === "ready") return undefined;
    let stopped = false;
    let timer;
    const sync = async () => {
      try {
        const status = await getPlaybackLease();
        if (stopped) return;
        if (takeoverPendingRef.current) {
          timer = window.setTimeout(sync, 5_000);
          return;
        }
        if (status.state !== "busy" || !status.activeSession) {
          setRetainedWithoutSession(true);
          setObservingExclusiveSession(false);
          setPaused(true);
          setShouldAutoPlay(false);
          setPlaybackConflict(null);
          setPlaybackAccessError("");
          return;
        }
        const holder = status.activeSession;
        setPlaybackConflict({ holder, message: `Playback is active on ${holder.deviceLabel}` });
        setRetainedWithoutSession(false);
        const snapshot = holder.playback;
        const mediaId = Number(snapshot?.mediaId || holder.mediaId);
        if (mediaId > 0 && Number(currentMediaRef.current?.id) !== mediaId) {
          const response = await api(`/api/media/${mediaId}`);
          const mediaItem = await readMediaItem(response);
          if (!stopped) resetForMedia(mediaItem, {
            autoplay: false,
            observing: true,
            startPosition: snapshot?.position || 0,
          });
        } else if (snapshot) {
          setPosition(snapshot.position);
          setDuration(snapshot.duration || currentMediaRef.current?.duration || 0);
          setPaused(snapshot.action !== "play");
          setLoopMode(snapshot.loopMode);
          setShuffleEnabled(snapshot.shuffleEnabled);
        }
      } catch {}
      if (!stopped) timer = window.setTimeout(sync, 5_000);
    };
    sync();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [observingExclusiveSession, resetForMedia, socketStatus]);

  const takeOverExclusiveSession = useCallback(async () => {
    if (tier < 100 || !observingExclusiveSession || takeoverPendingRef.current) return;
    const takeoverPosition = Math.max(0, Number(position) || 0);
    takeoverPendingRef.current = true;
    try {
      await forceReleasePlaybackLease();
      pendingSeekPositionRef.current = takeoverPosition;
      takeoverAutoplayRef.current = true;
      setPlaybackConflict(null);
      setPlaybackAccessError("");
      setObservingExclusiveSession(false);
      setShouldAutoPlay(false);
      setPaused(true);
    } catch (error) {
      setPlaybackAccessError(error.message);
      takeoverPendingRef.current = false;
    }
  }, [observingExclusiveSession, position, tier]);

  useEffect(() => {
    const playFolderMedia = (event) => {
      const mediaId = Number(event.detail?.mediaId);
      const nextCategoryId = Number(event.detail?.categoryId);
      if (!Number.isFinite(mediaId) || mediaId < 1) return;
      playMediaById(
        mediaId,
        Number.isFinite(nextCategoryId) && nextCategoryId > 0 ? nextCategoryId : null,
        { autoplay: true, preserveQueue: true }
      );
    };
    window.addEventListener("play-folder-media", playFolderMedia);
    return () => window.removeEventListener("play-folder-media", playFolderMedia);
  }, [playMediaById]);

  const sendPlaybackEvent = useCallback((mediaItem, action, nextPosition = 0, nextDuration = 0) => {
    if (!mediaItem || observingExclusiveSession) return;

    api("/api/playback/event", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(playbackSessionIdRef.current ? { "X-Playback-Session": playbackSessionIdRef.current } : {}),
      },
      body: JSON.stringify({
        mediaId: Number(mediaItem.id),
        mediaType: mediaItem.mime_type,
        title: mediaItem.title,
        action,
        position: Math.floor(nextPosition || 0),
        duration: Math.floor(nextDuration || mediaItem.duration || 0),
        loopMode,
        shuffleEnabled,
      }),
    }).catch(() => {});
  }, [loopMode, observingExclusiveSession, shuffleEnabled]);

  const sendNowPlayingImmediately = useCallback((mediaItem, action, nextPosition = 0, nextDuration = 0, signal, extra = {}) => {
    if (!mediaItem || observingExclusiveSession) return;
    if (socketStatus === "ready" && playbackSessionIdRef.current) {
      playbackSocketRef.current?.publish({
        mediaId: Number(mediaItem.id), action,
        position: Math.max(0, Math.floor(nextPosition || 0)),
        duration: Math.max(0, Math.floor(nextDuration || mediaItem.duration || 0)),
        loopMode, shuffleEnabled,
      });
      return Promise.resolve();
    }

    const trigger = extra.trigger || lastTriggerRef.current || "user";
    const pausedAt = action === "pause" ? (extra.pausedAt || pauseStartedAtRef.current || new Date().toISOString()) : null;

    return api("/api/playback/active", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(playbackSessionIdRef.current ? { "X-Playback-Session": playbackSessionIdRef.current } : {}),
      },
      signal,
      body: JSON.stringify({
        mediaId: Number(mediaItem.id),
        mediaType: mediaItem.mime_type,
        title: mediaItem.title,
        action,
        position: Math.floor(nextPosition || 0),
        duration: Math.floor(nextDuration || mediaItem.duration || 0),
        loopMode,
        shuffleEnabled,
        trigger,
        pausedAt,
      }),
    }).catch(() => {});
  }, [loopMode, observingExclusiveSession, shuffleEnabled, socketStatus]);

  const cancelPendingNowPlayingPause = useCallback(() => {
    if (nowPlayingPauseTimerRef.current !== null) {
      clearTimeout(nowPlayingPauseTimerRef.current);
      nowPlayingPauseTimerRef.current = null;
    }
    nowPlayingPauseControllerRef.current?.abort();
    nowPlayingPauseControllerRef.current = null;
  }, []);

  const sendNowPlaying = useCallback((mediaItem, action, nextPosition = 0, nextDuration = 0, extra = {}) => {
    if (!mediaItem) return;

    cancelPendingNowPlayingPause();
    if (action !== "pause" || socketStatus === "ready") {
      sendNowPlayingImmediately(mediaItem, action, nextPosition, nextDuration, undefined, extra);
      return;
    }

    nowPlayingPauseTimerRef.current = setTimeout(() => {
      nowPlayingPauseTimerRef.current = null;
      const controller = new AbortController();
      nowPlayingPauseControllerRef.current = controller;
      sendNowPlayingImmediately(mediaItem, action, nextPosition, nextDuration, controller.signal, extra)
        ?.finally(() => {
          if (nowPlayingPauseControllerRef.current === controller) {
            nowPlayingPauseControllerRef.current = null;
          }
        });
    }, NOW_PLAYING_PAUSE_DEBOUNCE_MS);
  }, [cancelPendingNowPlayingPause, sendNowPlayingImmediately, socketStatus]);

  useEffect(() => cancelPendingNowPlayingPause, [cancelPendingNowPlayingPause]);

  useEffect(() => {
    if (!currentMedia) return;
    sendNowPlaying(
      currentMedia,
      paused ? "pause" : "play",
      position,
      duration || currentMedia.duration || 0
    );
  }, [loopMode, shuffleEnabled]);

  const loadQueueItems = useCallback(() => {
    const seq = queueLoadSeqRef.current + 1;
    queueLoadSeqRef.current = seq;
    setQueueLoading(true);
    api("/api/queue/window?limit=15")
      .then((response) => response.json())
      .then((data) => {
        if (queueLoadSeqRef.current !== seq) return;
        applyQueueWindow(data);
      })
      .finally(() => {
        if (queueLoadSeqRef.current === seq) setQueueLoading(false);
      });
  }, [applyQueueWindow]);

  useEffect(() => {
    if (!queueOpen) return;
    loadQueueItems();
  }, [loadQueueItems, queueOpen]);

  // When upcoming items in loaded queue drops to <= 5, fetch 10 more items
  useEffect(() => {
    if (!currentMedia || !queueItems.length) return;
    const pinnedIdx = queueItems.findIndex((it) => Number(it.id) === Number(currentMedia.id));
    const upcomingCount = pinnedIdx >= 0 ? queueItems.length - 1 - pinnedIdx : queueItems.length;
    if (upcomingCount <= 5 && queueOffset + queueItems.length < queueTotal) {
      fetchMoreQueue(10).catch(() => {});
    }
  }, [currentMedia, fetchMoreQueue, queueItems, queueOffset, queueTotal]);

  const stopPlayback = useCallback(() => {
    takeoverAutoplayRef.current = false;
    pendingRestoredPauseRef.current = null;
    const playbackSessionId = playbackSessionIdRef.current;
    playbackSessionIdRef.current = null;
    clearStoredPlaybackSession(playbackSessionId);
    releasePlaybackLease(playbackSessionId);
    pauseStartedAtRef.current = null;
    if (pauseDropTimerRef.current) {
      clearTimeout(pauseDropTimerRef.current);
      pauseDropTimerRef.current = null;
    }
    if (mediaRef.current) {
      mediaRef.current.pause();
      mediaRef.current.removeAttribute("src");
      mediaRef.current.load?.();
    }
    loadSeqRef.current += 1;
    playlistSuggestionRequestRef.current += 1;
    setCurrentMedia(null);
    setPlaylistSuggestion(null);
    setPaused(true);
    setShouldAutoPlay(false);
    setPosition(0);
    setDuration(0);
    setHasNext(false);
    setHasPrev(false);
    setResumePos(null);
    setQueueOpen(false);
    setPlayerExpanded(false);
    setStreamSrc("");
    setPlaybackConflict(null);
    setObservingExclusiveSession(false);
    setRetainedWithoutSession(false);
    setPlaybackAccessError("");
    if (isRouteFullPlayer) navigate("/");
  }, [isRouteFullPlayer, navigate]);

  useEffect(() => {
    if (!paused || !currentMedia) {
      if (pauseDropTimerRef.current) {
        clearTimeout(pauseDropTimerRef.current);
        pauseDropTimerRef.current = null;
      }
      return;
    }

    if (!pauseDropTimerRef.current) {
      pauseDropTimerRef.current = setTimeout(() => {
        pauseDropTimerRef.current = null;
        api("/api/playback/active", { method: "DELETE" }).catch(() => {});
      }, PAUSE_CACHE_TTL_MS);
    }

    return () => {
      if (pauseDropTimerRef.current) {
        clearTimeout(pauseDropTimerRef.current);
        pauseDropTimerRef.current = null;
      }
    };
  }, [currentMedia, paused]);

  const pausePlaybackForSleepTimer = useCallback(() => {
    setShouldAutoPlay(false);
    if (!currentMedia || isImage) {
      setPaused(true);
      return;
    }

    if (mediaRef.current && !mediaRef.current.paused) {
      mediaRef.current.pause();
      return;
    }

    setPaused(true);
  }, [currentMedia, isImage]);

  const completeSleepTimer = useCallback(() => {
    sleepTimerModeRef.current = null;
    setSleepTimerMode(null);
    setSleepTimerEndsAt(null);
    setSleepTimerRemaining(0);
    setQueueOpen(false);
    playlistSuggestionRequestRef.current += 1;
    setPlaylistSuggestion(null);
    pausePlaybackForSleepTimer();
    setSleepTimerCompleted(true);
  }, [pausePlaybackForSleepTimer]);

  const setSleepTimer = useCallback((value) => {
    const boundaryMode = value === "media" || value === "playlist" ? value : null;
    const nextMinutes = boundaryMode
      ? 0
      : Math.min(Math.max(Math.floor(Number(value) || 0), 0), SLEEP_TIMER_MAX_MINUTES);
    setSleepTimerCompleted(false);
    if (!boundaryMode && nextMinutes <= 0) {
      sleepTimerModeRef.current = null;
      setSleepTimerMode(null);
      setSleepTimerEndsAt(null);
      setSleepTimerRemaining(0);
      return;
    }

    playlistSuggestionRequestRef.current += 1;
    setPlaylistSuggestion(null);
    if (boundaryMode) {
      sleepTimerModeRef.current = boundaryMode;
      setSleepTimerMode(boundaryMode);
      setSleepTimerEndsAt(null);
      setSleepTimerRemaining(0);
      return;
    }

    const nextRemaining = nextMinutes * 60;
    sleepTimerModeRef.current = "duration";
    setSleepTimerMode("duration");
    setSleepTimerEndsAt(Date.now() + nextRemaining * 1000);
    setSleepTimerRemaining(nextRemaining);
  }, []);

  const dismissSleepTimerNotification = useCallback(() => {
    setSleepTimerCompleted(false);
  }, []);

  const resumeAfterSleepTimer = useCallback(() => {
    setSleepTimerCompleted(false);
    setShouldAutoPlay(true);
    playWithFreshLease();
  }, [playWithFreshLease]);

  useEffect(() => {
    if (!sleepTimerEndsAt) return undefined;

    const msUntilEnd = Math.max(0, sleepTimerEndsAt - Date.now());
    const completionTimer = window.setTimeout(() => {
      if (sleepTimerModeRef.current === "duration") {
        completeSleepTimer();
      }
    }, msUntilEnd);

    const updateSleepTimer = () => {
      if (sleepTimerModeRef.current !== "duration") return;
      const nextRemaining = Math.max(0, Math.ceil((sleepTimerEndsAt - Date.now()) / 1000));
      setSleepTimerRemaining((prev) => {
        const prevMins = Math.ceil(prev / 60);
        const nextMins = Math.ceil(nextRemaining / 60);
        if (prevMins === nextMins && prev > 0 && nextRemaining > 0) {
          return prev;
        }
        return nextRemaining;
      });
      if (nextRemaining <= 0) {
        completeSleepTimer();
      }
    };

    updateSleepTimer();
    const timerId = window.setInterval(updateSleepTimer, 1000);
    return () => {
      window.clearTimeout(completionTimer);
      window.clearInterval(timerId);
    };
  }, [completeSleepTimer, sleepTimerEndsAt]);

  useEffect(() => {
    if (!currentMedia && sleepTimerMode) {
      sleepTimerModeRef.current = null;
      setSleepTimerMode(null);
      setSleepTimerEndsAt(null);
      setSleepTimerRemaining(0);
    }
  }, [currentMedia, sleepTimerMode]);

  useEffect(() => {
    if (!currentMedia) setSleepTimerCompleted(false);
  }, [currentMedia]);

  const addToQueue = useCallback((mediaItemOrId, sourceElement) => {
    const mediaId = Number(mediaItemOrId?.id ?? mediaItemOrId);
    if (!Number.isFinite(mediaId)) return Promise.reject(new Error("Invalid media"));
    const origin = captureCollectionOrigin(sourceElement);
    return api("/api/queue/items?compact=1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaId }),
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not add to queue");
        setHiddenQueueIds((current) => {
          const next = new Set(current);
          next.delete(mediaId);
          return next;
        });
        applyCompactQueueResponse(data);
        animateCollectionAdd("queue", origin, mediaItemOrId);
        if (queueOpen) await refreshQueue();
        return data;
      });
  }, [applyCompactQueueResponse, queueOpen, refreshQueue]);

  const addCategoryToQueue = useCallback((categoryOrId, sourceElement) => {
    const categoryId = Number(categoryOrId?.id ?? categoryOrId);
    if (!Number.isInteger(categoryId) || categoryId < 1) {
      return Promise.reject(new Error("Invalid category"));
    }
    const origin = captureCollectionOrigin(sourceElement);
    return api(`/api/queue/items/category/${categoryId}?compact=1`, { method: "POST" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not add folder to queue");
        setHiddenQueueIds((current) => {
          const next = new Set(current);
          return next;
        });
        applyCompactQueueResponse(data);
        if (Number(data?.addedCount) > 0) animateCollectionAdd("queue", origin, categoryOrId, { category: true });
        if (queueOpen) await refreshQueue();
        return data;
      });
  }, [applyCompactQueueResponse, queueOpen, refreshQueue]);

  const playNext = useCallback((mediaItemOrId, sourceElement) => {
    const mediaId = Number(mediaItemOrId?.id ?? mediaItemOrId);
    if (!Number.isFinite(mediaId)) return Promise.reject(new Error("Invalid media"));
    const origin = captureCollectionOrigin(sourceElement);
    return api("/api/queue/items/next?compact=1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaId }),
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not play media next");
        setHiddenQueueIds((current) => {
          const next = new Set(current);
          next.delete(mediaId);
          return next;
        });
        applyCompactQueueResponse(data);
        animateCollectionAdd("queue", origin, mediaItemOrId);
        if (queueOpen) await refreshQueue();
        return data;
      });
  }, [applyCompactQueueResponse, queueOpen, refreshQueue]);

  const reorderQueue = useCallback((mediaIds) => {
    if (hiddenQueueIds.size > 0) {
      return Promise.reject(new Error("Close and reopen the queue before reordering hidden items"));
    }
    const reorderedVisibleIds = mediaIds.map(Number);
    const expectedVisibleIds = queueIds.filter((id) => !hiddenQueueIds.has(Number(id)));
    const hasSameVisibleItems = reorderedVisibleIds.length === expectedVisibleIds.length
      && reorderedVisibleIds.every((id) => expectedVisibleIds.includes(id));
    if (!hasSameVisibleItems) {
      return Promise.reject(new Error("Queue changed; close and reopen it before reordering"));
    }

    return api("/api/queue/window/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offset: queueOffset, mediaIds: reorderedVisibleIds, revision: queueRevision }),
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not reorder queue");
        applyCompactQueueResponse(data);
        await refreshQueue();
        return data;
      })
      .catch(async (error) => {
        await refreshQueue().catch(() => {});
        throw error;
      });
  }, [applyCompactQueueResponse, hiddenQueueIds, queueIds, queueOffset, queueRevision, refreshQueue]);

  const removeFromQueue = useCallback((mediaId) => {
    const numericId = Number(mediaId);
    if (numericId === Number(currentMedia?.id)) {
      queueLoadSeqRef.current += 1;
      setQueueLoading(false);
      setHiddenQueueIds((current) => new Set(current).add(numericId));
      setQueueItems((items) => items.filter((item) => Number(item.id) !== numericId));
      return Promise.resolve({ visibleOnly: true });
    }

    return api(`/api/queue/items/${numericId}?compact=1`, { method: "DELETE" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not remove queue item");
        applyCompactQueueResponse(data);
        setHiddenQueueIds((current) => {
          const next = new Set(current);
          next.delete(numericId);
          return next;
        });

        // If upcoming items in loaded queue drops to <= 5, fetch 10 more items
        const remainingUpcoming = queueItems.filter(
          (item) => Number(item.id) !== numericId && Number(item.id) !== Number(currentMedia?.id)
        );
        if (remainingUpcoming.length <= 5 && queueOffset + queueItems.length < queueTotal) {
          fetchMoreQueue(10).catch(() => {});
        } else {
          await refreshQueue();
        }
        return data;
      });
  }, [applyCompactQueueResponse, currentMedia?.id, fetchMoreQueue, queueItems, queueOffset, queueTotal, refreshQueue]);

  const clearQueue = useCallback(() => {
    return api("/api/queue?compact=1", { method: "DELETE" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not clear queue");
        applyCompactQueueResponse(data);
        setHiddenQueueIds(new Set());
        if (data.activeRemoved) {
          setQueueIds([]);
          setQueueItems([]);
          stopPlayback();
        } else {
          setQueueItems((prev) => {
            const currentId = Number(currentMedia?.id);
            const idx = prev.findIndex((item) => Number(item.id) === currentId);
            if (idx > -1) {
              return prev.slice(0, idx + 1);
            }
            return currentMedia ? [currentMedia] : [];
          });
          setQueueIds((prev) => {
            const currentId = Number(currentMedia?.id);
            const idx = prev.findIndex((id) => Number(id) === currentId);
            if (idx > -1) {
              return prev.slice(0, idx + 1);
            }
            return currentMedia ? [currentId] : [];
          });
          if (queueOpen) refreshQueue();
        }
        return data;
      });
  }, [applyCompactQueueResponse, currentMedia, queueOpen, refreshQueue, stopPlayback]);

  const toggleLike = useCallback((mediaItemOrId, sourceElement) => {
    const mediaId = Number(mediaItemOrId?.id ?? mediaItemOrId);
    const liked = likedIds.has(mediaId);
    const origin = captureCollectionOrigin(sourceElement);
    return api(`/api/likes/${mediaId}`, { method: liked ? "DELETE" : "PUT" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not update favorites");
        setLikedIds((current) => {
          const next = new Set(current);
          if (liked) next.delete(mediaId); else next.add(mediaId);
          return next;
        });
        window.dispatchEvent(new CustomEvent("favorites-changed", {
          detail: liked ? { removedIds: [mediaId] } : { addedIds: [mediaId] },
        }));
        if (!liked) animateCollectionAdd("favorites", origin, mediaItemOrId);
        return !liked;
      });
  }, [likedIds]);

  useEffect(() => {
    if (activeRestoreStartedRef.current) return;
    activeRestoreStartedRef.current = true;
    let cancelled = false;

    api("/api/playback/active")
      .then((r) => r.json())
      .then(async (data) => {
        if (cancelled) return;
        const active = data.active;
        if (!active) {
          const stored = getStoredPlaybackSession();
          if (stored?.accountId === Number(accountId)) {
            const lease = await getPlaybackLease().catch(() => null);
            if (!cancelled && lease?.state === "owned") {
              playMediaById(stored.mediaId, null, { autoplay: false, loadResume: false, preserveQueue: true });
            }
          }
          return;
        }
        const isPaused = active.action === "pause" || active.state === "paused";
        if (isPaused && isPauseTimeoutExpired(active.pausedAt || active.timestamp)) {
          api("/api/playback/active", { method: "DELETE" }).catch(() => {});
          return;
        }

        const canRestore = active.mediaId && (active.action === "play" || active.action === "pause");
        if (!canRestore) return;

        if (active.trigger) lastTriggerRef.current = active.trigger;
        if (isPaused) pauseStartedAtRef.current = active.pausedAt || active.timestamp;

        const startPosition = Math.floor(active.position || 0);
        setLoopMode(LOOP_MODES.includes(active.loopMode) ? active.loopMode : "none");
        setShuffleEnabled(Boolean(active.shuffleEnabled));
        playMediaById(active.mediaId, null, {
          autoplay: false,
          loadResume: false,
          preserveQueue: true,
          startPosition,
        });
        pendingRestoredPauseRef.current = {
          mediaId: Number(active.mediaId),
          title: active.title,
          action: "pause",
          position: startPosition,
          duration: Math.floor(active.duration || 0),
          loopMode: LOOP_MODES.includes(active.loopMode) ? active.loopMode : "none",
          shuffleEnabled: Boolean(active.shuffleEnabled),
          trigger: active.trigger || "user",
          pausedAt: active.pausedAt || active.timestamp || new Date().toISOString(),
        };
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setActiveSessionChecked(true);
      });

    return () => {
      cancelled = true;
    };
  }, [accountId, playMediaById]);

  useEffect(() => {
    if (!currentMedia || !isImage || !shouldAutoPlay) return;
    sendNowPlaying(currentMedia, "play", 0, currentMedia.duration || 0);
  }, [currentMedia, isImage, sendNowPlaying, shouldAutoPlay]);

  const saveResumePosition = useCallback((nextPosition, keepalive = false) => {
    if (!currentMedia || isImage || nextPosition < 2) return;
    const nextDuration = Math.floor(mediaRef.current?.duration || duration || currentMedia.duration || 0);
    if (nextDuration && nextPosition >= nextDuration - 3) return;

    const position = Math.floor(nextPosition);
    if (playbackSocketRef.current?.saveResume(currentMedia.id, position, nextDuration)) return;
    api(`/api/playback/resume/${currentMedia.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive,
      body: JSON.stringify({
        position,
        duration: nextDuration,
      }),
    }).catch(() => {});
  }, [currentMedia, duration, isImage]);

  const applyResumePosition = useCallback(() => {
    if (appliedResumeRef.current || resumePos == null || !mediaRef.current) return;

    if (!getAppSetting(SETTINGS_KEYS.AUTO_RESUME)) {
      appliedResumeRef.current = true;
      setResumePos(null);
      return;
    }

    const nextDuration = Math.floor(mediaRef.current.duration || duration || currentMedia?.duration || 0);
    if (resumePos < 2 || (nextDuration && resumePos >= nextDuration - 3)) {
      appliedResumeRef.current = true;
      setResumePos(null);
      return;
    }

    if (Math.abs((mediaRef.current.currentTime || 0) - resumePos) > 0.5) {
      mediaRef.current.currentTime = resumePos;
    }
    setPosition(resumePos);
    appliedResumeRef.current = true;
    setResumePos(null);
  }, [currentMedia?.duration, duration, resumePos]);

  useEffect(() => {
    applyResumePosition();
  }, [applyResumePosition]);

  useEffect(() => {
    if (!isRouteFullPlayer || !activeSessionChecked) return;
    if (currentMedia?.id === fullMediaId) return;
    const params = new URLSearchParams(location.search);
    const nextCategoryId = params.get("category");
    const nextView = params.get("view");
    playMediaById(fullMediaId, nextCategoryId, nextView === "liked" ? { context: "liked" } : {});
  }, [activeSessionChecked, currentMedia?.id, fullMediaId, isRouteFullPlayer, location.search, playMediaById]);

  useEffect(() => {
    return () => {
      const nextPosition = mediaRef.current?.currentTime;
      if (nextPosition) saveResumePosition(nextPosition, true);
    };
  }, [currentMedia?.id, saveResumePosition]);

  const openFullPlayer = useCallback(() => {
    if (!currentMedia) return;
    if (isVideo) {
      const handoff = getVideoHandoff(mediaRef.current, position, paused);
      pendingSeekPositionRef.current = handoff.position;
      setShouldAutoPlay(handoff.autoplay);
    }
    runViewTransition(() => setPlayerExpanded(true), { className: "player-expand-transition" });
  }, [currentMedia, isVideo, paused, position]);

  const closeFullPlayer = useCallback(() => {
    if (isVideo) {
      const handoff = getVideoHandoff(mediaRef.current, position, paused);
      pendingSeekPositionRef.current = handoff.position;
      setShouldAutoPlay(handoff.autoplay);
    }
    runViewTransition(() => {
      setPlayerExpanded(false);
      if (isRouteFullPlayer) navigate("/");
    }, { className: "player-view-transition" });
  }, [isRouteFullPlayer, isVideo, navigate, paused, position]);

  const prevIsRouteFullPlayerRef = useRef(isRouteFullPlayer);
  useEffect(() => {
    if (prevIsRouteFullPlayerRef.current && !isRouteFullPlayer && isVideo) {
      if (pendingSeekPositionRef.current == null) {
        pendingSeekPositionRef.current = position;
        setShouldAutoPlay(!paused);
      }
      setPlayerExpanded(false);
    }
    prevIsRouteFullPlayerRef.current = isRouteFullPlayer;
  }, [isRouteFullPlayer, isVideo, paused, position]);

  const togglePlayback = useCallback(() => {
    if (observingExclusiveSession) return;
    if (isImage) {
      openFullPlayer();
      return;
    }

    if (retainedWithoutSession) {
      const resumePos = position || 0;
      pendingSeekPositionRef.current = resumePos > 0 ? resumePos : null;
      setRetainedWithoutSession(false);
      setShouldAutoPlay(true);
      return;
    }

    if (!mediaRef.current) return;

    if (mediaRef.current.paused) {
      playWithFreshLease();
    } else {
      mediaRef.current.pause();
    }
  }, [isImage, observingExclusiveSession, openFullPlayer, playWithFreshLease, position, retainedWithoutSession]);

  const playQueueMedia = useCallback((mediaItem, options = {}) => {
    if (!mediaItem) return;

    const { skipCurrent = true, closeQueue = true, trigger = "user" } = options;
    lastTriggerRef.current = trigger;
    const previousMedia = currentMedia;
    const previousPosition = mediaRef.current?.currentTime || position || 0;
    const previousDuration = mediaRef.current?.duration || duration || previousMedia?.duration || 0;

    if (previousMedia && previousMedia.id !== mediaItem.id && skipCurrent) {
      sendPlaybackEvent(previousMedia, "skip", previousPosition, previousDuration);
      sendNowPlaying(previousMedia, "skip", previousPosition, previousDuration, { trigger });
    }

    api("/api/queue/select?compact=1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaId: Number(mediaItem.id), trigger }),
    })
      .then((r) => r.json())
      .then((data) => {
        resetForMedia(mediaItem, { autoplay: true });
        loadResumePosition(mediaItem.id);
        sendNowPlaying(mediaItem, "play", 0, mediaItem.duration || 0, { trigger });
        applyCompactQueueResponse(data);
        if (queueOpen) refreshQueue().catch(() => {});
        if (closeQueue) setQueueOpen(false);
        if (isRouteFullPlayer) {
          navigate(`/media/${mediaItem.id}${categoryQuery(categoryId)}`);
        }
      })
      .catch(() => {});
  }, [applyCompactQueueResponse, categoryId, currentMedia, duration, isRouteFullPlayer, loadResumePosition, navigate, position, queueOpen, refreshQueue, resetForMedia, sendNowPlaying, sendPlaybackEvent]);

  const playQueueId = useCallback((mediaId, options = {}) => {
    if (!Number.isFinite(Number(mediaId))) return;

    fetchMediaItem(mediaId)
      .then((nextMedia) => playQueueMedia(nextMedia, options))
      .catch(() => {});
  }, [playQueueMedia]);

  const toggleShuffle = useCallback(() => {
    if (shuffleEnabled) {
      setShuffleEnabled(false);
      return;
    }

    api("/api/queue/shuffle?compact=1", { method: "POST" })
      .then((response) => response.json())
      .then((data) => {
        applyCompactQueueResponse(data);
        if (queueOpen) refreshQueue().catch(() => {});
        setShuffleEnabled(true);
      })
      .catch(() => {});
  }, [applyCompactQueueResponse, queueOpen, refreshQueue, shuffleEnabled]);

  const playQueueBoundary = useCallback((atEnd, options = {}) => {
    const params = getQueueBoundaryParams(atEnd, queueTotal);
    api(`/api/queue/window?${params.toString()}`)
      .then((response) => response.json())
      .then((data) => {
        const mediaId = data.items?.[0]?.id;
        if (mediaId) {
          playQueueId(mediaId, { skipCurrent: options.skipCurrent !== false, closeQueue: false, ...options });
        } else if (mediaRef.current) {
          mediaRef.current.currentTime = 0;
          setPosition(0);
          playWithFreshLease();
        }
      })
      .catch(() => {});
  }, [playQueueId, playWithFreshLease, queueTotal]);

  const advance = useCallback((dir, options = {}) => {
    if (observingExclusiveSession) return;
    const trigger = options.trigger || "user";
    lastTriggerRef.current = trigger;

    if (loopMode === "queue" && queueTotal > 1) {
      if (dir === "next" && !hasLinearNext) {
        playQueueBoundary(false, { ...options, trigger });
        return;
      }

      if (dir === "prev" && !hasLinearPrev) {
        playQueueBoundary(true, { ...options, trigger });
        return;
      }
    }

    const endpoint = dir === "next"
      ? `/api/queue/next?compact=1&trigger=${trigger}`
      : `/api/queue/prev?compact=1&trigger=${trigger}`;
    const previousMedia = currentMedia;
    const previousPosition = mediaRef.current?.currentTime || position || 0;
    const previousDuration = mediaRef.current?.duration || duration || previousMedia?.duration || 0;

    if (previousMedia && options.skipCurrent !== false) {
      sendPlaybackEvent(previousMedia, "skip", previousPosition, previousDuration);
      sendNowPlaying(previousMedia, "skip", previousPosition, previousDuration, { trigger });
    }

    api(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trigger }),
    })
      .then((r) => r.json())
      .then((data) => {
        applyCompactQueueResponse(data);
        if (!data.mediaId) return null;
        return fetchMediaItem(data.mediaId)
          .then((nextMedia) => {
            resetForMedia(nextMedia);
            loadResumePosition(nextMedia.id);
            sendNowPlaying(nextMedia, "play", 0, nextMedia.duration || 0, { trigger });
            if (isRouteFullPlayer) {
              navigate(`/media/${nextMedia.id}${categoryQuery(categoryId)}`);
            }
            if (queueOpen) return refreshQueue().catch(() => {});
            return null;
          });
      })
      .catch(() => {});
  }, [applyCompactQueueResponse, categoryId, currentMedia, duration, hasLinearNext, hasLinearPrev, isRouteFullPlayer, loadResumePosition, loopMode, navigate, observingExclusiveSession, playQueueBoundary, position, queueOpen, queueTotal, refreshQueue, resetForMedia, sendNowPlaying, sendPlaybackEvent]);

  const seek = useCallback((eventOrValue) => {
    if (observingExclusiveSession) return;
    const nextPosition = Number(eventOrValue?.target ? eventOrValue.target.value : eventOrValue);
    setPosition(nextPosition);
    if (mediaRef.current) {
      mediaRef.current.currentTime = nextPosition;
    }
  }, [observingExclusiveSession]);

  const changeVolume = useCallback((nextValue) => {
    const nextVolume = clampVolume(Number(nextValue));
    setVolume(nextVolume);
    setMuted(nextVolume <= 0);
    if (mediaRef.current) {
      mediaRef.current.volume = nextVolume;
      mediaRef.current.muted = nextVolume <= 0;
    }
  }, []);

  const toggleMute = useCallback(() => {
    if (volume <= 0) {
      setVolume(DEFAULT_VOLUME);
      setMuted(false);
      if (mediaRef.current) {
        mediaRef.current.volume = DEFAULT_VOLUME;
        mediaRef.current.muted = false;
      }
      return;
    }

    setMuted((current) => {
      const nextMuted = !current;
      if (mediaRef.current) mediaRef.current.muted = nextMuted;
      return nextMuted;
    });
  }, [volume]);

  const handlePlay = useCallback(() => {
    const nextPosition = mediaRef.current?.currentTime || 0;
    const nextDuration = mediaRef.current?.duration || duration || currentMedia?.duration || 0;
    pauseStartedAtRef.current = null;
    if (pauseDropTimerRef.current) {
      clearTimeout(pauseDropTimerRef.current);
      pauseDropTimerRef.current = null;
    }
    setPaused(false);
    setShouldAutoPlay(true);
    if (currentMedia?.id) {
      addStoredRecentMediaId(currentMedia.id);
    }
    sendPlaybackEvent(currentMedia, "play", nextPosition, nextDuration);
    sendNowPlaying(currentMedia, "play", nextPosition, nextDuration, { trigger: lastTriggerRef.current || "user" });
  }, [currentMedia, duration, sendNowPlaying, sendPlaybackEvent]);

  const handlePause = useCallback(() => {
    if (isVideo && pendingSeekPositionRef.current != null) return;
    const nextPosition = mediaRef.current?.currentTime || 0;
    const now = new Date().toISOString();
    pauseStartedAtRef.current = now;
    setPaused(true);
    setShouldAutoPlay(false);
    saveResumePosition(nextPosition, true);
    sendNowPlaying(
      currentMedia,
      "pause",
      nextPosition,
      mediaRef.current?.duration || duration || currentMedia?.duration || 0,
      { trigger: lastTriggerRef.current || "user", pausedAt: now }
    );
    sendPlaybackEvent(
      currentMedia,
      "pause",
      nextPosition,
      mediaRef.current?.duration || duration || currentMedia?.duration || 0
    );
  }, [currentMedia, duration, isVideo, saveResumePosition, sendNowPlaying, sendPlaybackEvent]);

  const handleTimeUpdate = useCallback(() => {
    if (observingExclusiveSession) return;
    const nextPosition = Math.floor(mediaRef.current?.currentTime || 0);
    setPosition(nextPosition);

    const currentDur = mediaRef.current?.duration || duration || currentMedia?.duration || 0;
    const remaining = currentDur - nextPosition;
    if (socketStatus === "ready" && !paused && currentMedia && playbackSessionIdRef.current) {
      playbackSocketRef.current?.publish({
        mediaId: Number(currentMedia.id), action: "play", position: nextPosition,
        duration: Math.max(0, Math.floor(currentDur)), loopMode, shuffleEnabled,
      }, { progress: true });
    }

    // 3 seconds before ending, prefetch next media in queue (unless at end of queue)
    if (!paused && currentDur > 3 && remaining <= 3 && remaining > 0 && hasLinearNext) {
      const nextQueueIndex = queueIndex + 1;
      const nextItemInWindow = queueItems[nextQueueIndex - queueOffset];
      const nextMediaId = nextItemInWindow?.id ?? queueIds[nextQueueIndex];

      if (nextMediaId && prefetchedNextIdRef.current !== nextMediaId) {
        prefetchedNextIdRef.current = nextMediaId;

        // 1. Prefetch lyrics
        fetchLyrics(nextMediaId).catch(() => {});

        // 2. Prefetch metadata and preload artwork
        if (nextItemInWindow) {
          const nextThumb = mediaThumbnailUrl(nextItemInWindow);
          if (nextThumb && typeof Image !== "undefined") {
            const preloadImg = new Image();
            preloadImg.src = nextThumb;
          }
        } else {
          fetchMediaItem(nextMediaId)
            .then((item) => {
              const nextThumb = mediaThumbnailUrl(item);
              if (nextThumb && typeof Image !== "undefined") {
                const preloadImg = new Image();
                preloadImg.src = nextThumb;
              }
            })
            .catch(() => {});
        }
      }
    }

    if (nextPosition - lastResumeSaveRef.current < 10) return;
    lastResumeSaveRef.current = nextPosition;
    saveResumePosition(nextPosition);
    if (nextPosition - lastActiveUpdateRef.current >= 10) {
      lastActiveUpdateRef.current = nextPosition;
      sendNowPlaying(
        currentMedia,
        "play",
        nextPosition,
        mediaRef.current?.duration || duration || currentMedia?.duration || 0
      );
    }
  }, [currentMedia, duration, hasLinearNext, loopMode, observingExclusiveSession, paused, queueIds, queueIndex, queueItems, queueOffset, saveResumePosition, sendNowPlaying, shuffleEnabled, socketStatus]);

  const handleLoadedMetadata = useCallback(() => {
    if (observingExclusiveSession || !streamSrc) return;
    const nextDuration = Math.floor(mediaRef.current?.duration || currentMedia?.duration || 0);
    setDuration(nextDuration);
    const pendingPosition = pendingSeekPositionRef.current;
    if (pendingPosition != null && mediaRef.current) {
      setPosition(pendingPosition);
      pendingSeekPositionRef.current = null;
    } else {
      applyResumePosition();
    }
    const resumeTakeover = takeoverAutoplayRef.current;
    takeoverAutoplayRef.current = false;
    if (resumeTakeover) setShouldAutoPlay(true);
    seekAndMaybePlay(mediaRef.current, pendingPosition, shouldAutoPlay || resumeTakeover);
  }, [applyResumePosition, currentMedia?.duration, observingExclusiveSession, shouldAutoPlay, streamSrc]);

  const requestPlaylistSuggestion = useCallback((mediaItem, sourceCategoryId = null) => {
    if (!mediaItem?.id || !mediaItem?.category_id) return;
    const requestId = playlistSuggestionRequestRef.current + 1;
    playlistSuggestionRequestRef.current = requestId;

    const categoryQueryParam = sourceCategoryId ? `?category=${Number(sourceCategoryId)}` : "";
    api(`/api/queue/suggestion/${Number(mediaItem.id)}${categoryQueryParam}`)
      .then((response) => {
        if (!response.ok) throw new Error("Suggestion unavailable");
        return response.json();
      })
      .then((data) => {
        if (playlistSuggestionRequestRef.current !== requestId) return;
        if (Number(currentMediaRef.current?.id) !== Number(mediaItem.id)) return;
        if (!data?.suggestion) return;
        setQueueOpen(false);
        setPlaylistSuggestion(data.suggestion);
      })
      .catch(() => {});
  }, []);

  const dismissPlaylistSuggestion = useCallback(() => {
    playlistSuggestionRequestRef.current += 1;
    setPlaylistSuggestion(null);
  }, []);

  const playPlaylistSuggestion = useCallback(() => {
    const suggestion = playlistSuggestion;
    if (!suggestion?.media?.id || !suggestion?.category?.id) return;
    setPlaylistSuggestion(null);
    const suggestionRoute = getPlaylistSuggestionRoute(suggestion, isRouteFullPlayer);
    if (suggestionRoute) navigate(suggestionRoute);
    playMediaById(suggestion.media.id, suggestion.category.id, { autoplay: true });
  }, [isRouteFullPlayer, navigate, playMediaById, playlistSuggestion]);

  const handleEnded = useCallback(() => {
    const currentPosition = mediaRef.current?.currentTime || duration || currentMedia?.duration || 0;
    const currentDuration = mediaRef.current?.duration || duration || currentMedia?.duration || 0;

    sendPlaybackEvent(currentMedia, "end", currentPosition, currentDuration);
    sendNowPlaying(currentMedia, "end", currentPosition, currentDuration);

    const stopAtCurrentBoundary = shouldCompleteSleepTimer(sleepTimerMode, hasLinearNext);
    if (stopAtCurrentBoundary) {
      completeSleepTimer();
      return;
    }

    const action = getCompletionAction({
      hasLinearNext,
      loopMode: sleepTimerMode === "playlist" ? "none" : loopMode,
      queueLength: queueTotal,
    });

    if (action === "repeat") {
      if (mediaRef.current) {
        mediaRef.current.currentTime = 0;
        setPosition(0);
        mediaRef.current.play().catch(() => {});
      }
      return;
    }

    if (!getAppSetting(SETTINGS_KEYS.AUTOPLAY_NEXT)) {
      setPaused(true);
      setShouldAutoPlay(false);
      return;
    }

    if (action === "advance") {
      advance("next", { skipCurrent: false, trigger: "system" });
      return;
    }

    if (action === "wrap") {
      playQueueBoundary(false, { skipCurrent: false, trigger: "system" });
      return;
    }

    setPaused(true);
    setShouldAutoPlay(false);
    if (shouldSuggestSiblingMedia(sleepTimerMode, sleepTimerCompleted)) {
      requestPlaylistSuggestion(currentMedia, categoryId);
    }
  }, [advance, categoryId, completeSleepTimer, currentMedia, duration, hasLinearNext, loopMode, playQueueBoundary, queueTotal, requestPlaylistSuggestion, sendNowPlaying, sendPlaybackEvent, sleepTimerCompleted, sleepTimerMode]);

  useEffect(() => {
    if (!currentMedia || !("mediaSession" in navigator) || !("MediaMetadata" in window)) return undefined;

    const { mediaSession } = navigator;
    mediaSession.metadata = new window.MediaMetadata(getMediaSessionMetadata(currentMedia, {
      isAudio,
      mediaLabel: meta.label,
      origin: window.location.origin,
    }));

    return () => {
      if ("metadata" in mediaSession) mediaSession.metadata = null;
    };
  }, [currentMedia, isAudio, meta.label]);

  useEffect(() => {
    mediaSessionActionsRef.current = {
      play: () => {
        if (isImage) {
          openFullPlayer();
          return;
        }
        mediaRef.current?.play?.().catch(() => {});
      },
      pause: () => {
        if (!isImage) mediaRef.current?.pause?.();
      },
      stop: stopPlayback,
      seekbackward: (details) => {
        const offset = Number(details.seekOffset || 10);
        seek(Math.max((mediaRef.current?.currentTime ?? 0) - offset, 0));
      },
      seekforward: (details) => {
        const offset = Number(details.seekOffset || 10);
        const nextDuration = mediaRef.current?.duration || currentMedia?.duration || 0;
        const nextPosition = (mediaRef.current?.currentTime ?? 0) + offset;
        seek(nextDuration > 0 ? Math.min(nextPosition, nextDuration) : nextPosition);
      },
      seekto: (details) => {
        if (!Number.isFinite(details.seekTime)) return;
        if (details.fastSeek && typeof mediaRef.current?.fastSeek === "function") {
          mediaRef.current.fastSeek(details.seekTime);
          setPosition(details.seekTime);
          return;
        }
        seek(details.seekTime);
      },
      previoustrack: () => advance("prev", { trigger: "user" }),
      nexttrack: () => advance("next", { trigger: "user" }),
    };
  });

  useEffect(() => {
    if (!currentMedia || !("mediaSession" in navigator)) return undefined;

    return registerMediaSessionActionHandlers(navigator.mediaSession, mediaSessionActionsRef, {
      canGoPrev,
      canGoNext,
    });
  }, [canGoNext, canGoPrev, currentMedia?.id]);

  useEffect(() => {
    if (!currentMedia || !("mediaSession" in navigator)) return;

    const { mediaSession } = navigator;
    mediaSession.playbackState = isImage ? "none" : paused ? "paused" : "playing";

    const nextDuration = Math.floor(mediaRef.current?.duration || duration || currentMedia.duration || 0);
    if (isImage || typeof mediaSession.setPositionState !== "function" || !Number.isFinite(nextDuration) || nextDuration <= 0) return;

    try {
      mediaSession.setPositionState({
        duration: nextDuration,
        playbackRate: mediaRef.current?.playbackRate || 1,
        position: Math.min(Math.max(Math.floor(position || 0), 0), nextDuration),
      });
    } catch {
      // Invalid transient media durations should not break playback controls.
    }
  }, [currentMedia, duration, isImage, paused, position]);

  const preventMediaMenu = useCallback((event) => event.preventDefault(), []);
  const handleToggleQueue = useCallback(() => setQueueOpen((open) => !open), []);
  const openQueue = useCallback(() => setQueueOpen(true), []);
  const handleResume = useCallback(() => {
    if (mediaRef.current && resumePos != null) mediaRef.current.currentTime = resumePos;
    mediaRef.current?.play?.();
    setResumePos(null);
  }, [resumePos]);
  const handleThumbError = useCallback(() => setThumbFailed(true), []);
  const handleToggleLoop = useCallback(() => setLoopMode((mode) => nextLoopMode(mode)), []);
  const handleToggleLike = useCallback((event) => {
    if (currentMediaRef.current) toggleLike(currentMediaRef.current, event?.currentTarget);
  }, [toggleLike]);

  useEffect(() => {
    if (!currentMedia && !queueOpen && !isFullPlayer) return undefined;

    const handleKeyDown = (event) => {
      if (event.defaultPrevented) return;
      if (document.querySelector(".subtitle-search-overlay")) return;

      if (event.key === "Escape") {
        if (queueOpen) {
          event.preventDefault();
          setQueueOpen(false);
          return;
        }
        if (isFullPlayer) {
          event.preventDefault();
          closeFullPlayer();
          return;
        }
      }

      if (!currentMedia || isImage) return;

      if (!getAppSetting(SETTINGS_KEYS.KEYBOARD_SHORTCUTS)) return;

      if (shouldHandleSpaceKey(event)) {
        event.preventDefault();
        togglePlayback();
        return;
      }

      if (!shouldHandleMediaHotkeys(event)) return;

      const isRange = isRangeTarget(event.target);
      const key = event.key.toLowerCase();

      switch (key) {
        case "k":
          event.preventDefault();
          togglePlayback();
          break;
        case "j":
          event.preventDefault();
          seek(Math.max((mediaRef.current?.currentTime ?? position ?? 0) - 10, 0));
          break;
        case "l": {
          event.preventDefault();
          const curDuration = mediaRef.current?.duration || duration || currentMedia?.duration || 0;
          const curPos = mediaRef.current?.currentTime ?? position ?? 0;
          const nextPos = curPos + 10;
          seek(curDuration > 0 ? Math.min(nextPos, curDuration) : nextPos);
          break;
        }
        case "arrowleft":
          if (!isRange) {
            event.preventDefault();
            const delta = event.shiftKey ? -10 : -5;
            seek(Math.max((mediaRef.current?.currentTime ?? position ?? 0) + delta, 0));
          }
          break;
        case "arrowright":
          if (!isRange) {
            event.preventDefault();
            const delta = event.shiftKey ? 10 : 5;
            const curDuration = mediaRef.current?.duration || duration || currentMedia?.duration || 0;
            const curPos = mediaRef.current?.currentTime ?? position ?? 0;
            const nextPos = curPos + delta;
            seek(curDuration > 0 ? Math.min(nextPos, curDuration) : nextPos);
          }
          break;
        case "arrowup":
          if (!isRange) {
            event.preventDefault();
            changeVolume(Math.min(volume + 0.1, 1));
          }
          break;
        case "arrowdown":
          if (!isRange) {
            event.preventDefault();
            changeVolume(Math.max(volume - 0.1, 0));
          }
          break;
        case "m":
          event.preventDefault();
          toggleMute();
          break;
        case "n":
          if (canGoNext) {
            event.preventDefault();
            advance("next", { trigger: "user" });
          }
          break;
        case "p":
          if (canGoPrev) {
            event.preventDefault();
            advance("prev", { trigger: "user" });
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    advance,
    canGoNext,
    canGoPrev,
    changeVolume,
    closeFullPlayer,
    currentMedia,
    duration,
    isFullPlayer,
    isImage,
    position,
    queueOpen,
    seek,
    toggleMute,
    togglePlayback,
    volume,
  ]);

  const isLikedCallback = useCallback((mediaId) => likedIds.has(Number(mediaId)), [likedIds]);

  const contextValue = useMemo(() => ({
    addCategoryToQueue,
    addToQueue,
    advance,
    clearQueue,
    currentMedia,
    hasNext,
    hasPrev,
    isLiked: isLikedCallback,
    likedIds,
    lyrics,
    lyricsLoading,
    openQueue,
    openFullPlayer,
    paused,
    playMedia,
    playNext,
    position,
    queueCount: Math.max(queueTotal - hiddenQueueIds.size, 0),
    removeFromQueue,
    reorderQueue,
    duration,
    seek,
    stopPlayback,
    togglePlayback,
    toggleLike,
  }), [addCategoryToQueue, addToQueue, advance, clearQueue, currentMedia, duration, hasNext, hasPrev, hiddenQueueIds, isLikedCallback, likedIds, lyrics, lyricsLoading, openFullPlayer, paused, playMedia, playNext, position, queueTotal, removeFromQueue, reorderQueue, seek, stopPlayback, toggleLike, togglePlayback]);

  const libraryContextValue = useMemo(() => ({
    addCategoryToQueue,
    addToQueue,
    currentMedia,
    isFullPlayer,
    isLiked: isLikedCallback,
    likedIds,
    paused,
    playMedia,
    playNext,
    stopPlayback,
    toggleLike,
    togglePlayback,
  }), [addCategoryToQueue, addToQueue, currentMedia, isFullPlayer, isLikedCallback, likedIds, paused, playMedia, playNext, stopPlayback, toggleLike, togglePlayback]);

  return (
    <PlayerLibraryContext.Provider value={libraryContextValue}>
    <PlayerContext.Provider value={contextValue}>
      {children}
      {!playbackConflict && playbackAccessError && (
        <div
          role="alert"
          style={{
            position: "fixed", left: "50%", bottom: 84, zIndex: 1000,
            transform: "translateX(-50%)", maxWidth: "min(92vw, 520px)",
            padding: "12px 16px", borderRadius: 12,
            color: "var(--text)", background: "var(--surface)",
            border: "1px solid var(--border)", boxShadow: "0 16px 45px rgba(0,0,0,.28)",
            fontSize: 13, fontWeight: 700, textAlign: "center",
          }}
        >
          {playbackAccessError}
        </div>
      )}
      {currentMedia && (
        <>
          {isAudio && (
            <audio
              ref={mediaRef}
              src={streamSrc}
              controls={false}
              controlsList="nodownload noplaybackrate"
              disableRemotePlayback
              preload="metadata"
              autoPlay={shouldAutoPlay}
              muted={muted || volume <= 0}
              style={hiddenMediaStyle}
              onContextMenu={preventMediaMenu}
              onPlay={handlePlay}
              onPause={handlePause}
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={handleLoadedMetadata}
              onEnded={handleEnded}
            />
          )}
          {isVideo && videoHost && createPortal(
            <video
              ref={mediaRef}
              src={streamSrc}
              poster={thumbSrc}
              controls={false}
              controlsList="nodownload noplaybackrate"
              disableRemotePlayback
              preload="metadata"
              playsInline
              muted={muted || volume <= 0}
              className={isFullPlayer ? "video-player-video" : "video-mini-video"}
              crossOrigin="anonymous"
              onContextMenu={preventMediaMenu}
              onPlay={handlePlay}
              onPause={handlePause}
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={handleLoadedMetadata}
              onEnded={handleEnded}
            />,
            videoHost
          )}
          <div ref={videoParkingRef} className="video-player-parking" aria-hidden="true" />

          {isFullPlayer ? (
            <Suspense fallback={null}>
            <FullPlayer
              currentMedia={currentMedia}
              duration={duration}
              hasNext={canGoNext}
              hasPrev={canGoPrev}
              isAudio={isAudio}
              isImage={isImage}
              isVideo={isVideo}
              loopMode={loopMode}
              mediaRef={mediaRef}
              videoHost={videoHost}
              videoParkingRef={videoParkingRef}
              meta={meta}
              muted={muted}
              paused={paused}
              position={position}
              queueOpen={queueOpen}
              resumePos={resumePos}
              shuffleEnabled={shuffleEnabled}
              sleepTimerRemaining={sleepTimerRemaining}
              sleepTimerMode={sleepTimerMode}
              hasPlaylist={queueTotal > 1}
              streamSrc={streamSrc}
              thumbFailed={thumbFailed}
              thumbSrc={thumbSrc}
              volume={volume}
              quality={quality}
              actualQuality={actualQuality}
              onChangeQuality={changeQuality}
              onAdvance={advance}
              onChangeVolume={changeVolume}
              onEnded={handleEnded}
              onLoadedMetadata={handleLoadedMetadata}
              onCloseFull={closeFullPlayer}
              onOpenQueue={handleToggleQueue}
              onPause={handlePause}
              onPlay={handlePlay}
              onPreventMenu={preventMediaMenu}
              onResume={handleResume}
              onSeek={seek}
              onThumbError={handleThumbError}
              onTimeUpdate={handleTimeUpdate}
              onToggleLoop={handleToggleLoop}
              onToggleMute={toggleMute}
              onToggleShuffle={toggleShuffle}
              onToggle={togglePlayback}
              onSetSleepTimer={setSleepTimer}
              liked={likedIds.has(Number(currentMedia.id))}
              onToggleLike={handleToggleLike}
              lyrics={lyrics}
              lyricsLoading={lyricsLoading}
              conflict={playbackConflict}
              controlsLocked={observingExclusiveSession}
              canTakeOver={tier >= 100}
              onTakeOver={takeOverExclusiveSession}
            />
            </Suspense>
          ) : currentMedia ? (
            <MiniPlayer
              currentMedia={currentMedia}
              duration={duration}
              hasNext={canGoNext}
              hasPrev={canGoPrev}
              isAudio={isAudio}
              isImage={isImage}
              isVideo={isVideo}
              loopMode={loopMode}
              meta={meta}
              muted={muted}
              paused={paused}
              position={position}
              queueOpen={queueOpen}
              shuffleEnabled={shuffleEnabled}
              sleepTimerRemaining={sleepTimerRemaining}
              sleepTimerMode={sleepTimerMode}
              hasPlaylist={queueTotal > 1}
              streamSrc={streamSrc}
              mediaRef={mediaRef}
              videoHost={videoHost}
              videoParkingRef={videoParkingRef}
              onPlay={handlePlay}
              onPause={handlePause}
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={handleLoadedMetadata}
              onEnded={handleEnded}
              onPreventMenu={preventMediaMenu}
              thumbSrc={thumbSrc}
              volume={volume}
              quality={quality}
              actualQuality={actualQuality}
              onChangeQuality={changeQuality}
              onAdvance={advance}
              onChangeVolume={changeVolume}
              onOpenQueue={handleToggleQueue}
              onOpenFull={openFullPlayer}
              onSeek={seek}
              onToggleLoop={handleToggleLoop}
              onToggleMute={toggleMute}
              onToggleShuffle={toggleShuffle}
              onToggle={togglePlayback}
              onSetSleepTimer={setSleepTimer}
              liked={likedIds.has(Number(currentMedia.id))}
              onToggleLike={handleToggleLike}
              onClose={stopPlayback}
              conflict={playbackConflict}
              controlsLocked={observingExclusiveSession}
              canTakeOver={tier >= 100}
              onTakeOver={takeOverExclusiveSession}
            />
          ) : null}
        </>
      )}
      {queueMounted && (
        <Suspense fallback={null}>
        <QueuePanel
          currentIndex={queueIndex - queueOffset}
          currentMedia={currentMedia}
          items={queueItems}
          loading={queueLoading}
          total={Math.max(queueTotal - hiddenQueueIds.size, 0)}
          paused={paused}
          isOpen={queueOpen}
          isSidebar={Boolean(isRouteFullPlayer || playerExpanded)}
          onClear={clearQueue}
          onClose={() => setQueueOpen(false)}
          onRemove={removeFromQueue}
          onReorder={reorderQueue}
          onSelect={playQueueMedia}
          onTogglePlay={togglePlayback}
          onFetchMore={fetchMoreQueue}
        />
        </Suspense>
      )}
      {sleepTimerCompleted && (
        <Suspense fallback={null}>
        <SleepTimerCompleteDialog
          canResume={Boolean(currentMedia) && !isImage}
          mediaTitle={currentMedia?.title}
          onDismiss={dismissSleepTimerNotification}
          onResume={resumeAfterSleepTimer}
        />
        </Suspense>
      )}
      {playlistSuggestion && !sleepTimerCompleted && (
        <Suspense fallback={null}>
        <PlaylistCompleteDialog
          suggestion={playlistSuggestion}
          onDismiss={dismissPlaylistSuggestion}
          onPlay={playPlaylistSuggestion}
        />
        </Suspense>
      )}
    </PlayerContext.Provider>
    </PlayerLibraryContext.Provider>
  );
}
