import { showAppAlert } from "./app-alert";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEventListener } from "expo";
import Ionicons from "@expo/vector-icons/Ionicons";
import { BottomSheetBackdrop, BottomSheetFlatList, BottomSheetModal } from "@gorhom/bottom-sheet";
import DraggableFlatList, { ScaleDecorator } from "react-native-draggable-flatlist";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image } from "expo-image";
import { ActivityIndicator, Modal, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  createPlaybackSessionSource,
  api,
  apiJson,
  heartbeatPlaybackLease,
  mediaThumbnailUrl,
  protectedMediaSource,
  publicShareUrl,
  releasePlaybackLease,
} from "../api";
import { alpha, radii, spacing, useTheme } from "../theme";
import { formatDuration, getQueueItemSubtitle, resolveMediaArtist } from "../utils/media";
import { conflictDisplayText, conflictFromError } from "../utils/exclusive-session";
import { usePlayer } from "../context/player-context";
import { useOffline } from "../context/offline-context";
import { LyricsView } from "./lyrics-view";
import { MediaSettingsSheet } from "./media-settings-sheet";
import { PlayerIconButton, PlayerTransportControls } from "./player-controls";
import { parseWebVtt } from "../utils/subtitle-cues";
import { fitVideo, mobileCueBottom } from "../utils/subtitle-layout";
import AsyncStorage from "@react-native-async-storage/async-storage";

export function requestProtectedSource(mediaId, quality, onSource, onError) {
  let cancelled = false;
  createPlaybackSessionSource(mediaId, quality)
    .then((source) => {
      if (cancelled) {
        releasePlaybackLease(source);
        return;
      }
      onSource(source);
    })
    .catch((error) => {
      if (!cancelled) onError(error);
    });
  return () => { cancelled = true; };
}

function VideoSurface({ playerState, source, shouldPlay, styles, subtitleSelected = false, onVideoSize, videoStyle }) {
  const nativeSource = useMemo(() => ({ uri: source.uri, headers: source.headers }), [source.headers, source.uri]);
  const player = useVideoPlayer(nativeSource);

  useEventListener(player, "playingChange", ({ isPlaying }) => {
    playerState.reportVideoPlaying(isPlaying);
  });
  useEventListener(player, "timeUpdate", ({ currentTime }) => {
    playerState.reportVideoProgress(currentTime, player.duration);
  });
  useEventListener(player, "sourceLoad", ({ duration }) => {
    playerState.reportVideoProgress(player.currentTime, duration);
    if (player.videoTrack?.size) onVideoSize?.(player.videoTrack.size);
  });
  useEventListener(player, "videoTrackChange", ({ videoTrack }) => {
    if (videoTrack?.size) onVideoSize?.(videoTrack.size);
  });
  useEventListener(player, "playToEnd", () => {
    playerState.reportVideoEnded();
  });

  useEffect(() => {
    player.timeUpdateEventInterval = 0.5;
    return playerState.registerVideoController({
      pause: () => player.pause(),
      play: () => player.play(),
      seek: (seconds) => {
        player.currentTime = seconds;
      },
      setLoop: (enabled) => {
        player.loop = enabled;
      },
      setVolume: (nextVolume) => {
        player.volume = nextVolume;
      },
      setPlaybackRate: (rate) => {
        player.playbackRate = rate;
      },
    });
  }, [player, playerState.registerVideoController]);

  useEffect(() => {
    if (shouldPlay) {
      player.play();
    } else {
      player.pause();
    }
  }, [player, shouldPlay]);

  return (
    <VideoView
      player={player}
      style={[styles.video, videoStyle]}
      nativeControls
      contentFit="contain"
      fullscreenOptions={{ enable: !subtitleSelected }}
    />
  );
}

function ResumePrompt({ darkSurface = false, iconColor, onResume, position, style, styles }) {
  if (position == null) return null;
  return (
    <Pressable accessibilityRole="button" onPress={onResume} style={[styles.resumePrompt, darkSurface && styles.resumePromptDark, style]}>
      <Ionicons name="play-circle" size={18} color={iconColor} />
      <Text style={[styles.resumeText, darkSurface && styles.resumeTextDark]}>Resume from {formatDuration(position)}</Text>
    </Pressable>
  );
}

function getLoopIcon(loopMode) {
  if (loopMode === "queue") return "sync";
  return loopMode === "media" ? "repeat-outline" : "repeat";
}

function SettingsButton({ colors, darkSurface = false, disabled = false, onPress, remainingSeconds, styles }) {
  const timerMinutes = Math.ceil((Number(remainingSeconds) || 0) / 60);
  return (
    <Pressable
      accessibilityLabel={timerMinutes > 0 ? `Playback settings, sleep timer ${timerMinutes} minutes remaining` : "Playback settings"}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={10}
      onPress={onPress}
      style={[styles.settingsButton, darkSurface && styles.settingsButtonDark]}
    >
      <Ionicons name="settings-outline" size={22} color={darkSurface ? colors.white : colors.text} />
      {timerMinutes > 0 && <Text style={styles.settingsBadge}>{timerMinutes}m</Text>}
    </Pressable>
  );
}

function getLastFolderName(media) {
  const folder = media?.category_path || media?.category_name;
  const parts = String(folder || "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.at(-1) || "Library";
}

function resolveCurrentIndex(items, currentIndex, currentMedia) {
  if (
    Number.isInteger(currentIndex)
    && currentIndex >= 0
    && currentIndex < items.length
    && (!currentMedia || Number(items[currentIndex]?.id) === Number(currentMedia.id))
  ) {
    return currentIndex;
  }
  return items.findIndex((item) => Number(item.id) === Number(currentMedia?.id));
}

function QueueActionButton({ accessibilityLabel, colors, disabled = false, icon, onPress, styles }) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={[styles.queueActionButton, disabled && styles.queueActionDisabled]}
    >
      <Ionicons name={icon} size={17} color={disabled ? colors.subtle : colors.muted} />
    </Pressable>
  );
}

function QueueSkeleton({ colors, styles }) {
  return (
    <View style={styles.queueSkeleton}>
      <ActivityIndicator color={colors.primary} />
      {Array.from({ length: 3 }, (_, index) => (
        <View key={index} style={styles.queueSkeletonRow}>
          <View style={styles.queueSkeletonIcon} />
          <View style={styles.queueSkeletonCopy}>
            <View style={styles.queueSkeletonTitle} />
            <View style={styles.queueSkeletonMeta} />
          </View>
        </View>
      ))}
    </View>
  );
}

