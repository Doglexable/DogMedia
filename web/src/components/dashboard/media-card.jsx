import { memo, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBookmark } from "@fortawesome/free-solid-svg-icons/faBookmark";
import { faEllipsis } from "@fortawesome/free-solid-svg-icons/faEllipsis";
import { faPlay } from "@fortawesome/free-solid-svg-icons/faPlay";
import { formatDuration, getMediaFolderName } from "../global-player/player-utils";
import { mediaThumbnailUrl } from "../../api";

function getMediaLabel(mime) {
  if (typeof mime !== "string") return "File";
  if (mime.startsWith("video/")) return "Video";
  if (mime.startsWith("audio/")) return "Audio";
  if (mime.startsWith("image/")) return "Photo";
  return "File";
}

function formatArtists(item, fallback) {
  if (Array.isArray(item?.artists)) {
    const artists = item.artists.map((artist) => String(artist).trim()).filter(Boolean);
    if (artists.length) return artists.join(", ");
  }
  if (typeof item?.artists === "string" && item.artists.trim()) return item.artists.trim();
  if (typeof item?.artist === "string" && item.artist.trim()) return item.artist.trim();
  return fallback;
}

function formatAddedDate(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function MediaCard({ index, item, variant = "row", isActive, isLiked, onAddQueue, onError, onPlay, onPlayNext, onToggleLike }) {
  const [menu, setMenu] = useState(null);
  const [imageFailed, setImageFailed] = useState(false);
  const fullFolder = item.category_path || item.category_name || "Uncategorized";
  const folderName = (item.category_path || item.category_name) ? getMediaFolderName(item) : fullFolder;
  const isAudio = item.mime_type?.startsWith("audio/");
  const visual = variant === "video" || variant === "photo";
  const videoUnavailable = variant === "video" && item.playback_status && item.playback_status !== "ready";
  const thumbSrc = mediaThumbnailUrl(item);

  useEffect(() => setImageFailed(false), [thumbSrc]);

  useEffect(() => {
    if (!menu) return undefined;
    const closeOnEscape = (event) => { if (event.key === "Escape") setMenu(null); };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [menu]);

  const notifyAction = (action, successMessage, sourceElement) => {
    setMenu(null);
    Promise.resolve(action?.(item, sourceElement))
      .then(() => onError?.(successMessage))
      .catch((error) => onError?.(error.message));
  };

  const addToQueue = (event) => notifyAction(onAddQueue, `“${item.title}” is in the queue.`, event.currentTarget);
  const playNext = (event) => notifyAction(onPlayNext, `“${item.title}” will play next.`, event.currentTarget);
  const toggleFavorite = (sourceElement) => {
    setMenu(null);
    Promise.resolve(onToggleLike?.(item, sourceElement))
      .then((liked) => onError?.(`“${item.title}” ${liked ? "was added to" : "was removed from"} favorites.`))
      .catch((error) => onError?.(error.message));
  };

  const openMenuAt = (x, y) => {
    setMenu({
      x: Math.max(8, Math.min(x, window.innerWidth - 188)),
      y: Math.max(8, Math.min(y, window.innerHeight - 150)),
    });
  };

  return (
    <article
      className={`media-track${visual ? ` media-visual-card media-visual-card--${variant}` : ""}${isActive ? " media-track--active" : ""}${menu ? " media-track--menu-open" : ""}`}
      onContextMenu={(event) => {
        event.preventDefault();
        openMenuAt(event.clientX, event.clientY);
      }}
    >
      <button type="button" className="media-track-main" disabled={Boolean(videoUnavailable)} onClick={() => onPlay(item)} aria-label={`${variant === "photo" ? "View" : "Play"} ${item.title}`}>
        {visual && <span className="media-visual-thumb">
          {!imageFailed && thumbSrc ? <img src={thumbSrc} alt="" loading="lazy" onError={() => setImageFailed(true)} /> : <span className="media-visual-fallback" aria-hidden="true">{variant === "video" ? "▶" : "▧"}</span>}
          {variant === "video" && item.duration > 0 && <span className="media-visual-duration">{formatDuration(item.duration)}</span>}
          {videoUnavailable && <span className="media-visual-status">{item.playback_status === "failed" ? "Video unavailable" : "Preparing video"}</span>}
        </span>}
        {visual && <span className="media-visual-copy">
          {variant === "video" && <strong title={item.title}>{item.title}</strong>}
          {variant === "photo" && <strong className="media-visual-photo-title" title={item.title}>{item.title}</strong>}
        </span>}
        {!visual && <>
        <span className="media-track-leading" aria-hidden="true">
          <span className="media-track-index">{index}</span>
          <FontAwesomeIcon className="media-track-play" icon={faPlay} />
        </span>

        <span className="media-track-title-cell">
          <span className="media-track-copy">
            <strong title={item.title}>{item.title}</strong>
            <small title={formatArtists(item, getMediaLabel(item.mime_type))}>{formatArtists(item, getMediaLabel(item.mime_type))}</small>
          </span>
        </span>

        <span className="media-track-folder" title={fullFolder}>{folderName}</span>
        <span className="media-track-added">{formatAddedDate(item.created_at)}</span>
        <span className="media-track-duration">{item.duration ? formatDuration(item.duration) : "-"}</span>
        </>}
      </button>

      <span className="media-track-actions">
        {isAudio && (
          <button
            type="button"
            className={`media-track-favorite${isLiked ? " media-track-favorite--active" : ""}`}
            aria-label={isLiked ? `Remove ${item.title} from favorites` : `Add ${item.title} to favorites`}
            aria-pressed={isLiked}
            title={isLiked ? "Remove from favorites" : "Add to favorites"}
            onClick={(event) => toggleFavorite(event.currentTarget)}
          >
            <FontAwesomeIcon icon={faBookmark} />
          </button>
        )}
        <button
          type="button"
          className="media-track-more"
          aria-label={`More options for ${item.title}`}
          aria-haspopup="menu"
          aria-expanded={Boolean(menu)}
          title="More options"
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            openMenuAt(rect.right - 180, rect.bottom + 6);
          }}
        >
          <FontAwesomeIcon icon={faEllipsis} />
        </button>
      </span>

      {menu && createPortal(
        <>
          <div
            className="media-track-menu-backdrop"
            aria-hidden="true"
            onClick={() => setMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu(null);
            }}
          />
          <div
            className="media-track-menu"
            role="menu"
            onContextMenu={(event) => event.preventDefault()}
            onClick={(event) => event.stopPropagation()}
            style={{ left: menu.x, top: menu.y }}
          >
            <button type="button" role="menuitem" onClick={playNext}>Play next</button>
            <button type="button" role="menuitem" onClick={addToQueue}>Add to queue</button>
            {isAudio && (
              <button type="button" role="menuitem" onClick={(event) => toggleFavorite(event.currentTarget)}>
                {isLiked ? `Remove ${item.title} from favorites` : `Add ${item.title} to favorites`}
              </button>
            )}
          </div>
        </>,
        document.body,
      )}
    </article>
  );
}

export default memo(MediaCard);
