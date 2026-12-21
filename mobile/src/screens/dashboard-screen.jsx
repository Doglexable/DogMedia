import { showAppAlert } from "../components/app-alert";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { apiJson, mediaThumbnailUrl, protectedMediaSource } from "../api";
import { CategoryChips } from "../components/category-chips";
import { MediaCard } from "../components/media-card";
import { QuickAccessGrid } from "../components/quick-access-grid";
import { MINI_PLAYER_CLEARANCE, MiniPlayer } from "../components/mini-player";
import { usePlayerLibrary } from "../context/player-context";
import { alpha, radii, spacing, useTheme } from "../theme";
import { getPlaybackErrorPresentation } from "../utils/playback-errors";
import { filterDisplayCategories, getBrowseSectionTitle } from "../utils/categories";
import { createDashboardPaginationGate } from "../utils/dashboard-pagination";
import { createLatestSummaryLoader } from "../utils/dashboard-summary";

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const mediaKeyExtractor = (item) => String(item.id);
const BROWSE_TYPES = ["all", "audio", "video", "photo"];
const BROWSE_TYPE_LABELS = { all: "All", audio: "Music", video: "Video", photo: "Photos" };

function orderMediaByIds(ids = [], byId, fallbackItems, limit = 12) {
  const seen = new Set();
  const ordered = [];

  for (const id of ids) {
    const item = byId.get(Number(id));
    if (!item || seen.has(Number(item.id))) continue;
    seen.add(Number(item.id));
    ordered.push(item);
    if (ordered.length >= limit) return ordered;
  }

  for (const item of fallbackItems) {
    if (!item || seen.has(Number(item.id))) continue;
    seen.add(Number(item.id));
    ordered.push(item);
    if (ordered.length >= limit) return ordered;
  }

  return ordered;
}

function Featured({ colors, item, onPlay, styles }) {
  if (!item) return null;
  const description = item.description?.trim();

  return (
    <Pressable
      accessibilityLabel="Play featured media"
      accessibilityRole="button"
      onPress={() => onPlay(item)}
      style={styles.featured}
    >
      <View style={styles.featuredCopy}>
        <Text style={styles.featuredLabel}>Featured</Text>
        <Text numberOfLines={2} style={styles.featuredTitle}>{item.title}</Text>
        {description && <Text numberOfLines={2} style={styles.featuredDescription}>{description}</Text>}
        <View style={styles.featuredAction}>
          <Ionicons color={colors.white} name="play" size={20} />
        </View>
      </View>
      <Image
        cachePolicy="memory-disk"
        contentFit="cover"
        source={protectedMediaSource(mediaThumbnailUrl(item.id))}
        style={styles.featuredImage}
      />
    </Pressable>
  );
}