function QueueItem({ active = false, colors, drag, dragging = false, draggable = false, item, onRemove, onSelect, styles }) {
  const meta = active ? "Now Playing · Locked" : getQueueItemSubtitle(item);

  return (
    <View style={[styles.queueItem, active && styles.queueItemActive, dragging && styles.queueItemDragging]}>
      <View style={styles.queueIcon}>
        <Ionicons name="musical-notes" size={17} color={active ? colors.primary : colors.muted} />
      </View>
      <Pressable
        accessibilityLabel={active ? `${item.title} is now playing` : `Play ${item.title}`}
        accessibilityRole="button"
        disabled={active}
        onPress={() => onSelect(item)}
        style={styles.queueSelect}
      >
        <Text style={styles.queueItemTitle} numberOfLines={1}>{item.title}</Text>
        <Text style={styles.queueItemMeta} numberOfLines={1}>{meta}</Text>
      </Pressable>
      <Text style={styles.queueDuration}>{item.duration ? formatDuration(item.duration) : ""}</Text>
      {draggable && (
        <Pressable
          accessibilityLabel={`Drag ${item.title}`}
          accessibilityRole="button"
          disabled={dragging}
          hitSlop={8}
          onLongPress={drag}
          style={styles.queueDragHandle}
        >
          <Ionicons name="reorder-three" size={20} color={colors.muted} />
        </Pressable>
      )}
      <QueueActionButton accessibilityLabel={`Remove ${item.title}`} colors={colors} icon="trash" onPress={() => onRemove(item.id)} styles={styles} />
    </View>
  );
}

function QueueContent({ colors, currentMedia, error, items, loading, onClear, onMove, onRefresh, onRemove, onSelect, queueIndex, styles, total }) {
  const pinnedIndex = resolveCurrentIndex(items, queueIndex, currentMedia);
  const hasPinnedItem = pinnedIndex > -1;
  const pinnedItem = hasPinnedItem ? items[pinnedIndex] : null;
  const previousItems = hasPinnedItem ? items.slice(0, pinnedIndex) : [];
  const upcomingItems = hasPinnedItem ? items.slice(pinnedIndex + 1) : items;
  const displayedTotal = Number.isFinite(total) ? total : (loading ? items.length : (hasPinnedItem ? upcomingItems.length + 1 : items.length));

  const reorderUpcomingItems = (reorderedUpcoming) => {
    const nextItems = hasPinnedItem ? [...previousItems, pinnedItem, ...reorderedUpcoming] : reorderedUpcoming;
    onMove(nextItems.map((entry) => Number(entry.id)));
  };

  const renderQueueItem = ({ drag, isActive, item }) => (
    <ScaleDecorator>
      <QueueItem
        colors={colors}
        drag={drag}
        draggable
        dragging={isActive}
        item={item}
        onRemove={onRemove}
        onSelect={onSelect}
        styles={styles}
      />
    </ScaleDecorator>
  );

  return (
    <View style={styles.queueContent}>
      <View style={styles.queueHeader}>
        <View>
          <Text style={styles.queueTitle}>Queue</Text>
          <Text style={styles.queueSubtitle}>{displayedTotal ? `${displayedTotal} item${displayedTotal === 1 ? "" : "s"} queued` : "No items queued"}</Text>
        </View>
        {items.length > 0 && (
          <Pressable accessibilityLabel="Clear queue" accessibilityRole="button" onPress={onClear} style={styles.queueClearButton}>
            <Ionicons name="trash" size={15} color={colors.text} />
            <Text style={styles.queueClearText}>Clear</Text>
          </Pressable>
        )}
      </View>

      {error && <Text style={styles.queueError}>{error}</Text>}

      {loading ? (
        <View style={styles.sheetScroll}>
          <QueueSkeleton colors={colors} styles={styles} />
        </View>
      ) : items.length > 0 ? (
        <View style={styles.sheetScroll}>
          <DraggableFlatList
            ListHeaderComponent={(
              <>
                {pinnedItem && (
                  <QueueItem
                    active
                    colors={colors}
                    item={pinnedItem}
                    onRemove={onRemove}
                    onSelect={onSelect}
                    styles={styles}
                  />
                )}
              </>
            )}
            ListFooterComponent={pinnedItem && upcomingItems.length === 0 ? <Text style={styles.queueEmptyNote}>No upcoming items.</Text> : null}
            activationDistance={8}
            autoscrollThreshold={56}
            containerStyle={styles.queueList}
            contentContainerStyle={styles.queueListContent}
            data={upcomingItems}
            keyExtractor={(item) => String(item.id)}
            onDragEnd={({ data }) => reorderUpcomingItems(data)}
            renderItem={renderQueueItem}
            showsVerticalScrollIndicator={false}
          />
        </View>
      ) : (
        <View style={styles.sheetScroll}>
          <Text style={styles.queueEmpty}>Queue is empty.</Text>
        </View>
      )}

      {!loading && items.length > 0 && (
        <Pressable accessibilityLabel="Refresh queue" accessibilityRole="button" onPress={onRefresh} style={styles.queueRefresh}>
          <Ionicons name="refresh" size={15} color={colors.primary} />
          <Text style={styles.queueRefreshText}>Refresh queue</Text>
        </Pressable>
      )}
    </View>
  );
}

function PlayerBottomSheet({
  activeTab,
  artworkUri,
  colors,
  currentMedia,
  error,
  height,
  items,
  loading,
  mediaId,
  offlineLyrics,
  onClear,
  onClose,
  onMove,
  onRefresh,
  onRemove,
  onSelect,
  onTabChange,
  position,
  queueIndex,
  seek,
  sheetInset,
  styles,
  total,
}) {
  const bottomSheetRef = useRef(null);
  const snapPoints = useMemo(() => [height], [height]);
  const renderBackdrop = useCallback(
    (props) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        opacity={0.5}
        pressBehavior="close"
      />
    ),
    []
  );
  const tabIconColor = (tab) => tab === activeTab ? colors.primary : colors.muted;
  const tabTextStyle = (tab) => [styles.sheetTabText, tab === activeTab && styles.sheetTabTextActive];

  useEffect(() => {
    bottomSheetRef.current?.present();
  }, []);

  const closeSheet = useCallback(() => {
    bottomSheetRef.current?.dismiss();
  }, []);

  return (
    <BottomSheetModal
      ref={bottomSheetRef}
      backdropComponent={renderBackdrop}
      backgroundStyle={styles.sheetBackground}
      enableDynamicSizing={false}
      enablePanDownToClose
      handleIndicatorStyle={styles.sheetHandle}
      index={0}
      onDismiss={onClose}
      snapPoints={snapPoints}
    >
      <View style={styles.sheetPanel}>
        <View style={styles.sheetHeader}>
          <View style={styles.sheetTabs}>
            <Pressable
              accessibilityLabel="Show lyrics"
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === "lyrics" }}
              onPress={() => onTabChange("lyrics")}
              style={[styles.sheetTab, activeTab === "lyrics" && styles.sheetTabActive]}
            >
              <Ionicons name="reader" size={17} color={tabIconColor("lyrics")} />
              <Text style={tabTextStyle("lyrics")}>Lyrics</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="Show queue"
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === "queue" }}
              onPress={() => onTabChange("queue")}
              style={[styles.sheetTab, activeTab === "queue" && styles.sheetTabActive]}
            >
              <Ionicons name="list" size={18} color={tabIconColor("queue")} />
              <Text style={tabTextStyle("queue")}>Queue</Text>
            </Pressable>
          </View>
          <QueueActionButton accessibilityLabel="Close player details" colors={colors} icon="close" onPress={closeSheet} styles={styles} />
        </View>

        <View style={[styles.sheetBody, { paddingBottom: sheetInset }]}>
          {activeTab === "lyrics" ? (
            <LyricsView
              artworkUri={artworkUri}
              contentContainerStyle={[styles.sheetLyricsContent, { paddingBottom: sheetInset + spacing.xl }]}
              media={currentMedia}
              mediaId={mediaId}
              offlineLyrics={offlineLyrics}
              onSeek={seek}
              position={position}
              listComponent={BottomSheetFlatList}
              style={styles.sheetLyrics}
            />
          ) : (
            <QueueContent
              colors={colors}
              currentMedia={currentMedia}
              error={error}
              items={items}
              loading={loading}
              onClear={onClear}
              onMove={onMove}
              onRefresh={onRefresh}
              onRemove={onRemove}
              onSelect={onSelect}
              queueIndex={queueIndex}
              styles={styles}
              total={total}
            />
          )}
        </View>
      </View>
    </BottomSheetModal>
  );
}

