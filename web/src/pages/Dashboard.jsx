import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faList } from "@fortawesome/free-solid-svg-icons/faList";
import { faPause } from "@fortawesome/free-solid-svg-icons/faPause";
import { faPlay } from "@fortawesome/free-solid-svg-icons/faPlay";
import { faPlus } from "@fortawesome/free-solid-svg-icons/faPlus";
import { faFilm } from "@fortawesome/free-solid-svg-icons/faFilm";
import { faShareNodes } from "@fortawesome/free-solid-svg-icons/faShareNodes";
import { useAccess } from "../access-context";
import { api, mediaThumbnailUrl } from "../api";
import { useGlobalPlayerLibrary } from "../components/GlobalPlayer";
import { useLibrary } from "../components/library-shell";
import { MediaSearch } from "../components/dashboard/media-search";
import { MediaTypePills } from "../components/dashboard/media-type-pills";
import { VirtualMediaGrid } from "../components/dashboard/virtual-media-grid";
import {
  NowPlayingFloatingPill,
  NowPlayingPanel,
} from "../components/dashboard/now-playing-panel";
import { formatDuration, getMediaFolderName } from "../components/global-player/player-utils";
import SpotlightCard from "../components/SpotlightCard";
import { MusicReelDialog } from "../components/global-player/music-share-dialog";
import { FavoriteShareDialog } from "../components/favorite-share-dialog";
import { useModalScrollLock } from "../utils/modal-scroll-lock";
import {
  addStoredRecentMediaId,
  buildQuickAccessItems,
  getGreeting,
  getStoredRecentMediaIds,
  shouldShowBrowse,
} from "./dashboard-utils";
import { runViewTransition } from "../utils/view-transitions";
import { createNowPlayingSocket } from "../components/dashboard/now-playing-socket";