function BrowseSkeleton({ count = 6, styles, mediaType = "all", columns = 1, width = 0 }) {
  if (mediaType === "video" || mediaType === "photo") {
    const cardWidth = (width - spacing.lg * 2 - spacing.sm * (columns - 1)) / columns;
    return (
      <View style={styles.skeletonVisualGrid}>
        {Array.from({ length: count }, (_, index) => (
          <View key={`skeleton-${index}`} style={[styles.skeletonVisualCard, { width: cardWidth }]}>
            <View style={[styles.skeletonVisualImage, { aspectRatio: mediaType === "video" ? 16 / 9 : 1 }]} />
            {mediaType === "video" && <View style={styles.skeletonVisualTitle} />}
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={styles.skeletonContainer}>
      {Array.from({ length: count }, (_, index) => (
        <View key={`skeleton-${index}`} style={styles.skeletonRow}>
          <View style={styles.skeletonIndex} />
          <View style={styles.skeletonCover} />
          <View style={styles.skeletonCopy}>
            <View style={styles.skeletonTitle} />
            <View style={styles.skeletonMeta} />
          </View>
          <View style={styles.skeletonTime} />
        </View>
      ))}
    </View>
  );
}

export function DashboardScreen({ navigation }) {
  const player = usePlayerLibrary();
  const { colors, shadow } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const isCompact = windowWidth < 380;
  const styles = useMemo(() => makeStyles(colors, shadow, isCompact), [colors, shadow, isCompact]);
  const [media, setMedia] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [mediaType, setMediaType] = useState("all");
  const [summary, setSummary] = useState(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [nextCursor, setNextCursor] = useState(null);
  const [mediaLoading, setMediaLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState("");
  const paginationGateRef = useRef(createDashboardPaginationGate());
  const summaryLoaderRef = useRef(createLatestSummaryLoader({
    fetchSummary: (url, options) => apiJson(url, options),
    applySummary: setSummary,
  }));

  useEffect(() => {
    const gate = paginationGateRef.current;
    const summaryLoader = summaryLoaderRef.current;
    return () => {
      gate.invalidate();
      summaryLoader.invalidate();
    };
  }, []);

  const greeting = useMemo(() => getGreeting(), []);

  useEffect(() => {
    let active = true;
    apiJson("/api/categories")
      .then((data) => {
        if (!active) return;
        setCategories(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!active) return;
        setCategories([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const displayCategories = useMemo(
    () => filterDisplayCategories(categories),
    [categories]
  );

  const handleSelectCategory = useCallback((id) => {
    setSelectedCategory(id);
    setSearch("");
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const loadMedia = useCallback((signal) => {
    const gate = paginationGateRef.current;
    const { generation } = gate.startGeneration();
    const params = new URLSearchParams({ limit: "50", view: "all" });
    if (selectedCategory) params.set("category_id", String(selectedCategory));
    if (debouncedSearch) params.set("q", debouncedSearch);
    if (mediaType !== "all") params.set("type", mediaType);
    setLoadingMore(false);
    setMediaLoading(true);
    setMedia([]);
    setNextCursor(null);
    return apiJson(`/api/media/browse?${params.toString()}`, { signal })
      .then((data) => {
        if (!gate.isGenerationCurrent(generation)) return;
        setMedia(Array.isArray(data.items) ? data.items : []);
        setNextCursor(data.nextCursor || null);
      })
      .catch((error) => {
        if (error?.name === "AbortError") return;
        if (!gate.isGenerationCurrent(generation)) return;
        setMedia([]);
        setNotice("Could not load media.");
      })
      .finally(() => {
        if (gate.isGenerationCurrent(generation)) {
          setMediaLoading(false);
        }
      });
  }, [debouncedSearch, mediaType, selectedCategory]);

  const loadMore = useCallback(() => {
    if (!nextCursor) return;
    const gate = paginationGateRef.current;
    const ticket = gate.startPage();
    if (!ticket) return;
    const params = new URLSearchParams({ limit: "50", view: "all", cursor: nextCursor });
    if (selectedCategory) params.set("category_id", String(selectedCategory));
    if (debouncedSearch) params.set("q", debouncedSearch);
    if (mediaType !== "all") params.set("type", mediaType);
    setLoadingMore(true);
    apiJson(`/api/media/browse?${params.toString()}`)
      .then((data) => {
        if (!gate.isPageCurrent(ticket)) return;
        setMedia((current) => {
          const seen = new Set(current.map((item) => Number(item.id)));
          return [...current, ...(data.items || []).filter((item) => !seen.has(Number(item.id)))];
        });
        setNextCursor(data.nextCursor || null);
      })
      .catch(() => {
        if (gate.isPageCurrent(ticket)) setNotice("Could not load more media.");
      })
      .finally(() => {
        const stillPaging = gate.finishPage(ticket);
        setLoadingMore(stillPaging);
      });
  }, [debouncedSearch, mediaType, nextCursor, selectedCategory]);

  const loadSummary = useCallback((signal) => {
    const params = new URLSearchParams({ view: "all" });
    if (selectedCategory) params.set("category_id", String(selectedCategory));
    return summaryLoaderRef.current.load(`/api/playback/dashboard?${params.toString()}`, signal);
  }, [selectedCategory]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    loadMedia(controller.signal);
    loadSummary(controller.signal);
    return () => {
      controller.abort();
      summaryLoaderRef.current.invalidate();
    };
  }, [loadMedia, loadSummary]);

  const visibleMedia = media;
  const visualLayout = mediaType === "video" || mediaType === "photo";
  const gridColumns = visualLayout ? (windowWidth >= 680 ? 3 : 2) : 1;
  const gridCardStyle = useMemo(
    () => [styles.browseGridCard, { width: (windowWidth - spacing.lg * 2 - spacing.sm * (gridColumns - 1)) / gridColumns }],
    [gridColumns, styles.browseGridCard, windowWidth],
  );

  const browseTitle = useMemo(
    () => getBrowseSectionTitle({
      categories,
      debouncedSearch,
      mediaCount: visibleMedia.length,
      selectedId: selectedCategory,
    }),
    [categories, debouncedSearch, selectedCategory, visibleMedia.length]
  );

  const byId = useMemo(() => {
    const result = new Map(visibleMedia.map((item) => [Number(item.id), item]));
    for (const item of summary?.media || []) if (!result.has(Number(item.id))) result.set(Number(item.id), item);
    return result;
  }, [summary, visibleMedia]);

  const featured = byId.get(Number(summary?.featuredId)) || visibleMedia[0] || null;
  const recentlyPlayedIds = summary?.rows?.find((row) => row.key === "recently-played")?.mediaIds;
  const quickAccess = orderMediaByIds(recentlyPlayedIds || summary?.quickAccessIds, byId, visibleMedia, 8);

  const play = useCallback((item) => {
    player.playMedia(item, selectedCategory)
      .then(() => (navigation.getParent?.() || navigation).navigate("Player"))
      .catch((error) => {
        const presentation = getPlaybackErrorPresentation(error);
        showAppAlert(
          presentation.title,
          presentation.message,
          [{
            text: presentation.actionLabel,
            onPress: presentation.route ? () => navigation.navigate(presentation.route) : undefined,
          }],
          presentation.route ? { cancelable: false } : undefined
        );
      });
  }, [navigation, player.playMedia, selectedCategory]);

  const toggleLike = useCallback((item) => player.toggleLike(item).catch(() => setNotice("Could not update favorites.")), [player.toggleLike]);

  const handleFavoriteCategory = useCallback((category) => {
    if (!category?.id) return;
    player.favoriteFolder?.(category.id)
      .then((res) => {
        const count = res?.addedCount ?? 0;
        const total = res?.totalCount ?? 0;
        if (count > 0) {
          setNotice(`${count} track${count === 1 ? "" : "s"} from "${category.name}" added to favorites.`);
        } else if (total === 0) {
          setNotice(`No playable tracks found in "${category.name}".`);
        } else {
          setNotice(`All tracks from "${category.name}" are already in favorites.`);
        }
      })
      .catch((err) => {
        setNotice(err?.message || "Could not favorite folder.");
      });
  }, [player]);

  const handleCategoryLongPress = useCallback((category) => {
    showAppAlert(
      category.name,
      "What would you like to do with this folder?",
      [
        {
          text: `Favorite "${category.name}"`,
          onPress: () => handleFavoriteCategory(category),
        },
        { text: "Cancel", style: "cancel" },
      ]
    );
  }, [handleFavoriteCategory]);

  const currentMediaId = player.currentMedia?.id;
  const isPaused = player.paused;
  const renderMediaRow = useCallback(({ index, item }) => {
    const isCurrent = Number(currentMediaId) === Number(item.id);
    return (
      <View style={visualLayout ? gridCardStyle : styles.browseRowCard}>
        <MediaCard
          index={index + 1}
          isCurrent={isCurrent}
          isPaused={isCurrent && isPaused}
          item={item}
          layout={visualLayout ? mediaType : "row"}
          liked={player.likedIds.has(Number(item.id))}
          onPlayNext={player.playNext}
          onPress={play}
          onQueue={player.addToQueue}
          onToggleLike={toggleLike}
        />
      </View>
    );
  }, [currentMediaId, isPaused, play, player.addToQueue, player.likedIds, player.playNext, styles.browseRowCard, gridCardStyle, toggleLike, visualLayout, mediaType]);

  return (
    <View style={styles.screen}>
      <FlatList
        key={`${mediaType}-${gridColumns}`}
        contentContainerStyle={styles.content}
        data={visibleMedia}
        numColumns={gridColumns}
        columnWrapperStyle={visualLayout ? styles.browseGridRow : undefined}
        initialNumToRender={6}
        keyExtractor={mediaKeyExtractor}
        maxToRenderPerBatch={4}
        onEndReached={loadMore}
        onEndReachedThreshold={0.6}
        showsVerticalScrollIndicator={false}
        windowSize={7}
        updateCellsBatchingPeriod={60}
        renderItem={renderMediaRow}
        ListHeaderComponent={
          <View style={styles.headerContainer}>
            {/* Spotify-style Header Top Group (Greeting, Search, Pills) */}
            <View style={styles.headerTop}>
              <View style={styles.header}>
                <View style={styles.greetingRow}>
                  <Text style={styles.greeting}>{greeting}</Text>
                  <Text style={styles.kicker}>Dogmedia</Text>
                </View>
                <Text style={styles.subhead}>
                  {visibleMedia.length}{nextCursor ? "+" : ""} item{visibleMedia.length === 1 ? "" : "s"} ready
                </Text>
              </View>

              {/* Spotify Search Bar */}
              <View style={styles.searchWrapper}>
                <Ionicons color={colors.muted} name="search" size={18} style={styles.searchIcon} />
                <TextInput
                  onChangeText={setSearch}
                  placeholder="Search tracks, artists, media..."
                  placeholderTextColor={colors.subtle}
                  style={styles.search}
                  value={search}
                />
                {search.length > 0 && (
                  <Pressable
                    accessibilityLabel="Clear search"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => setSearch("")}
                    style={styles.clearSearch}
                  >
                    <Ionicons color={colors.muted} name="close-circle" size={18} />
                  </Pressable>
                )}
              </View>

              {/* Category Filter Chips */}
              {displayCategories.length > 0 && (
                <CategoryChips
                  categories={displayCategories}
                  selectedId={selectedCategory}
                  onSelect={handleSelectCategory}
                  onLongPress={handleCategoryLongPress}
                />
              )}
            </View>

            {/* Auto-dismissing Banner Notice */}
            {notice ? (
              <View style={styles.noticeContainer}>
                <Text style={styles.noticeText}>{notice}</Text>
                <Pressable hitSlop={8} onPress={() => setNotice("")}>
                  <Ionicons color={colors.warningText} name="close" size={16} />
                </Pressable>
              </View>
            ) : null}

            {/* Spotify 2-Column Quick Access Grid */}
            {mediaType === "all" && !debouncedSearch && quickAccess.length > 0 && (
              <View style={styles.section}>
                <QuickAccessGrid
                  currentMediaId={currentMediaId}
                  isPaused={isPaused}
                  items={quickAccess}
                  onPlay={play}
                />
              </View>
            )}

            {/* Featured Spotlight Card */}
            {mediaType === "all" && !debouncedSearch && featured && (
              <Featured colors={colors} item={featured} onPlay={play} styles={styles} />
            )}

            {/* Browse Section Header & Track List Header */}
            {(
              <View style={styles.browseSectionHeader}>
                <View style={styles.browseHeader}>
                  <Text style={styles.sectionTitle}>{browseTitle}</Text>
                  <Pressable
                    accessibilityLabel={`Media type: ${BROWSE_TYPE_LABELS[mediaType]}. Tap to change`}
                    accessibilityRole="button"
                    onPress={() => setMediaType(BROWSE_TYPES[(BROWSE_TYPES.indexOf(mediaType) + 1) % BROWSE_TYPES.length])}
                    style={styles.browseTypeButton}
                  >
                    <Ionicons color={colors.primary} name="swap-horizontal" size={15} />
                    <Text style={styles.browseTypeLabel}>{BROWSE_TYPE_LABELS[mediaType]}</Text>
                  </Pressable>
                </View>
                {selectedCategory && (mediaType === "all" || mediaType === "audio") ? (
                  <View style={styles.folderActionRow}>
                    <Pressable
                      accessibilityLabel="Favorite all tracks in folder"
                      accessibilityRole="button"
                      onPress={() => {
                        const cat = categories.find((c) => String(c.id) === String(selectedCategory));
                        if (cat) handleFavoriteCategory(cat);
                      }}
                      style={styles.favoriteFolderButton}
                    >
                      <Ionicons color={colors.primary} name="heart" size={14} />
                      <Text style={styles.favoriteFolderText}>Favorite folder</Text>
                    </Pressable>
                  </View>
                ) : null}

                {/* Web-aligned Track List Column Header */}
                {!visualLayout && <View style={styles.trackListHeader}>
                  <Text style={styles.trackListColIndex}>#</Text>
                  <Text style={styles.trackListColTitle}>TITLE</Text>
                  <Ionicons color={colors.muted} name="time-outline" size={14} style={styles.trackListColDuration} />
                </View>}
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          mediaLoading ? (
            <BrowseSkeleton count={6} styles={styles} mediaType={mediaType} columns={gridColumns} width={windowWidth} />
          ) : debouncedSearch ? (
            <View style={styles.emptyContainer}>
              <Ionicons color={colors.subtle} name="search-outline" size={44} />
              <Text style={styles.emptyTitle}>No media matches “{search.trim()}”</Text>
              <Pressable
                accessibilityLabel="Clear search"
                accessibilityRole="button"
                onPress={() => setSearch("")}
                style={styles.clearSearchButton}
              >
                <Text style={styles.clearSearchButtonText}>Clear search</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.emptyContainer}>
              <Ionicons color={colors.subtle} name="folder-open-outline" size={44} />
              <Text style={styles.emptyTitle}>
                No media yet in this category.
              </Text>
            </View>
          )
        }
        ListFooterComponent={loadingMore ? <Text style={styles.loadingMore}>Loading more media…</Text> : null}
      />
      <MiniPlayer navigation={navigation} />
    </View>
  );
}

const makeStyles = (colors, shadow, isCompact) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    content: {
      paddingTop: 54,
      paddingHorizontal: spacing.lg,
      paddingBottom: MINI_PLAYER_CLEARANCE,
    },
    headerContainer: {
      gap: spacing.xl,
    },
    headerTop: {
      gap: spacing.md,
    },
    header: {
      gap: spacing.xs,
    },
    greetingRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    greeting: {
      color: colors.text,
      fontSize: isCompact ? 24 : 28,
      fontWeight: "900",
      letterSpacing: -0.4,
    },
    kicker: {
      color: colors.primary,
      fontSize: 11,
      fontWeight: "900",
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    subhead: {
      color: colors.muted,
      fontSize: 13,
      fontWeight: "700",
    },
    searchWrapper: {
      position: "relative",
      flexDirection: "row",
      alignItems: "center",
      borderRadius: radii.full,
      backgroundColor: colors.cardSoft,
      borderWidth: 1,
      borderColor: colors.cardBorder,
      paddingHorizontal: spacing.md,
      minHeight: 46,
    },
    searchIcon: {
      marginRight: spacing.sm,
    },
    search: {
      flex: 1,
      height: 46,
      color: colors.text,
      fontWeight: "700",
      fontSize: 14,
    },
    clearSearch: {
      padding: spacing.xs,
    },
    noticeContainer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      padding: spacing.md,
      borderRadius: radii.md,
      backgroundColor: colors.warningBg,
    },
    noticeText: {
      flex: 1,
      color: colors.warningText,
      fontWeight: "800",
      fontSize: 13,
      marginRight: spacing.sm,
    },
    section: {
      gap: spacing.md,
    },
    sectionTitle: {
      color: colors.text,
      fontSize: 19,
      fontWeight: "900",
      letterSpacing: -0.2,
    },
    featured: {
      flexDirection: "row",
      alignItems: "center",
      gap: isCompact ? spacing.md : spacing.lg,
      minHeight: isCompact ? 160 : 190,
      padding: isCompact ? spacing.md : spacing.lg,
      borderRadius: radii.xl,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.cardBorder,
      ...shadow.soft,
    },
    featuredCopy: {
      flex: 1,
      minWidth: 0,
      gap: spacing.xs,
    },
    featuredLabel: {
      color: colors.primary,
      fontSize: 11,
      fontWeight: "900",
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    featuredTitle: {
      color: colors.text,
      fontSize: isCompact ? 20 : 24,
      lineHeight: isCompact ? 24 : 28,
      fontWeight: "900",
    },
    featuredDescription: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 16,
      fontWeight: "600",
    },
    featuredAction: {
      width: 40,
      height: 40,
      alignSelf: "flex-start",
      alignItems: "center",
      justifyContent: "center",
      marginTop: spacing.xs,
      borderRadius: 20,
      backgroundColor: colors.primary,
      ...shadow.floating,
    },
    featuredImage: {
      width: isCompact ? 92 : 110,
      height: isCompact ? 92 : 110,
      borderRadius: radii.lg,
      backgroundColor: colors.surface,
    },
    browseSectionHeader: {
      gap: spacing.sm,
    },
    browseHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    browseTypeButton: {
      flexDirection: "row", alignItems: "center", gap: spacing.xs,
      minHeight: 38, paddingHorizontal: spacing.sm, borderRadius: radii.full,
      backgroundColor: alpha(colors.primary, 0.12),
    },
    browseTypeLabel: { color: colors.primary, fontSize: 12, fontWeight: "800" },
    folderActionRow: { alignItems: "flex-end" },
    favoriteFolderButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: 5,
      borderRadius: radii.full,
      backgroundColor: alpha(colors.primary, 0.12),
      borderWidth: 1,
      borderColor: alpha(colors.primary, 0.25),
    },
    favoriteFolderText: {
      color: colors.primary,
      fontSize: 12,
      fontWeight: "700",
    },
    trackListHeader: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.xs,
      borderBottomWidth: 1,
      borderBottomColor: alpha(colors.text, 0.08),
      marginBottom: spacing.xs,
    },
    trackListColIndex: {
      width: 22,
      color: colors.muted,
      fontSize: 11,
      fontWeight: "900",
      marginRight: 2,
    },
    trackListColTitle: {
      flex: 1,
      color: colors.muted,
      fontSize: 11,
      fontWeight: "900",
      letterSpacing: 0.8,
    },
    trackListColDuration: {
      marginRight: 48,
    },
    browseRowCard: {
      marginBottom: spacing.xs,
    },
    browseGridRow: {
      gap: spacing.sm,
    },
    browseGridCard: {
      minWidth: 0,
      marginBottom: spacing.md,
    },
    loadingMore: {
      paddingVertical: spacing.lg,
      color: colors.muted,
      textAlign: "center",
      fontWeight: "800",
    },
    emptyContainer: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: spacing.xxl,
      gap: spacing.sm,
    },
    emptyTitle: {
      color: colors.text,
      fontSize: 15,
      fontWeight: "800",
      textAlign: "center",
    },
    clearSearchButton: {
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      borderRadius: radii.full,
      backgroundColor: colors.cardSoft,
      borderWidth: 1,
      borderColor: colors.cardBorder,
      marginTop: spacing.xs,
    },
    clearSearchButtonText: {
      color: colors.primary,
      fontSize: 13,
      fontWeight: "800",
    },
    skeletonContainer: {
      gap: spacing.sm,
      paddingTop: spacing.xs,
    },
    skeletonVisualGrid: {
      flexDirection: "row", flexWrap: "wrap", gap: spacing.sm,
    },
    skeletonVisualCard: {
      overflow: "hidden", borderRadius: radii.md,
      backgroundColor: colors.card, borderWidth: 1, borderColor: colors.cardBorder,
    },
    skeletonVisualImage: {
      backgroundColor: colors.surfaceSoft,
    },
    skeletonVisualTitle: {
      width: "68%", height: 12, margin: spacing.sm,
      borderRadius: radii.sm, backgroundColor: colors.surfaceSoft,
    },
    skeletonRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingVertical: spacing.xs,
      paddingHorizontal: spacing.sm,
    },
    skeletonIndex: {
      width: 18,
      height: 14,
      borderRadius: 4,
      backgroundColor: colors.cardSoft,
    },
    skeletonCover: {
      width: 48,
      height: 48,
      borderRadius: radii.sm,
      backgroundColor: colors.cardSoft,
    },
    skeletonCopy: {
      flex: 1,
      gap: 6,
    },
    skeletonTitle: {
      width: "60%",
      height: 12,
      borderRadius: 4,
      backgroundColor: colors.cardSoft,
    },
    skeletonMeta: {
      width: "40%",
      height: 10,
      borderRadius: 4,
      backgroundColor: colors.cardSoft,
    },
    skeletonTime: {
      width: 32,
      height: 10,
      borderRadius: 4,
      backgroundColor: colors.cardSoft,
    },
  });