export function FullPlayer({ navigation }) {
  const player = usePlayer();
  const offline = useOffline();
  const { colors, resolvedMode, shadow } = useTheme();
  const isLight = resolvedMode === "light";
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const isShort = height < 680;
  const styles = useMemo(() => makeStyles(colors, resolvedMode, shadow, isShort), [colors, resolvedMode, shadow, isShort]);
  const [progressWidth, setProgressWidth] = useState(1);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState("lyrics");
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueError, setQueueError] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [subtitleOpen, setSubtitleOpen] = useState(false);
  const [subtitlePrefs, setSubtitlePrefs] = useState({ position: "normal", size: "medium" });
  const [videoSize, setVideoSize] = useState({ width: 16, height: 9 });
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [appFullscreen, setAppFullscreen] = useState(false);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem("dogmedia.subtitle.preferences").then((raw) => {
      if (active && raw) setSubtitlePrefs({ position: "normal", size: "medium", ...JSON.parse(raw) });
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const updateSubtitlePrefs = (patch) => {
    setSubtitlePrefs((current) => {
      const next = { ...current, ...patch };
      AsyncStorage.setItem("dogmedia.subtitle.preferences", JSON.stringify(next)).catch(() => {});
      return next;
    });
  };
  const [subtitleTracks, setSubtitleTracks] = useState([]);
  const [selectedSubtitleId, setSelectedSubtitleId] = useState(null);
  const [subtitleCues, setSubtitleCues] = useState([]);
  const [subtitleSearchMode, setSubtitleSearchMode] = useState(false);
  const [subtitleSearchTitle, setSubtitleSearchTitle] = useState("");
  const [subtitleSearchType, setSubtitleSearchType] = useState("movie");
  const [subtitleSearchSeason, setSubtitleSearchSeason] = useState("");
  const [subtitleSearchEpisode, setSubtitleSearchEpisode] = useState("");
  const [subtitleSearchLanguage, setSubtitleSearchLanguage] = useState("id,en");
  const [subtitleCandidates, setSubtitleCandidates] = useState([]);
  const [subtitleSearchBusy, setSubtitleSearchBusy] = useState(false);
  const [subtitleSearchError, setSubtitleSearchError] = useState("");
  const [shareBusy, setShareBusy] = useState(false);
  const [protectedSource, setProtectedSource] = useState(null);
  const [protectedSourceError, setProtectedSourceError] = useState("");
  const [protectedSourceConflict, setProtectedSourceConflict] = useState(null);
  const media = player.currentMedia;

  useEffect(() => {
    let active = true;
    setSubtitleTracks([]);
    setSelectedSubtitleId(null);
    setSubtitleCues([]);
    setSubtitleSearchMode(false);
    setSubtitleCandidates([]);
    setSubtitleSearchTitle(media?.title || "");
    setSubtitleSearchType(media?.content_kind === "video_episode" ? "tv" : "movie");
    setSubtitleSearchSeason("");
    setSubtitleSearchEpisode("");
    if (!media?.id || !media.mime_type?.startsWith("video/")) return () => { active = false; };
    Promise.all([
      apiJson(`/api/media/${media.id}/subtitles`),
      apiJson(`/api/media/${media.id}/my-subtitles`),
    ]).then(([shared, personal]) => {
      if (active) setSubtitleTracks([...(Array.isArray(shared) ? shared : []), ...(Array.isArray(personal) ? personal : [])]);
    }).catch(() => { if (active) setSubtitleTracks([]); });
    apiJson(`/api/media/${media.id}/subtitle-match`).then((match) => {
      if (!active) return;
      setSubtitleSearchTitle(match.title || media.title || "");
      setSubtitleSearchType(match.type || "movie");
      setSubtitleSearchSeason(match.season ? String(match.season) : "");
      setSubtitleSearchEpisode(match.episode ? String(match.episode) : match.absoluteEpisode ? String(match.absoluteEpisode) : "");
    }).catch(() => {});
    return () => { active = false; };
  }, [media?.id, media?.mime_type]);

  const activeSubtitleCue = subtitleCues.find((cue) => player.position >= cue.start && player.position < cue.end);
  const videoRect = fitVideo(stageSize.width, stageSize.height, videoSize.width, videoSize.height);
  const cueBottom = videoRect ? mobileCueBottom(videoRect.height, subtitlePrefs.position) : 0;

  async function chooseSubtitle(track) {
    setSubtitleOpen(false);
    if (!track) { setSelectedSubtitleId(null); setSubtitleCues([]); return; }
    try {
      let vtt = track.temporary ? track.vtt : null;
      if (!vtt) {
        const response = await api(track.vttUrl);
        if (!response.ok) throw new Error("Could not load subtitle file");
        vtt = await response.text();
      }
      const cues = parseWebVtt(vtt);
      if (!cues.length) throw new Error("This subtitle has no readable cues");
      setSelectedSubtitleId(track.id);
      setSubtitleCues(cues);
    } catch (error) { showAppAlert("Subtitles unavailable", error.message); }
  }

  async function searchMobileSubtitles() {
    setSubtitleSearchBusy(true);
    setSubtitleSearchError("");
    setSubtitleCandidates([]);
    try {
      const params = new URLSearchParams({ title: subtitleSearchTitle.trim(), type: subtitleSearchType, languages: subtitleSearchLanguage.trim() });
      if (subtitleSearchSeason) params.set("season", subtitleSearchSeason);
      if (subtitleSearchEpisode) params.set("episode", subtitleSearchEpisode);
      const data = await apiJson(`/api/media/${media.id}/subtitle-candidates?${params}`);
      setSubtitleCandidates(data.items || []);
      if (!data.items?.length) setSubtitleSearchError("No subtitles found. Try another title or language.");
    } catch (error) { setSubtitleSearchError(error.message || "Subtitle search failed"); }
    finally { setSubtitleSearchBusy(false); }
  }

  async function importMobileSubtitle(candidate) {
    setSubtitleSearchBusy(true);
    setSubtitleSearchError("");
    try {
      const track = await apiJson(`/api/media/${media.id}/subtitle-candidates/import`, {
        method: "POST", body: JSON.stringify({ lookupId: candidate.lookupId }),
      });
      setSubtitleTracks((current) => [...current.filter((item) => item.id !== track.id), track]);
      await chooseSubtitle(track);
    } catch (error) { setSubtitleSearchError(error.message || "Subtitle import failed"); }
    finally { setSubtitleSearchBusy(false); }
  }

  useEffect(() => {
    if (player.controlsLocked) {
      setProtectedSource(null);
      setProtectedSourceConflict(null);
      setProtectedSourceError("");
      return;
    }
    if (!media || media.mime_type?.startsWith("audio/")) {
      setProtectedSource(null);
      setProtectedSourceConflict(null);
      setProtectedSourceError("");
      return;
    }
    if (media.mime_type?.startsWith("video/") && player.paused && !protectedSource) {
      return;
    }
    const protectedQuality = player.quality === "ori" && !media.available_qualities?.includes("ori")
      ? "high"
      : player.quality;
    return requestProtectedSource(media.id, protectedQuality,
      (source) => {
        setProtectedSourceConflict(null);
        setProtectedSource(source);
      },
      (error) => {
        const conflict = conflictFromError(error);
        setProtectedSourceConflict(conflict);
        player.applyObservedConflict?.(conflict);
        setProtectedSourceError(conflictDisplayText(conflict, error.message));
      });
  }, [media?.id, media?.mime_type, player.controlsLocked, player.paused, player.quality]);

  useEffect(() => {
    if (!protectedSource?.leaseRequired) return;
    player.bindProtectedSource?.(protectedSource);
    return () => {
      player.bindProtectedSource?.(null);
      releasePlaybackLease(protectedSource);
    };
  }, [player.bindProtectedSource, protectedSource]);

  useEffect(() => {
    if (protectedSource?.sessionId && protectedSource.sessionId === player.revokedSessionId) {
      setProtectedSource(null);
      setProtectedSourceError("Playback session was released");
    }
  }, [player.revokedSessionId, protectedSource]);

  useEffect(() => {
    if (!protectedSource?.leaseRequired || player.socketStatus === "ready") return;
    let stopped = false;
    const heartbeat = () => {
      heartbeatPlaybackLease(protectedSource).catch((error) => {
        if (stopped) return;
        const conflict = conflictFromError(error);
        setProtectedSourceConflict(conflict);
        player.applyObservedConflict?.(conflict);
        setProtectedSourceError(conflictDisplayText(conflict, error.message || "Playback is active on another device"));
        setProtectedSource(null);
        player.pause?.();
      });
    };
    const interval = setInterval(heartbeat, 5_000);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [player.pause, player.socketStatus, protectedSource]);

  useEffect(() => {
    const unsubscribe = navigation?.addListener?.("beforeRemove", () => {
      if (media?.mime_type && !media.mime_type.startsWith("audio/")) {
        player.pause?.();
      }
    });
    return unsubscribe;
  }, [media?.mime_type, navigation, player]);

  const closePlayer = () => {
    if (media?.mime_type && !media.mime_type.startsWith("audio/")) {
      player.pause?.();
    }
    if (navigation.canGoBack?.()) {
      navigation.goBack();
      return;
    }
    navigation.navigate("Tabs", { screen: "Home" });
  };

  const refreshQueuePanel = () => {
    setQueueLoading(true);
    setQueueError("");
    return player.refreshQueue()
      .catch((error) => setQueueError(error.message || "Queue update failed"))
      .finally(() => setQueueLoading(false));
  };

  const openSheet = (tab) => {
    setSheetTab(tab);
    setSheetOpen(true);
    if (tab === "queue") refreshQueuePanel();
  };

  const changeSheetTab = (tab) => {
    setSheetTab(tab);
    if (tab === "queue") refreshQueuePanel();
  };

  const runQueueOperation = (operation, { closeOnSuccess = false } = {}) => {
    setQueueError("");
    return Promise.resolve(operation)
      .then(() => {
        if (closeOnSuccess) setSheetOpen(false);
      })
      .catch((error) => setQueueError(error.message || "Queue update failed"));
  };

  const shareMusicClip = async () => {
    if (!media || shareBusy || !offline.isConnected) return;
    setShareBusy(true);
    try {
      const clipDuration = Number(player.duration || media.duration || 0);
      const clipStart = Math.min(Math.max(0, Number(player.position) || 0), Math.max(0, clipDuration - 10));
      const data = await apiJson("/api/music-shares", {
        method: "POST",
        body: JSON.stringify({ mediaIds: [Number(media.id)], expiresInDays: 1, clipStarts: [clipStart] }),
      });
      const url = publicShareUrl(data.sharePath);
      showAppAlert(
        "Preparing the music clip",
        `The server is rendering a downloadable 10-second video from ${formatDuration(clipStart)}. Seek to another moment before sharing to choose a different start.`,
        [
          { text: "Later", style: "cancel" },
          { text: "Share link", onPress: () => Share.share({ title: media.title, message: `${media.title}\n${url}`, url }) },
        ]
      );
    } catch (error) {
      showAppAlert("Could not share music", error.message || "Try again when the server is available.");
    } finally {
      setShareBusy(false);
    }
  };

  if (!media) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>Choose media from Home to start playback.</Text>
      </View>
    );
  }

  const isAudio = media.mime_type?.startsWith("audio/");
  const isVideo = media.mime_type?.startsWith("video/");
  const isImage = media.mime_type?.startsWith("image/");
  const remaining = Math.max((player.duration || media.duration || 0) - player.position, 0);
  const isLiked = player.isLiked(media.id);
  const muted = player.muted || player.volume <= 0;
  const coverSize = Math.max(120, Math.min(width - spacing.lg * 4, isShort ? 140 : height < 740 ? 178 : 230));
  const sheetHeight = Math.min(Math.max(height * 0.6, 330), 560);
  const thumbnailUri = offline.resolveThumbnailUri(media.id) || mediaThumbnailUrl(media.id);

  if (!isAudio) {
    return (
      <View style={[styles.visualShell, { paddingTop: appFullscreen ? insets.top : insets.top + spacing.md, paddingBottom: appFullscreen ? insets.bottom : insets.bottom + spacing.lg }]}>
        {!appFullscreen && <View style={styles.visualHeader}>
          <PlayerIconButton
            accessibilityLabel="Close player"
            icon="chevron-down"
            onPress={closePlayer}
            style={styles.visualClose}
          />
          {isVideo && <Pressable accessibilityRole="button" accessibilityLabel="Select subtitles" onPress={() => setSubtitleOpen(true)} style={{ padding: 10, marginLeft: "auto" }}><Ionicons name="logo-closed-captioning" size={23} color={selectedSubtitleId ? colors.primary : colors.white} /></Pressable>}
          {isVideo && selectedSubtitleId && <Pressable accessibilityRole="button" accessibilityLabel="Expand video with subtitles" onPress={() => setAppFullscreen(true)} style={{ padding: 10 }}><Ionicons name="expand-outline" size={23} color={colors.white} /></Pressable>}
          <SettingsButton colors={colors} darkSurface disabled={player.controlsLocked} onPress={() => setSettingsOpen(true)} remainingSeconds={player.sleepTimerRemaining} styles={styles} />
        </View>}
        <View style={styles.visualStage} onLayout={(event) => setStageSize(event.nativeEvent.layout)}>
          {appFullscreen && <Pressable accessibilityRole="button" accessibilityLabel="Exit expanded video" onPress={() => setAppFullscreen(false)} style={{ position: "absolute", top: 12, right: 12, zIndex: 20, padding: 10, backgroundColor: "rgba(0,0,0,.65)", borderRadius: 30 }}><Ionicons name="contract-outline" size={24} color={colors.white} /></Pressable>}
          {(protectedSourceConflict || protectedSourceError || player.playbackAccessError || player.playbackConflict || player.controlsLocked) && (
            <View style={styles.exclusiveSessionNotice}>
              <Text style={{ color: colors.white, textAlign: "center" }}>
                {protectedSourceConflict
                  ? conflictDisplayText(protectedSourceConflict, protectedSourceError)
                  : (protectedSourceError || player.playbackAccessError || conflictDisplayText(player.playbackConflict, "Playback is active on another device"))}
              </Text>
              {player.canTakeOverPlayback && (player.playbackConflict || protectedSourceConflict) && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => player.takeOverExclusiveSession().catch(() => {})}
                  style={styles.takeoverButton}
                >
                  <Text style={styles.takeoverButtonText}>Play here</Text>
                </Pressable>
              )}
            </View>
          )}
          {isVideo && protectedSource && (
            <VideoSurface
              key={`${media.id}-${player.quality}`}
              playerState={player}
              source={protectedSource}
              shouldPlay={!player.paused && !player.controlsLocked}
              subtitleSelected={Boolean(selectedSubtitleId)}
              onVideoSize={setVideoSize}
              videoStyle={{ width: videoRect?.width || "100%", height: videoRect?.height, aspectRatio: videoRect ? undefined : 16 / 9, alignSelf: "center" }}
              styles={styles}
            />
          )}
          {isVideo && activeSubtitleCue && videoRect && <View pointerEvents="none" style={{ position: "absolute", left: videoRect.left, width: videoRect.width, height: videoRect.height, top: videoRect.top, alignItems: "center", justifyContent: "flex-end", paddingBottom: cueBottom }}><Text style={{ color: "white", backgroundColor: "rgba(0,0,0,.78)", paddingHorizontal: 10, paddingVertical: 5, textAlign: "center", fontSize: subtitlePrefs.size === "small" ? 14 : subtitlePrefs.size === "large" ? 20 : 17, lineHeight: subtitlePrefs.size === "small" ? 20 : subtitlePrefs.size === "large" ? 28 : 24, maxWidth: "86%", borderRadius: 5 }}>{activeSubtitleCue.text}</Text></View>}
          {isImage && protectedSource && <Image cachePolicy="memory-disk" contentFit="contain" source={protectedSource} style={styles.image} />}
          {isVideo && (
            <ResumePrompt
              darkSurface
              iconColor={colors.white}
              onResume={player.applyResumePosition}
              position={player.controlsLocked ? null : player.resumePosition}
              style={styles.visualResumePrompt}
              styles={styles}
            />
          )}
        </View>
        <MediaSettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)} player={player} />
        <Modal visible={subtitleOpen} transparent animationType="fade" onRequestClose={() => setSubtitleOpen(false)}>
          <Pressable onPress={() => setSubtitleOpen(false)} style={{ flex: 1, justifyContent: "center", padding: 22, backgroundColor: "rgba(0,0,0,.7)" }}>
            <Pressable onPress={(event) => event.stopPropagation()} style={{ maxHeight: "70%", padding: 20, borderRadius: 16, backgroundColor: colors.card }}>
              <Text style={{ color: colors.text, fontSize: 18, fontWeight: "700", marginBottom: 12 }}>{subtitleSearchMode ? "Find subtitles" : "Subtitles"}</Text>
              <ScrollView>
              {subtitleSearchMode ? <>
                <TextInput accessibilityLabel="Subtitle title" placeholder="Film or series title" placeholderTextColor={colors.muted} value={subtitleSearchTitle} onChangeText={setSubtitleSearchTitle} style={{ color: colors.text, borderColor: colors.cardBorder, borderWidth: 1, borderRadius: 8, padding: 10, marginBottom: 8 }} />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Pressable onPress={() => setSubtitleSearchType("movie")} style={{ padding: 9 }}><Text style={{ color: subtitleSearchType === "movie" ? colors.primary : colors.text }}>Film</Text></Pressable>
                  <Pressable onPress={() => setSubtitleSearchType("tv")} style={{ padding: 9 }}><Text style={{ color: subtitleSearchType === "tv" ? colors.primary : colors.text }}>Series / anime</Text></Pressable>
                </View>
                <TextInput accessibilityLabel="Subtitle languages" placeholder="Languages: id,en" placeholderTextColor={colors.muted} value={subtitleSearchLanguage} onChangeText={setSubtitleSearchLanguage} style={{ color: colors.text, borderColor: colors.cardBorder, borderWidth: 1, borderRadius: 8, padding: 10, marginBottom: 8 }} />
                {subtitleSearchType === "tv" && <View style={{ flexDirection: "row", gap: 8 }}>
                  <TextInput accessibilityLabel="Season" keyboardType="numeric" placeholder="Season" placeholderTextColor={colors.muted} value={subtitleSearchSeason} onChangeText={setSubtitleSearchSeason} style={{ flex: 1, color: colors.text, borderColor: colors.cardBorder, borderWidth: 1, borderRadius: 8, padding: 10 }} />
                  <TextInput accessibilityLabel="Episode" keyboardType="numeric" placeholder="Episode" placeholderTextColor={colors.muted} value={subtitleSearchEpisode} onChangeText={setSubtitleSearchEpisode} style={{ flex: 1, color: colors.text, borderColor: colors.cardBorder, borderWidth: 1, borderRadius: 8, padding: 10 }} />
                </View>}
                <Pressable disabled={subtitleSearchBusy || !subtitleSearchTitle.trim()} onPress={searchMobileSubtitles} style={{ padding: 12, marginTop: 10, borderRadius: 8, backgroundColor: colors.primary }}><Text style={{ color: colors.white, textAlign: "center", fontWeight: "700" }}>{subtitleSearchBusy ? "Please wait…" : "Search SubDL"}</Text></Pressable>
                {subtitleSearchError && <Text style={{ color: colors.danger, marginTop: 8 }}>{subtitleSearchError}</Text>}
                {subtitleCandidates.map((candidate) => <Pressable key={candidate.lookupId} disabled={subtitleSearchBusy} onPress={() => importMobileSubtitle(candidate)} style={{ paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.cardBorder }}><Text style={{ color: colors.text, fontWeight: "700" }}>{candidate.title}</Text><Text style={{ color: colors.muted }}>{candidate.language?.toUpperCase()} · {candidate.format?.toUpperCase()}{candidate.episode ? ` · E${candidate.episode}` : ""}{candidate.match === "review" ? " · Check episode" : ""}</Text></Pressable>)}
                <Pressable onPress={() => setSubtitleSearchMode(false)} style={{ paddingVertical: 14 }}><Text style={{ color: colors.text }}>Back to subtitle tracks</Text></Pressable>
              </> : <>
                <Pressable onPress={() => chooseSubtitle(null)} style={{ paddingVertical: 12 }}><Text style={{ color: colors.text }}>Off</Text></Pressable>
                {subtitleTracks.map((track) => <Pressable key={String(track.id)} onPress={() => chooseSubtitle(track)} style={{ paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.cardBorder }}><Text numberOfLines={2} style={{ color: track.id === selectedSubtitleId ? colors.primary : colors.text }}>{track.language?.toUpperCase() || "UND"} · {track.title || "Subtitle"}</Text></Pressable>)}
                {!subtitleTracks.length && <Text style={{ color: colors.muted }}>No subtitles available.</Text>}
                <Text style={{ color: colors.muted, marginTop: 16, marginBottom: 6 }}>Posisi</Text>
                <View style={{ flexDirection: "row", gap: 8 }}>{[["normal", "Normal"], ["higher", "Lebih tinggi"]].map(([value, label]) => <Pressable key={value} onPress={() => updateSubtitlePrefs({ position: value })} style={{ padding: 9, borderRadius: 8, backgroundColor: subtitlePrefs.position === value ? colors.primary : colors.cardBorder }}><Text style={{ color: colors.white }}>{label}</Text></Pressable>)}</View>
                <Text style={{ color: colors.muted, marginTop: 14, marginBottom: 6 }}>Ukuran</Text>
                <View style={{ flexDirection: "row", gap: 8 }}>{[["small", "Kecil"], ["medium", "Sedang"], ["large", "Besar"]].map(([value, label]) => <Pressable key={value} onPress={() => updateSubtitlePrefs({ size: value })} style={{ padding: 9, borderRadius: 8, backgroundColor: subtitlePrefs.size === value ? colors.primary : colors.cardBorder }}><Text style={{ color: colors.white }}>{label}</Text></Pressable>)}</View>
                <Pressable onPress={() => setSubtitleSearchMode(true)} style={{ paddingVertical: 14 }}><Text style={{ color: colors.primary, fontWeight: "700" }}>Find subtitles with SubDL</Text></Pressable>
              </>}
              </ScrollView>
            </Pressable>
          </Pressable>
        </Modal>
      </View>
    );
  }

  return (
    <View style={[styles.shell, { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.lg }]}>
      <Image cachePolicy="memory-disk" contentFit="cover" source={protectedMediaSource(thumbnailUri)} style={styles.bg} blurRadius={34} />
      <View style={styles.dim} />
      <View style={styles.header}>
        <PlayerIconButton
          accessibilityLabel="Close player"
          icon="chevron-down"
          iconColor={colors.text}
          onPress={closePlayer}
        />
        <View style={styles.headerCenter}>
          <Text style={styles.headerKicker}>PLAYING FROM LIBRARY</Text>
          <Text numberOfLines={1} style={styles.headerPlaylist}>{getLastFolderName(media)}</Text>
        </View>
        <View style={styles.headerActions}>
          <SettingsButton colors={colors} disabled={player.controlsLocked} onPress={() => setSettingsOpen(true)} remainingSeconds={player.sleepTimerRemaining} styles={styles} />
          <PlayerIconButton
            accessibilityLabel={shareBusy ? "Preparing music clip" : "Share 10 seconds from current position"}
            disabled={!offline.isConnected || shareBusy}
            icon="share-outline"
            iconColor={!offline.isConnected ? colors.subtle : colors.text}
            onPress={shareMusicClip}
          />
        </View>
      </View>

      <View style={styles.mediaZone}>
        <Image cachePolicy="memory-disk" contentFit="cover" source={protectedMediaSource(thumbnailUri)} style={[styles.cover, { width: coverSize, height: coverSize }]} />
      </View>

      <View style={styles.trackInfoRow}>
        <View style={styles.trackInfoText}>
          <Text numberOfLines={1} style={styles.title}>{media.title}</Text>
          <Text numberOfLines={1} style={styles.artist}>{resolveMediaArtist(media)}</Text>
        </View>
        <PlayerIconButton
          accessibilityLabel={isLiked ? "Remove from favorites" : "Add to favorites"}
          active={isLiked}
          disabled={!offline.isConnected}
          icon={isLiked ? "bookmark" : "bookmark-outline"}
          iconColor={!offline.isConnected ? colors.subtle : isLiked ? colors.primary : colors.text}
          onPress={() => player.toggleLike(media)}
          size={24}
          style={styles.heartButton}
        />
      </View>

      <View style={styles.controlZone}>
        <ResumePrompt
          iconColor={colors.text}
          onResume={player.applyResumePosition}
          position={player.controlsLocked ? null : player.resumePosition}
          styles={styles}
        />
        <View style={styles.progressBlock}>
          <Pressable
            disabled={player.controlsLocked}
            style={styles.progressTrack}
            onLayout={(event) => setProgressWidth(event.nativeEvent.layout.width)}
            onPress={(event) => {
              if (player.controlsLocked) return;
              const ratio = Math.max(0, Math.min(1, event.nativeEvent.locationX / Math.max(progressWidth, 1)));
              player.seek(ratio * (player.duration || media.duration || 1));
            }}
          >
            <View style={[styles.progressFill, { width: `${Math.min(100, ((player.position || 0) / Math.max(player.duration || media.duration || 1, 1)) * 100)}%` }]} />
          </Pressable>
          <View style={styles.timeRow}>
            <Text style={styles.time}>{formatDuration(player.position)}</Text>
            <Text style={styles.time}>-{formatDuration(remaining)}</Text>
          </View>
        </View>

        <View style={styles.controls}>
          <PlayerIconButton
            accessibilityLabel={player.shuffleEnabled ? "Disable shuffle" : "Enable shuffle"}
            active={player.shuffleEnabled}
            disabled={player.controlsLocked}
            icon="shuffle"
            iconColor={player.controlsLocked ? colors.subtle : player.shuffleEnabled ? colors.primary : colors.text}
            onPress={player.toggleShuffle}
          />
          <PlayerTransportControls
            player={player}
            playButtonStyle={styles.play}
            playIconColor={isLight ? colors.white : colors.bg}
            playIconSize={isShort ? 24 : 30}
            style={styles.transportControls}
            transportIconColor={colors.text}
            transportIconSize={isShort ? 20 : 24}
          />
          <PlayerIconButton
            accessibilityLabel={player.loopMode === "none" ? "Enable repeat" : `Repeat ${player.loopMode} enabled`}
            active={player.loopMode !== "none"}
            disabled={player.controlsLocked}
            icon={getLoopIcon(player.loopMode)}
            iconColor={player.controlsLocked ? colors.subtle : player.loopMode !== "none" ? colors.primary : colors.text}
            onPress={player.toggleLoop}
          />
        </View>

        <View style={styles.actionRow}>
          <PlayerIconButton
            accessibilityLabel="Open queue"
            active={sheetOpen && sheetTab === "queue"}
            icon="list"
            iconColor={sheetOpen && sheetTab === "queue" ? colors.primary : colors.text}
            onPress={() => openSheet("queue")}
          />
          <PlayerIconButton
            accessibilityLabel="Open lyrics"
            active={sheetOpen && sheetTab === "lyrics"}
            icon="reader"
            iconColor={sheetOpen && sheetTab === "lyrics" ? colors.primary : colors.text}
            onPress={() => openSheet("lyrics")}
          />
          <PlayerIconButton
            accessibilityLabel={muted ? "Unmute" : "Mute"}
            disabled={player.controlsLocked}
            icon={muted ? "volume-mute" : "volume-high"}
            iconColor={colors.text}
            onPress={player.toggleMute}
          />
        </View>

        {(player.controlsLocked || player.playbackConflict) && (
          <View style={styles.spotifyConnectFullPill}>
            <View style={styles.spotifyConnectFullInfo}>
              <Ionicons name="volume-high" size={16} color={colors.primary} />
              <Text numberOfLines={1} style={styles.spotifyConnectFullText}>
                Playing on {player.playbackConflict?.holder?.deviceLabel || "another device"}
              </Text>
            </View>
            {player.canTakeOverPlayback && (
              <Pressable
                accessibilityRole="button"
                onPress={() => player.takeOverExclusiveSession().catch(() => {})}
                style={styles.spotifyConnectFullTakeover}
              >
                <Text style={styles.spotifyConnectFullTakeoverText}>Play here</Text>
              </Pressable>
            )}
          </View>
        )}

        {!isShort && (
          <Pressable
            accessibilityLabel="Open synchronized lyrics"
            accessibilityRole="button"
            onPress={() => openSheet("lyrics")}
            style={styles.lyricsPeekCard}
          >
            <View style={styles.lyricsPeekTop}>
              <Text style={styles.lyricsPeekHeading}>Lyrics</Text>
              <View style={styles.lyricsPeekBadge}>
                <Ionicons color={colors.text} name="expand" size={11} />
                <Text style={styles.lyricsPeekBadgeText}>MORE</Text>
              </View>
            </View>
            <Text numberOfLines={2} style={styles.lyricsPeekSnippet}>
              Tap to view synchronized lyrics and sing along
            </Text>
          </Pressable>
        )}
      </View>

      {sheetOpen && (
        <PlayerBottomSheet
          activeTab={sheetTab}
          artworkUri={thumbnailUri}
          colors={colors}
          currentMedia={media}
          error={queueError}
          height={sheetHeight}
          items={player.queueItems}
          loading={queueLoading}
          onClear={() => runQueueOperation(player.clearQueue())}
          onClose={() => setSheetOpen(false)}
          onMove={(ids) => runQueueOperation(player.reorderQueue(ids))}
          onRefresh={refreshQueuePanel}
          onRemove={(id) => runQueueOperation(player.removeFromQueue(id))}
          onSelect={(item) => runQueueOperation(player.selectQueueItem(item), { closeOnSuccess: true })}
          onTabChange={changeSheetTab}
          mediaId={media.id}
          offlineLyrics={offline.getOfflineLyrics(media.id)}
          position={player.position}
          queueIndex={player.queueIndex}
          seek={player.seek}
          sheetInset={insets.bottom + spacing.lg}
          styles={styles}
          total={player.queueTotal}
        />
      )}
      <MediaSettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)} player={player} />
    </View>
  );
}