function MediaGridSkeleton({ count = 8, mediaType = "all" }) {
  if (mediaType === "video" || mediaType === "photo") {
    return (
      <section className="library-browse-section" role="status" aria-label={`Loading ${mediaType}`} aria-busy="true">
        <div className="library-section-header"><h2>{mediaType === "video" ? "Videos" : "Photos"}</h2></div>
        <div className={`media-visual-skeleton-grid media-visual-skeleton-grid--${mediaType}`}>
          {Array.from({ length: count }, (_, index) => (
            <div key={index} className="media-visual-skeleton-card" aria-hidden="true">
              <div className="media-visual-skeleton-thumb skeleton-shimmer" />
              {mediaType === "video" && <div className="media-visual-skeleton-title skeleton-shimmer" />}
            </div>
          ))}
        </div>
      </section>
    );
  }
  return (
    <section className="library-browse-section" role="status" aria-label="Loading media" aria-busy="true">
      <div className="library-section-header"><h2>Browse</h2></div>
      <div className="media-track-list-shell">
        <div className="media-track-list-header" aria-hidden="true">
          <div className="media-track-header-main">
            <span>#</span><span>Title</span><span className="media-track-folder-heading">Folder</span><span className="media-track-added-heading">Added</span><span />
          </div>
          <span />
        </div>
        <div className="media-track-list-skeleton">
          {Array.from({ length: count }, (_, index) => (
            <div key={index} className="media-track-skeleton" aria-hidden="true">
              <span className="media-track-skeleton-index skeleton-shimmer" />
              <span className="media-track-skeleton-copy">
                <span className="skeleton-shimmer" />
                <span className="skeleton-shimmer" />
              </span>
              <span className="media-track-skeleton-folder skeleton-shimmer" />
              <span className="media-track-skeleton-added skeleton-shimmer" />
              <span className="media-track-skeleton-time skeleton-shimmer" />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function DashboardHomeSkeleton({ showQuickAccess = false }) {
  return (
    <div className="library-home" role="status" aria-label="Loading library" aria-busy="true">
      {showQuickAccess && (
        <section className="quick-access-block" aria-hidden="true">
          <div className="library-section-header">
            <div>
              <span className="skeleton-shimmer inline-block h-3 w-28 rounded" />
              <span className="skeleton-shimmer mt-2 block h-6 w-48 rounded" />
            </div>
          </div>
          <div className="quick-access-section">
            {Array.from({ length: 8 }, (_, index) => (
              <div
                key={index}
                className="quick-access-card skeleton-shimmer"
                style={{
                  height: 56,
                  background: "color-mix(in srgb, var(--card-bg) 80%, var(--bg))",
                  borderRadius: 6,
                }}
              />
            ))}
          </div>
        </section>
      )}
      <div
        className="library-featured library-featured-skeleton skeleton-shimmer"
        style={{
          minHeight: 420,
          borderRadius: 8,
          border: "1px solid color-mix(in srgb, var(--primary) 28%, var(--card-border))",
          background: "color-mix(in srgb, var(--card-bg) 92%, var(--bg))",
        }}
      />
      <MediaGridSkeleton count={6} />
    </div>
  );
}

function getMimeMeta(mime) {
  if (typeof mime !== "string") return { icon: "□", label: "File" };
  if (mime.startsWith("video/")) return { icon: "▶", label: "Video" };
  if (mime.startsWith("audio/")) return { icon: "♪", label: "Audio" };
  if (mime.startsWith("image/")) return { icon: "◧", label: "Photo" };
  return { icon: "□", label: "File" };
}

function mediaCategory(item) {
  return (item?.category_path || item?.category_name)
    ? getMediaFolderName(item)
    : "Library";
}

function EmptyLibraryMark() {
  return (
    <svg className="dashboard-empty-illustration" viewBox="0 0 160 120" role="img" aria-label="Empty folder">
      <path className="dashboard-empty-illustration-shadow" d="M35 103h90c11 0 20-9 20-20V52c0-11-9-20-20-20H84l-9-12H36c-11 0-20 9-20 20v43c0 11 8 20 19 20Z" />
      <path className="dashboard-empty-illustration-folder" d="M23 42c0-8 6-14 14-14h34l10 12h42c8 0 14 6 14 14v32c0 8-6 14-14 14H37c-8 0-14-6-14-14V42Z" />
      <path className="dashboard-empty-illustration-lid" d="M23 46h114v12H23z" />
      <path className="dashboard-empty-illustration-line" d="M54 73h52M66 84h28" />
    </svg>
  );
}

function EmptySearchMark() {
  return (
    <svg className="dashboard-empty-illustration" viewBox="0 0 160 120" role="img" aria-label="No matching media">
      <circle className="dashboard-empty-illustration-folder" cx="70" cy="58" r="32" />
      <path className="dashboard-empty-illustration-line" d="M93 82l25 25M58 54h24M70 42v24" />
      <circle className="dashboard-empty-illustration-dot" cx="116" cy="30" r="8" />
    </svg>
  );
}

function MediaCover({ circular = false, item, priority = false, size = "regular", transitionName }) {
  const [failed, setFailed] = useState(false);
  const meta = getMimeMeta(item?.mime_type);
  const isHero = size === "hero" || priority;
  const thumbnailSrc = mediaThumbnailUrl(item);

  useEffect(() => setFailed(false), [thumbnailSrc]);

  return (
    <span
      className={`library-cover library-cover--${size}${circular ? " library-cover--circle" : ""}`}
      style={{ viewTransitionName: transitionName }}
    >
      {!failed && item?.id ? (
        <img
          src={thumbnailSrc}
          alt=""
          loading={isHero ? "eager" : "lazy"}
          fetchPriority={isHero ? "high" : undefined}
          decoding="async"
          draggable={false}
          onContextMenu={(event) => event.preventDefault()}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="library-cover-fallback">{meta.icon}</span>
      )}
    </span>
  );
}

function MediaContextMenu({ isLiked, item, menu, onAddQueue, onClose, onNotice, onPlayNext, onToggleLike }) {
  useEffect(() => {
    if (!menu) return undefined;
    const closeOnEscape = (event) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const playNext = (event) => {
    onClose();
    onPlayNext?.(item, event.currentTarget)
      ?.then(() => onNotice?.(`“${item.title}” will play next.`))
      ?.catch((error) => onNotice?.(error.message));
  };

  const addToQueue = (event) => {
    onClose();
    onAddQueue?.(item, event.currentTarget)
      ?.then(() => onNotice?.(`“${item.title}” is in the queue.`))
      ?.catch((error) => onNotice?.(error.message));
  };

  const toggleFavorite = (event) => {
    onClose();
    onToggleLike?.(item, event.currentTarget)
      ?.then((liked) => onNotice?.(`“${item.title}” ${liked ? "was added to" : "was removed from"} favorites.`))
      ?.catch((error) => onNotice?.(error.message));
  };

  return createPortal(
    <>
      <div
        className="media-track-menu-backdrop"
        aria-hidden="true"
        onClick={onClose}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
      <div
        role="menu"
        onContextMenu={(event) => event.preventDefault()}
        onClick={(event) => event.stopPropagation()}
        style={{
          position: "fixed",
          left: menu.x,
          top: menu.y,
          zIndex: 500,
          minWidth: 170,
          padding: 6,
          border: "1px solid var(--card-border)",
          borderRadius: 8,
          background: "var(--surface-solid)",
          boxShadow: "var(--shadow-lift)",
        }}
      >
        <button type="button" role="menuitem" onClick={playNext} style={styles.contextMenuItem}>Play next</button>
        <button type="button" role="menuitem" onClick={addToQueue} style={styles.contextMenuItem}>Add to queue</button>
        {item.mime_type?.startsWith("audio/") && (
          <button type="button" role="menuitem" onClick={toggleFavorite} style={styles.contextMenuItem}>
            {isLiked ? `Remove ${item.title} from favorites` : `Add ${item.title} to favorites`}
          </button>
        )}
      </div>
    </>,
    document.body
  );
}

function openCardContextMenu(event, setMenu) {
  event.preventDefault();
  setMenu({
    x: Math.min(event.clientX, window.innerWidth - 180),
    y: Math.min(event.clientY, window.innerHeight - 145),
  });
}

function QuickAccessThumbnail({ item }) {
  const [failed, setFailed] = useState(false);
  const meta = getMimeMeta(item?.mime_type);
  const thumbnailSrc = mediaThumbnailUrl(item);

  useEffect(() => setFailed(false), [thumbnailSrc]);

  return (
    <div className="quick-access-cover">
      {!failed && item?.id ? (
        <img
          src={thumbnailSrc}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onContextMenu={(event) => event.preventDefault()}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="quick-access-cover-fallback">{meta.icon}</span>
      )}
    </div>
  );
}

function QuickAccessCard({
  active,
  isLiked,
  isPlaying,
  item,
  onAddQueue,
  onNotice,
  onPlay,
  onPlayNext,
  onPlayToggle,
  onToggleLike,
}) {
  const [menu, setMenu] = useState(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        className={`quick-access-card${active ? " quick-access-card--active" : ""}`}
        onClick={() => onPlay(item)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onPlay(item);
          }
        }}
        onContextMenu={(event) => openCardContextMenu(event, setMenu)}
      >
        <QuickAccessThumbnail item={item} />
        <span className="quick-access-copy">
          <strong title={item.title}>{item.title}</strong>
        </span>
        <button
          type="button"
          className="quick-access-play-btn"
          aria-label={isPlaying ? `Pause ${item.title}` : `Play ${item.title}`}
          onClick={(event) => {
            event.stopPropagation();
            onPlayToggle(item);
          }}
        >
          <FontAwesomeIcon icon={isPlaying ? faPause : faPlay} />
        </button>
      </div>
      <MediaContextMenu
        isLiked={isLiked}
        item={item}
        menu={menu}
        onAddQueue={onAddQueue}
        onClose={closeMenu}
        onNotice={onNotice}
        onPlayNext={onPlayNext}
        onToggleLike={onToggleLike}
      />
    </>
  );
}

function FeaturedPanel({ isLiked, item, onAddQueue, onNotice, onPlay, onPlayNext, onToggleLike }) {
  const [menu, setMenu] = useState(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  if (!item) return null;
  const description = item.description?.trim();
  const meta = getMimeMeta(item.mime_type);

  return (
    <>
      <SpotlightCard
        className="library-featured"
        spotlightColor="color-mix(in srgb, var(--playback-signal) 22%, transparent)"
        onContextMenu={(event) => openCardContextMenu(event, setMenu)}
      >
        <section className="library-featured-inner" aria-labelledby={`featured-media-${item.id}`}>
          <div className="library-featured-copy">
            <p className="library-eyebrow">Featured signal · {meta.label}</p>
            <h1 id={`featured-media-${item.id}`}>{item.title}</h1>
            <p className="library-featured-meta">
              <span title={item.category_path || item.category_name || "Library"}>{mediaCategory(item)}</span>
              {item.duration > 0 && <span>{formatDuration(item.duration)}</span>}
            </p>
            {description && <p className="library-featured-description">{description}</p>}
            <div className="library-featured-actions">
              <button type="button" className="library-action library-action--primary" onClick={() => onPlay(item)}>
                <FontAwesomeIcon icon={faPlay} />
                Play
              </button>
              <button type="button" className="library-action" onClick={(event) => onPlayNext?.(item, event.currentTarget)}>
                <FontAwesomeIcon icon={faList} />
                Play next
              </button>
              <button type="button" className="library-action" onClick={(event) => onAddQueue?.(item, event.currentTarget)}>
                <FontAwesomeIcon icon={faPlus} />
                Queue
              </button>
            </div>
          </div>
          <div className="library-featured-art">
            <div className="library-signal-disc" aria-hidden="true" />
            <MediaCover
              item={item}
              size="hero"
              priority
              transitionName="none"
            />
          </div>
        </section>
      </SpotlightCard>
      <MediaContextMenu
        isLiked={isLiked}
        item={item}
        menu={menu}
        onAddQueue={onAddQueue}
        onClose={closeMenu}
        onNotice={onNotice}
        onPlayNext={onPlayNext}
        onToggleLike={onToggleLike}
      />
    </>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    background: "var(--bg)",
    color: "var(--text)",
    fontFamily: "system-ui, -apple-system, sans-serif",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    padding: "0 24px",
    height: "var(--app-header-height)",
    minHeight: "var(--app-header-height)",
    maxHeight: "var(--app-header-height)",
    boxSizing: "border-box",
    borderBottom: "1px solid var(--card-border)",
    background: "var(--card-bg)",
    position: "sticky",
    top: 0,
    zIndex: 100,
    flexWrap: "nowrap",
  },
  headerBlock: {
    display: "flex",
    alignItems: "center",
    flex: "1 1 320px",
    maxWidth: 560,
    minWidth: 0,
  },
  navLink: {
    color: "var(--primary)",
    textDecoration: "none",
    fontWeight: 700,
    padding: "0.625rem 0.875rem",
    borderRadius: 10,
    border: "1px solid var(--card-border)",
    background: "var(--bg)",
    cursor: "pointer",
    transition: "opacity 0.15s",
    fontSize: "var(--fs-sm)",
  },
  contextMenuItem: {
    width: "100%",
    padding: "9px 11px",
    border: "none",
    borderRadius: 6,
    background: "transparent",
    color: "var(--text)",
    textAlign: "left",
    cursor: "pointer",
    fontWeight: 700,
  },
  main: {
    maxWidth: 1180,
    margin: "0 auto",
    padding: "1.75rem 1.25rem 2.5rem",
    display: "grid",
    gap: 18,
  },
  mainWithPlayer: {
    paddingBottom: "calc(var(--player-height) + 38px)",
  },
  warningBanner: {
    background: "var(--warning-bg)",
    border: "1px solid var(--warning-border)",
    color: "var(--warning-text)",
    borderRadius: 8,
    padding: "12px 16px",
    marginBottom: 20,
    fontSize: "var(--fs-sm)",
  },
  emptyState: {
    textAlign: "center",
    padding: "60px 24px",
    color: "var(--muted)",
  },
};

export default function Dashboard() {
  const { tier } = useAccess();
  const { categories, categoriesLoading } = useLibrary();
  const player = useGlobalPlayerLibrary();
  const paused = player?.paused;
  const togglePlayback = player?.togglePlayback;
  const [searchParams] = useSearchParams();
  const [media, setMedia] = useState([]);
  const [favoritesRevision, setFavoritesRevision] = useState(0);
  const [mediaType, setMediaType] = useState("all");
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(true);
  const [showEmptyGuide, setShowEmptyGuide] = useState(true);
  useModalScrollLock(showEmptyGuide && loaded && !categoriesLoading && categories.length === 0 && media.length === 0);
  const [nowPlaying, setNowPlaying] = useState([]);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [musicReelOpen, setMusicReelOpen] = useState(false);
  const [favoriteShareOpen, setFavoriteShareOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [mediaSearch, setMediaSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [dashboardSummary, setDashboardSummary] = useState(null);
  const browseGenerationRef = useRef(0);
  const committedBrowseScopeRef = useRef(null);
  const hasLoadedMediaRef = useRef(false);
  const loadingMoreRef = useRef(false);

  const libraryView = searchParams.get("view") === "liked" ? "liked" : "all";
  const categoryParam = searchParams.get("category");
  const selectedCategory = categoryParam && /^\d+$/.test(categoryParam) ? categoryParam : null;
  const playMediaAction = player?.playMedia;
  const currentMediaId = player?.currentMedia?.id;

  useEffect(() => {
    if (libraryView !== "liked") return undefined;
    const refreshFavorites = () => setFavoritesRevision((revision) => revision + 1);
    window.addEventListener("favorites-changed", refreshFavorites);
    return () => window.removeEventListener("favorites-changed", refreshFavorites);
  }, [libraryView]);

  useEffect(() => {
    setMediaSearch("");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }
  }, [libraryView, selectedCategory]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(mediaSearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [mediaSearch]);

  useEffect(() => {
    const controller = new AbortController();
    const generation = browseGenerationRef.current + 1;
    const browseScope = `${libraryView}:${selectedCategory || "all"}:${mediaType || "all"}`;
    browseGenerationRef.current = generation;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    if (!hasLoadedMediaRef.current) {
      setMediaLoading(true);
      setLoaded(false);
      setMedia([]);
    }
    setNextCursor(null);
    const params = new URLSearchParams({ limit: "50", view: libraryView });
    if (selectedCategory) params.set("category_id", selectedCategory);
    if (debouncedSearch) params.set("q", debouncedSearch);
    if (mediaType && mediaType !== "all") params.set("type", mediaType);
    api(`/api/media/browse?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load media");
        return response.json();
      })
      .then((data) => {
        if (browseGenerationRef.current !== generation) return;
        const isInitialLoad = !hasLoadedMediaRef.current;
        const isCategoryChange = committedBrowseScopeRef.current !== null
          && committedBrowseScopeRef.current !== browseScope;
        const commitMedia = () => {
          setMedia(Array.isArray(data.items) ? data.items : []);
          setNextCursor(data.nextCursor || null);
          setLoaded(true);
          setMediaLoading(false);
        };
        if (isInitialLoad) {
          commitMedia();
        } else {
          runViewTransition(
            commitMedia,
            isCategoryChange ? { className: "category-view-transition" } : undefined,
          );
        }
        committedBrowseScopeRef.current = browseScope;
        hasLoadedMediaRef.current = true;
      })
      .catch((error) => {
        if (error.name === "AbortError" || browseGenerationRef.current !== generation) return;
        const isInitialLoad = !hasLoadedMediaRef.current;
        const isCategoryChange = committedBrowseScopeRef.current !== null
          && committedBrowseScopeRef.current !== browseScope;
        const commitError = () => {
          setMedia([]);
          setLoaded(true);
          setMediaLoading(false);
          setNotice("Could not load media.");
        };
        if (isInitialLoad) {
          commitError();
        } else {
          runViewTransition(
            commitError,
            isCategoryChange ? { className: "category-view-transition" } : undefined,
          );
        }
        committedBrowseScopeRef.current = browseScope;
        hasLoadedMediaRef.current = true;
      });
    return () => controller.abort();
  }, [debouncedSearch, selectedCategory, libraryView, mediaType, favoritesRevision]);

  const loadMoreMedia = useCallback(() => {
    if (!nextCursor || loadingMore || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    const generation = browseGenerationRef.current;
    const params = new URLSearchParams({ limit: "50", view: libraryView, cursor: nextCursor });
    if (selectedCategory) params.set("category_id", selectedCategory);
    if (debouncedSearch) params.set("q", debouncedSearch);
    if (mediaType && mediaType !== "all") params.set("type", mediaType);
    setLoadingMore(true);
    api(`/api/media/browse?${params.toString()}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load more media");
        return response.json();
      })
      .then((data) => {
        if (browseGenerationRef.current !== generation) return;
        setMedia((current) => {
          const seen = new Set(current.map((item) => Number(item.id)));
          return [...current, ...(data.items || []).filter((item) => !seen.has(Number(item.id)))];
        });
        setNextCursor(data.nextCursor || null);
      })
      .catch(() => { if (browseGenerationRef.current === generation) setNotice("Could not load more media."); })
      .finally(() => {
        if (browseGenerationRef.current === generation) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      });
  }, [debouncedSearch, libraryView, loadingMore, mediaType, nextCursor, selectedCategory]);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ view: libraryView });
    if (selectedCategory) params.set("category_id", selectedCategory);
    if (mediaType && mediaType !== "all") params.set("type", mediaType);

    api(`/api/playback/dashboard?${params.toString()}`)
      .then((response) => {
        if (!response.ok) throw new Error("Dashboard summary failed");
        return response.json();
      })
      .then((summary) => {
        if (!cancelled) setDashboardSummary(summary);
      })
      .catch(() => {
        if (!cancelled) setDashboardSummary(null);
      });

    return () => { cancelled = true; };
  }, [libraryView, mediaType, selectedCategory, favoritesRevision]);

  useEffect(() => {
    if (tier < 100) return;
    const socket = createNowPlayingSocket({ onSessions: (sessions) => {
      setNowPlaying(sessions);
      if (sessions.length === 0) setNowPlayingOpen(false);
    } });
    socket.start();
    return () => {
      socket.stop();
      setNowPlaying([]);
    };
  }, [tier]);

  const isEmpty = loaded && !categoriesLoading && categories.length === 0 && media.length === 0;
  const categoryById = useMemo(
    () => new Map(categories.map((category) => [String(category.id), category])),
    [categories]
  );
  const selectedCategoryInfo = selectedCategory != null
    ? categoryById.get(String(selectedCategory))
    : null;
  const mediaTitle = libraryView === "liked"
    ? "Favorites"
    : selectedCategoryInfo?.path || selectedCategoryInfo?.name || "All Media";
  const normalizedSearch = debouncedSearch.toLocaleLowerCase();
  const visibleMedia = media;
  const hydratedMedia = useMemo(() => {
    const byId = new Map(media.map((item) => [Number(item.id), item]));
    for (const item of dashboardSummary?.media || []) {
      if (!byId.has(Number(item.id))) byId.set(Number(item.id), item);
    }
    return [...byId.values()];
  }, [dashboardSummary, media]);
  const visibleMediaById = useMemo(
    () => new Map(hydratedMedia.map((item) => [Number(item.id), item])),
    [hydratedMedia]
  );
  const featuredMedia = useMemo(
    () => visibleMediaById.get(Number(dashboardSummary?.featuredId)) || visibleMedia[0] || null,
    [dashboardSummary?.featuredId, visibleMedia, visibleMediaById]
  );
  const showBrowse = shouldShowBrowse({
    hasSearch: Boolean(normalizedSearch),
    mediaCount: visibleMedia.length,
  });

  const [localRecentIds, setLocalRecentIds] = useState(getStoredRecentMediaIds);

  const playMedia = useCallback((item) => {
    if (item?.id) {
      addStoredRecentMediaId(item.id);
      setLocalRecentIds(getStoredRecentMediaIds());
    }
    runViewTransition(() => {
      playMediaAction?.(
        item,
        libraryView === "liked" ? "liked" : selectedCategory,
        libraryView === "liked" ? { context: "liked" } : {}
      );
    }, { className: "player-view-transition" });
  }, [libraryView, playMediaAction, selectedCategory]);

  const isAllMedia = !selectedCategory && libraryView !== "liked" && !normalizedSearch && (!mediaType || mediaType === "all");
  const serverRecentIds = useMemo(() => {
    if (Array.isArray(dashboardSummary?.recentIds) && dashboardSummary.recentIds.length > 0) {
      return dashboardSummary.recentIds;
    }
    const playedMedia = (dashboardSummary?.media || []).filter((m) => m.last_played_at || m.play_count > 0);
    return playedMedia.map((m) => Number(m.id)).filter(Number.isFinite);
  }, [dashboardSummary?.media, dashboardSummary?.recentIds]);

  const allRealRecentIds = useMemo(() => {
    const seen = new Set();
    const result = [];
    for (const id of [...localRecentIds, ...serverRecentIds]) {
      const num = Number(id);
      if (!Number.isFinite(num) || seen.has(num)) continue;
      seen.add(num);
      result.push(num);
    }
    return result;
  }, [localRecentIds, serverRecentIds]);

  const quickAccessItems = useMemo(() => buildQuickAccessItems({
    recentIds: allRealRecentIds,
    mediaById: visibleMediaById,
    limit: 8,
  }), [allRealRecentIds, visibleMediaById]);

  return (
    <div className="premium-app-shell" style={styles.page}>
      {/* ── Empty Guide Modal ── */}
      {isEmpty && showEmptyGuide && (
        <div
          className="premium-modal-overlay"
          style={{
            position: "fixed", inset: 0, zIndex: 600,
            display: "flex", alignItems: "center", justifyContent: "center",
            background: "var(--modal-overlay)",
          }}
          onClick={() => setShowEmptyGuide(false)}
        >
          <div
            style={{
              background: "var(--modal-bg)", color: "var(--modal-text)",
              borderRadius: 14, padding: "32px 28px",
              maxWidth: 520, width: "90%",
              boxShadow: "var(--modal-shadow)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ marginTop: 0, fontSize: 20, fontWeight: 700 }}>
              Start Your Multimedia Collection
            </h2>
            <p style={{ marginTop: 12 }}>No categories or media found yet. This server is a blank slate.</p>
            {tier >= 100 ? (
              <>
                <p style={{ marginTop: 12 }}>
                  Open the <Link to="/admin" style={{ color: "var(--primary)" }}>Admin page</Link> to create a category and upload media.
                </p>
              </>
            ) : (
              <p style={{ marginTop: 12 }}>Contact an administrator with tier 100+ to add content.</p>
            )}
            <button
              onClick={() => setShowEmptyGuide(false)}
              style={{ marginTop: 20, padding: "8px 20px", cursor: "pointer", background: "transparent", border: "1px solid var(--card-border)", borderRadius: 8, color: "var(--text)", fontSize: 14 }}
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {/* ── Header ── */}
      <header className="app-header dashboard-header" style={styles.header}>
        <div style={styles.headerBlock}>
          <MediaSearch
            value={mediaSearch}
            placeholder={`Search ${mediaTitle}...`}
            onChange={setMediaSearch}
            onClear={() => setMediaSearch("")}
          />
        </div>
      </header>

      {/* ── Main Content ── */}
      <main className="app-main" style={{ ...styles.main, ...(player?.currentMedia ? styles.mainWithPlayer : {}) }}>
        {notice && (
          <div style={styles.warningBanner} role="status">
            {notice}
            <button type="button" onClick={() => setNotice("")} style={{ float: "right", border: "none", background: "transparent", color: "inherit", cursor: "pointer" }}>×</button>
          </div>
        )}
        <MediaTypePills value={mediaType} onChange={setMediaType} />

        {libraryView === "liked" && (
          <div className="favorites-actions" role="group" aria-label="Favorites actions">
            <button type="button" className="favorites-actions__reel" title="Create a music reel from your favorites" onClick={() => setMusicReelOpen(true)}>
              <FontAwesomeIcon icon={faFilm} /> Create reel
            </button>
            <button type="button" className="favorites-actions__share" title="Share your favorites as a link or embed" onClick={() => setFavoriteShareOpen(true)}>
              <FontAwesomeIcon icon={faShareNodes} /> Share favorites
            </button>
          </div>
        )}

        {musicReelOpen && <MusicReelDialog favorites={visibleMedia} onClose={() => setMusicReelOpen(false)} />}
        {favoriteShareOpen && <FavoriteShareDialog onClose={() => setFavoriteShareOpen(false)} />}

        {mediaLoading ? (
          isAllMedia ? (
            <DashboardHomeSkeleton showQuickAccess={isAllMedia && allRealRecentIds.length > 0} />
          ) : (
            <MediaGridSkeleton mediaType={mediaType} />
          )
        ) : visibleMedia.length > 0 ? (
          <div className="library-home">
            {isAllMedia && quickAccessItems.length > 0 && (
              <section className="quick-access-block vault-reveal" aria-labelledby="quick-access-heading">
                <div className="library-section-header">
                  <div>
                    <p className="library-section-kicker">Last played media</p>
                    <h2 id="quick-access-heading">{getGreeting()}</h2>
                  </div>
                </div>
                <div className="quick-access-section">
                  {quickAccessItems.map((entry) => {
                    const isCurrent = Number(currentMediaId) === Number(entry.id);
                    const isPlaying = isCurrent && !paused;
                    return (
                      <QuickAccessCard
                        key={entry.id}
                        active={isCurrent}
                        isPlaying={isPlaying}
                        item={entry}
                        isLiked={player?.isLiked?.(entry.id) || false}
                        onAddQueue={player?.addToQueue}
                        onNotice={setNotice}
                        onPlay={playMedia}
                        onPlayNext={player?.playNext}
                        onPlayToggle={(item) => {
                          if (isCurrent) {
                            togglePlayback?.();
                          } else {
                            playMedia(item);
                          }
                        }}
                        onToggleLike={player?.toggleLike}
                      />
                    );
                  })}
                </div>
              </section>
            )}

            {!normalizedSearch && mediaType === "all" && (
              <div className="vault-reveal">
                <FeaturedPanel
                  item={featuredMedia}
                  isLiked={player?.isLiked?.(featuredMedia?.id) || false}
                  onAddQueue={(item, sourceElement) => player?.addToQueue?.(item, sourceElement)?.then(() => setNotice(`“${item.title}” is in the queue.`)).catch((error) => setNotice(error.message))}
                  onNotice={setNotice}
                  onPlay={playMedia}
                  onPlayNext={(item, sourceElement) => player?.playNext?.(item, sourceElement)?.then(() => setNotice(`“${item.title}” will play next.`)).catch((error) => setNotice(error.message))}
                  onToggleLike={player?.toggleLike}
                />
              </div>
            )}

            {showBrowse && (
              <VirtualMediaGrid
                activeId={currentMediaId}
                mediaType={mediaType}
                hasMore={Boolean(nextCursor)}
                isLiked={player?.isLiked}
                items={visibleMedia}
                loadingMore={loadingMore}
                onAddQueue={player?.addToQueue}
                onLoadMore={loadMoreMedia}
                onNotice={setNotice}
                onPlay={playMedia}
                onPlayNext={player?.playNext}
                onToggleLike={player?.toggleLike}
              />
            )}
          </div>
        ) : media.length > 0 && normalizedSearch ? (
          <div style={styles.emptyState} role="status">
            <EmptySearchMark />
            <p>No media matches “{mediaSearch.trim()}”.</p>
            <button type="button" style={styles.navLink} onClick={() => setMediaSearch("")}>Clear search</button>
          </div>
        ) : loaded && (
          <div style={styles.emptyState}>
            <EmptyLibraryMark />
            <p>
              {mediaType !== "all"
                ? `No ${mediaType === "audio" ? "music" : mediaType} items found.`
                : "No media yet in this category."}
            </p>
          </div>
        )}

      </main>

      {/* Now Playing Floating Quick Pill (FAB) */}
      {tier >= 100 && nowPlaying.length > 0 && !nowPlayingOpen && !player?.isFullPlayer && (
        <NowPlayingFloatingPill
          count={nowPlaying.length}
          firstSession={nowPlaying[0]}
          onClick={() => runViewTransition(
            () => setNowPlayingOpen(true),
            { className: "now-playing-view-transition" },
          )}
        />
      )}

      {/* Now Playing Floating Panel / Drawer */}
      {tier >= 100 && nowPlaying.length > 0 && nowPlayingOpen && !player?.isFullPlayer && (
        <NowPlayingPanel
          sessions={nowPlaying}
          onClose={() => runViewTransition(
            () => setNowPlayingOpen(false),
            { className: "now-playing-view-transition" },
          )}
        />
      )}

    </div>
  );
}