const makeStyles = (colors, resolvedMode, shadow, isShort) => {
  const isLight = resolvedMode === "light";

  return StyleSheet.create({
  shell: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: isShort ? spacing.md : spacing.lg,
    gap: isShort ? spacing.sm : spacing.md,
  },
  bg: {
    ...StyleSheet.absoluteFillObject,
    opacity: isLight ? 0.22 : 0.52,
  },
  dim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: isLight ? alpha(colors.bg, 0.78) : "rgba(0,0,0,0.58)",
  },
  header: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    zIndex: 10,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  headerCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  headerKicker: {
    color: colors.muted,
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },
  headerPlaylist: {
    color: colors.text,
    fontSize: 12,
    fontWeight: "800",
  },
  mediaZone: {
    alignItems: "center",
    justifyContent: "center",
  },
  cover: {
    borderRadius: radii.md,
    marginBottom: isShort ? 2 : spacing.xs,
    ...shadow.soft,
  },
  trackInfoRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingHorizontal: spacing.xs,
  },
  trackInfoText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    color: colors.text,
    fontSize: isShort ? 20 : 25,
    lineHeight: isShort ? 24 : 29,
    fontWeight: "900",
  },
  artist: {
    color: colors.muted,
    fontSize: isShort ? 13 : 15,
    fontWeight: "700",
  },
  heartButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 22,
    backgroundColor: "transparent",
  },
  lyricsPeekCard: {
    padding: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: alpha(colors.card, isLight ? 0.9 : 0.6),
    borderWidth: 1,
    borderColor: colors.cardBorder,
    gap: spacing.xs,
    ...shadow.soft,
  },
  lyricsPeekTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  lyricsPeekHeading: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "900",
  },
  lyricsPeekBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: colors.cardSoft,
  },
  lyricsPeekBadgeText: {
    color: colors.text,
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
  lyricsPeekSnippet: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 16,
  },
  progressBlock: {
    gap: spacing.sm,
  },
  resumePrompt: {
    alignSelf: "center",
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: alpha(colors.text, 0.1),
  },
  resumeText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "700",
  },
  resumePromptDark: {
    backgroundColor: "rgba(0,0,0,0.72)",
  },
  resumeTextDark: {
    color: colors.white,
  },
  progressTrack: {
    height: 5,
    borderRadius: 999,
    backgroundColor: alpha(colors.text, isLight ? 0.14 : 0.24),
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: isLight ? colors.primary : colors.white,
  },
  timeRow: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  time: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: "800",
  },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
  },
  play: {
    width: isShort ? 58 : 68,
    height: isShort ? 58 : 68,
    borderRadius: isShort ? 29 : 34,
    backgroundColor: colors.text,
  },
  transportControls: {
    gap: spacing.sm,
  },
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: spacing.sm,
  },
  spotifyConnectFullPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: alpha(colors.primary, 0.12),
    borderWidth: 1,
    borderColor: alpha(colors.primary, 0.35),
    borderRadius: radii.full,
    marginTop: spacing.sm,
    width: "100%",
  },
  spotifyConnectFullInfo: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    flex: 1,
    minWidth: 0,
  },
  spotifyConnectFullText: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: "750",
  },
  spotifyConnectFullTakeover: {
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: radii.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    backgroundColor: alpha(colors.primary, 0.2),
  },
  spotifyConnectFullTakeoverText: {
    color: colors.text,
    fontSize: 11,
    fontWeight: "800",
  },
  settingsButton: {
    minWidth: 42,
    height: 42,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xs,
    borderRadius: 21,
    backgroundColor: alpha(colors.text, 0.1),
  },
  settingsButtonDark: {
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  settingsBadge: {
    position: "absolute",
    top: -4,
    right: -8,
    overflow: "hidden",
    color: colors.white,
    backgroundColor: colors.primary,
    borderRadius: radii.full,
    paddingHorizontal: 4,
    fontSize: 9,
    fontWeight: "900",
  },
  controlZone: {
    gap: spacing.md,
  },
  sheetBackground: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
  },
  sheetPanel: {
    flex: 1,
    minHeight: 0,
    backgroundColor: colors.bg,
  },
  sheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 999,
    backgroundColor: colors.cardSoft,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: alpha(colors.text, 0.08),
  },
  sheetTabs: {
    flex: 1,
    flexDirection: "row",
    gap: spacing.sm,
  },
  sheetTab: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
  },
  sheetTabActive: {
    backgroundColor: alpha(colors.primary, 0.18),
  },
  sheetTabText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: "900",
  },
  sheetTabTextActive: {
    color: colors.primary,
  },
  sheetBody: {
    flex: 1,
    minHeight: 0,
  },
  sheetScroll: {
    flex: 1,
    minHeight: 0,
  },
  sheetLyrics: {
    flex: 1,
    minHeight: 0,
    paddingHorizontal: spacing.md,
  },
  sheetLyricsContent: {
    paddingTop: spacing.xl,
    paddingBottom: spacing.xxl,
  },
  queueContent: {
    flex: 1,
    minHeight: 0,
  },
  queueHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: alpha(colors.text, 0.08),
  },
  queueTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: "900",
  },
  queueSubtitle: {
    marginTop: 2,
    color: colors.muted,
    fontSize: 12,
    fontWeight: "700",
  },
  queueClearButton: {
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
  },
  queueClearText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: "900",
  },
  queueError: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.warningBg,
    color: colors.warningText,
    fontSize: 12,
    fontWeight: "800",
  },
  queueListContent: {
    padding: spacing.sm,
    gap: spacing.sm,
  },
  queueList: {
    flex: 1,
    minHeight: 0,
  },
  queueItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: "transparent",
    borderRadius: radii.md,
    backgroundColor: colors.surface,
  },
  queueItemActive: {
    borderColor: colors.primary,
    backgroundColor: alpha(colors.primary, 0.14),
  },
  queueItemDragging: {
    borderColor: colors.primary,
    backgroundColor: alpha(colors.primary, 0.2),
    ...shadow.dragging,
  },
  queueIcon: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.sm,
    backgroundColor: colors.cardSoft,
  },
  queueSelect: {
    flex: 1,
    minWidth: 0,
  },
  queueItemTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "900",
  },
  queueItemMeta: {
    marginTop: 2,
    color: colors.muted,
    fontSize: 11,
    fontWeight: "700",
  },
  queueDuration: {
    minWidth: 38,
    color: colors.muted,
    fontSize: 11,
    fontWeight: "800",
    textAlign: "right",
  },
  queueDragHandle: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.sm,
    backgroundColor: colors.cardSoft,
  },
  queueActionButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.sm,
    backgroundColor: colors.cardSoft,
  },
  queueActionDisabled: {
    opacity: 0.35,
  },
  queueEmpty: {
    padding: spacing.lg,
    color: colors.muted,
    fontWeight: "800",
    textAlign: "center",
  },
  queueEmptyNote: {
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.sm,
    color: colors.muted,
    fontSize: 12,
    fontWeight: "800",
  },
  queueRefresh: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    padding: spacing.md,
    borderTopWidth: 1,
    borderTopColor: alpha(colors.text, 0.08),
  },
  queueRefreshText: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: "900",
  },
  queueSkeleton: {
    gap: spacing.sm,
    padding: spacing.sm,
  },
  queueSkeletonRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
  },
  queueSkeletonIcon: {
    width: 32,
    height: 32,
    borderRadius: radii.sm,
    backgroundColor: colors.cardSoft,
  },
  queueSkeletonCopy: {
    flex: 1,
    gap: spacing.xs,
  },
  queueSkeletonTitle: {
    width: "72%",
    height: 10,
    borderRadius: 999,
    backgroundColor: colors.cardSoft,
  },
  queueSkeletonMeta: {
    width: "48%",
    height: 8,
    borderRadius: 999,
    backgroundColor: colors.cardSoft,
  },
  visualShell: {
    flex: 1,
    backgroundColor: colors.black,
    paddingHorizontal: spacing.lg,
  },
  visualHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    zIndex: 10,
  },
  visualClose: {
    zIndex: 10,
  },
  visualStage: {
    flex: 1,
    justifyContent: "center",
  },
  exclusiveSessionNotice: {
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  takeoverButton: {
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 999,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: alpha(colors.primary, 0.18),
  },
  takeoverButtonText: {
    color: colors.white,
    fontSize: 13,
    fontWeight: "800",
  },
  visualResumePrompt: {
    position: "absolute",
    bottom: spacing.lg,
    left: spacing.lg,
    right: spacing.lg,
  },
  video: {
    width: "100%",
  },
  image: {
    width: "100%",
    height: "82%",
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bg,
    padding: spacing.xl,
  },
  emptyText: {
    color: colors.muted,
    fontWeight: "900",
    textAlign: "center",
  },
  });
};
