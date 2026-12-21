import { useEffect, useMemo, useState } from "react";
import { api, mediaThumbnailUrl } from "../../api";
import { encodingStatusLabel, summarizeEncodingStatus } from "../../pages/admin-import-utils";
import { replaceMediaFilesInChunks } from "./MediaUploadWorkspace";
import LyricsEditorModal from "./LyricsEditorModal";
import { useModalScrollLock } from "../../utils/modal-scroll-lock";
import { SubtitleSearchDialog } from "../global-player/subtitle-search-dialog";
import { formatLanguageLabel } from "../global-player/subtitles-menu";
import { normalizeSubtitleLanguage } from "../../utils/subtitle-language";

const matchFromMedia = (media) => ({
  type: media?.subtitle_type || (media?.content_kind === "video_episode" ? "tv" : "movie"),
  seriesTitle: media?.subtitle_series_title || "",
  year: media?.subtitle_year == null ? "" : String(media.subtitle_year),
  season: media?.subtitle_season == null ? "" : String(media.subtitle_season),
  episode: media?.subtitle_episode == null ? "" : String(media.subtitle_episode),
  absoluteEpisode: media?.subtitle_absolute_episode == null ? "" : String(media.subtitle_absolute_episode),
  imdbId: media?.subtitle_imdb_id || "",
  tmdbId: media?.subtitle_tmdb_id == null ? "" : String(media.subtitle_tmdb_id),
});

const styles = {
  overlay: {
    position: "fixed",
    inset: 0,
    zIndex: 600,
    background: "var(--modal-overlay)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 18,
  },
  modal: {
    width: "100%",
    maxWidth: 820,
    background: "var(--modal-bg)",
    color: "var(--modal-text)",
    borderRadius: 18,
    border: "1px solid var(--card-border)",
    boxShadow: "var(--modal-shadow)",
    overflow: "hidden",
    maxHeight: "calc(100dvh - 36px)",
    display: "flex",
    flexDirection: "column",
  },
  header: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    padding: "18px 20px",
    borderBottom: "1px solid var(--card-border)",
  },
  title: { margin: 0, fontSize: 18, fontWeight: 800 },
  subtitle: { margin: "4px 0 0", fontSize: 12, color: "var(--muted)" },
  close: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "8px 12px",
    borderRadius: 10,
    border: "1px solid var(--card-border)",
    background: "var(--bg)",
    color: "var(--text)",
    cursor: "pointer",
    fontWeight: 700,
    fontSize: 13,
    fontFamily: "inherit",
  },
  body: { padding: 18, overflowY: "auto", overscrollBehavior: "contain", flex: "1 1 auto", minHeight: 0 },
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 10,
    padding: "14px 20px",
    borderTop: "1px solid var(--card-border)",
    background: "color-mix(in srgb, var(--modal-bg) 95%, var(--card-bg))",
    flexShrink: 0,
    flexWrap: "wrap",
  },
  grid: { display: "grid", gap: 16, alignItems: "start" },
  panel: {
    border: "1px solid var(--card-border)",
    borderRadius: 14,
    background: "var(--card-bg)",
    overflow: "hidden",
  },
  panelHeader: { padding: "16px 16px 12px", borderBottom: "1px solid var(--card-border)" },
  panelBody: { padding: 16 },
  cardTitle: { margin: 0, fontSize: "var(--fs-md)", fontWeight: 800, color: "var(--text)" },
  cardSubtitle: { marginTop: 4, marginBottom: 0, fontSize: "var(--fs-xs)", color: "var(--muted)" },
  fieldGroup: { marginBottom: 14 },
  label: {
    display: "block",
    fontSize: 12,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.07em",
    color: "var(--muted)",
    marginBottom: 6,
  },
  input: {
    width: "100%",
    padding: "10px 12px",
    border: "1px solid var(--card-border)",
    borderRadius: 10,
    background: "var(--bg)",
    color: "var(--text)",
    fontSize: 14,
    boxSizing: "border-box",
    outline: "none",
    fontFamily: "inherit",
  },
  textarea: {
    width: "100%",
    padding: "10px 12px",
    border: "1px solid var(--card-border)",
    borderRadius: 10,
    background: "var(--bg)",
    color: "var(--text)",
    fontSize: 14,
    boxSizing: "border-box",
    outline: "none",
    resize: "vertical",
    minHeight: 84,
    fontFamily: "inherit",
  },
  fileInput: {
    width: "100%",
    padding: "10px 12px",
    border: "1px solid var(--card-border)",
    borderRadius: 10,
    background: "var(--bg)",
    color: "var(--text)",
    fontSize: 14,
    boxSizing: "border-box",
    cursor: "pointer",
    fontFamily: "inherit",
  },
  helpText: { marginTop: 6, fontSize: 11, color: "var(--muted)", lineHeight: 1.4 },
  editReplacementBox: {
    border: "1px dashed var(--card-border)",
    borderRadius: 12,
    background: "color-mix(in srgb, var(--primary) 5%, var(--bg))",
    padding: 12,
    marginBottom: 14,
  },
  actions: { display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "space-between", marginTop: 16 },
  button: (variant = "primary", disabled = false) => ({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 40,
    boxSizing: "border-box",
    padding: "8px 14px",
    borderRadius: 10,
    background: variant === "primary" ? (disabled ? "var(--card-border)" : "var(--primary)") : (disabled ? "var(--bg)" : "var(--card-bg)"),
    color: variant === "primary" ? (disabled ? "var(--muted)" : "#fff") : (disabled ? "var(--muted)" : "var(--text)"),
    border: variant === "primary" ? "1px solid transparent" : "1px solid var(--card-border)",
    fontWeight: 700,
    fontSize: "var(--fs-sm)",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.7 : 1,
    fontFamily: "inherit",
  }),
  error: {
    padding: "10px 14px",
    borderRadius: 10,
    border: "1px solid var(--warning-border)",
    background: "var(--warning-bg)",
    color: "var(--warning-text)",
    fontSize: 13,
    marginBottom: 14,
  },
  spinner: {
    width: 14,
    height: 14,
    border: "2px solid rgba(255,255,255,0.4)",
    borderTopColor: "#fff",
    borderRadius: "50%",
    animation: "spin 0.7s linear infinite",
    display: "inline-block",
  },
};

function formatDuration(totalSeconds) {
  const seconds = Number.parseInt(totalSeconds, 10);
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

async function readApiError(res, fallback) {
  const text = await res.text().catch(() => "");
  if (!text) return fallback;
  try {
    const parsed = JSON.parse(text);
    return parsed.error || fallback;
  } catch {
    return text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() || fallback;
  }
}

function EncodingProgress({ detailed = false, status }) {
  const summary = summarizeEncodingStatus(status);
  if (!summary) return null;
  return (
    <div className={`admin-encoding-progress${detailed ? " admin-encoding-progress--detailed" : ""}`}>
      <div className="admin-encoding-progress__header">
        <span>{summary.label}</span>
        <strong>{summary.percent}%</strong>
      </div>
      <div
        className="admin-encoding-progress__track"
        role="progressbar"
        aria-label="Lower-resolution encoding progress"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={summary.percent}
      >
        <span style={{ width: `${summary.percent}%` }} />
      </div>
      {detailed && (
        <div className="admin-encoding-progress__qualities">
          {summary.qualities.map((item) => (
            <span key={item.quality} data-status={item.status}>
              {item.quality.toUpperCase()} · {encodingStatusLabel(item.status)}{item.status === "processing" ? ` ${item.progress}%` : ""}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default function MediaMetadataEditorModal({
  isOpen,
  media = null,
  onClose,
  onSave,
  onOpenUploadQueue,
}) {
  useModalScrollLock(isOpen);
  const [mediaData, setMediaData] = useState(media);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [artists, setArtists] = useState("");
  const [trackOrder, setTrackOrder] = useState("");
  const [duration, setDuration] = useState("");
  const [offlineAllowed, setOfflineAllowed] = useState(false);
  const [file, setFile] = useState(null);
  const [artwork, setArtwork] = useState(null);
  const [artworkPreview, setArtworkPreview] = useState(() => media ? mediaThumbnailUrl(media) : "");
  const [lyrics, setLyrics] = useState(null);
  const [subtitleFile, setSubtitleFile] = useState(null);
  const [subtitleTracks, setSubtitleTracks] = useState([]);
  const [subtitleTargetId, setSubtitleTargetId] = useState("");
  const [subtitleLanguage, setSubtitleLanguage] = useState("id");
  const [subtitleMatch, setSubtitleMatch] = useState(() => matchFromMedia(media));
  const [subtitleSearchOpen, setSubtitleSearchOpen] = useState(false);
  const [lyricsModalOpen, setLyricsModalOpen] = useState(false);
  const [targetLang, setTargetLang] = useState("id");
  const [translating, setTranslating] = useState(false);
  const [translateNotice, setTranslateNotice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [encodingRequesting, setEncodingRequesting] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!isOpen || !media) return;
    setMediaData(media);
    setTitle(media.title || "");
    setDescription(media.description || "");
    setArtists(media.artists || "");
    setTrackOrder(media.track_order == null ? "" : String(media.track_order));
    setDuration(media.duration == null ? "" : String(media.duration));
    setOfflineAllowed(Boolean(media.offline_allowed));
    setFile(null);
    setArtwork(null);
    setLyrics(null);
    setSubtitleFile(null);
    setSubtitleTracks([]);
    setSubtitleTargetId("");
    setSubtitleLanguage("id");
    setSubtitleMatch(matchFromMedia(media));
    setSubtitleSearchOpen(false);
    setTargetLang("id");
    setTranslating(false);
    setTranslateNotice(null);
    setSaving(false);
    setEncodingRequesting(false);
    setProgress(null);
    setError(null);
  }, [isOpen, media]);

  useEffect(() => {
    if (!isOpen || !media?.mime_type?.startsWith("video/")) return undefined;
    let cancelled = false;
    api(`/api/media/${media.id}/subtitles`)
      .then((res) => res.ok ? res.json() : [])
      .then((tracks) => { if (!cancelled) setSubtitleTracks(Array.isArray(tracks) ? tracks : []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isOpen, media?.id, media?.mime_type]);

  useEffect(() => {
    if (!mediaData) {
      setArtworkPreview("");
      return undefined;
    }
    if (!artwork) {
      setArtworkPreview(mediaThumbnailUrl(mediaData));
      return undefined;
    }

    const previewUrl = URL.createObjectURL(artwork);
    setArtworkPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [artwork, mediaData]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && !saving && !subtitleSearchOpen && !lyricsModalOpen) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, lyricsModalOpen, onClose, saving, subtitleSearchOpen]);

  useEffect(() => {
    if (!isOpen || !mediaData?.id || !Object.values(mediaData.encoding_status || {}).some((item) => item.status === "queued" || item.status === "processing")) return undefined;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const response = await api(`/api/media/${mediaData.id}/encoding/status`);
        if (!response.ok) return;
        const status = await response.json();
        if (!cancelled) setMediaData((current) => current?.id === status.mediaId
          ? { ...current, encoding_status: status.variants || {}, playback_status: status.playbackStatus, playback_error: status.playbackError }
          : current);
      } catch { /* Keep the last known status and retry on the next poll. */ }
    }, 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [isOpen, mediaData?.id, mediaData?.encoding_status]);

  const handleTranslate = async () => {
    if (!mediaData?.id || translating) return;
    setTranslating(true);
    setTranslateNotice(null);
    const isVideo = mediaData.mime_type?.startsWith("video/");
    const endpoint = isVideo
      ? `/api/media/${mediaData.id}/subtitles/translate`
      : `/api/media/${mediaData.id}/lyrics/translate`;

    try {
      const res = await api(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLang }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Gagal menerjemahkan");
      }
      const langName = targetLang === "id" ? "Bahasa Indonesia" : targetLang.toUpperCase();
      setTranslateNotice({
        type: "success",
        text: isVideo
          ? `Subtitle berhasil diterjemahkan ke ${langName}!`
          : `Lirik berhasil diterjemahkan ke ${langName}!`,
      });
    } catch (err) {
      setTranslateNotice({ type: "error", text: err.message || "Gagal menerjemahkan" });
    } finally {
      setTranslating(false);
    }
  };

  const isDirty = useMemo(() => {
    if (!media) return false;
    const isAudio = media.mime_type?.startsWith("audio/");
    const isVideo = media.mime_type?.startsWith("video/");
    return (
      title !== (media.title || "") ||
      description !== (media.description || "") ||
      (isAudio && artists !== (media.artists || "")) ||
      ((isAudio || isVideo) && trackOrder !== (media.track_order == null ? "" : String(media.track_order))) ||
      ((isAudio || isVideo) && duration !== (media.duration == null ? "" : String(media.duration))) ||
      (isAudio && offlineAllowed !== Boolean(media.offline_allowed)) ||
      file !== null ||
      (isVideo && artwork !== null) ||
      (isAudio && lyrics !== null) ||
      (isVideo && subtitleFile !== null)
      || (isVideo && JSON.stringify(subtitleMatch) !== JSON.stringify(matchFromMedia(media)))
    );
  }, [artists, artwork, description, duration, file, lyrics, media, offlineAllowed, subtitleFile, subtitleMatch, title, trackOrder]);

  if (!isOpen || !mediaData) return null;

  const isAudio = mediaData.mime_type?.startsWith("audio/");
  const isVideo = mediaData.mime_type?.startsWith("video/");
  const isImage = mediaData.mime_type?.startsWith("image/");

  const editingEncodingBusy = Object.values(mediaData.encoding_status || {})
    .some((item) => item.status === "queued" || item.status === "processing");
  const missingVideoQualities = ["med", "high"].filter((quality) => !mediaData.encoding_status?.[quality]);

  const handleRetryEncoding = async ({ missing = false } = {}) => {
    setError(null);
    setEncodingRequesting(true);
    try {
      const response = await api(`/api/media/${mediaData.id}/encoding/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ missing }),
      });
      if (!response.ok) throw new Error(await readApiError(response, "Encoding request failed"));
      const result = await response.json();
      setMediaData((current) => ({
        ...current,
        playback_status: current.playback_status === "failed" ? "preparing" : current.playback_status,
        playback_error: null,
        encoding_status: {
          ...current.encoding_status,
          ...Object.fromEntries((missing ? result.qualities || [] : Object.keys(current.encoding_status || {}).filter((quality) => current.encoding_status[quality].status === "failed"))
            .map((quality) => [quality, { status: "queued", progress: 0, attempts: 0, error: null }])),
        },
      }));
    } catch (cause) {
      setError(cause.message || "Encoding request failed");
    } finally {
      setEncodingRequesting(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    if (!title.trim()) {
      setError("Title is required.");
      return;
    }

    if ((isAudio || isVideo) && duration) {
      const parsedDuration = Number.parseFloat(duration);
      if (!Number.isFinite(parsedDuration) || parsedDuration < 0) {
        setError("Duration must be a valid non-negative number.");
        return;
      }
    }

    if ((isAudio || isVideo) && trackOrder && (!/^\d+$/.test(trackOrder) || Number.parseInt(trackOrder, 10) < 1)) {
      setError("Track order must be a positive integer.");
      return;
    }

    if (file && subtitleFile) {
      setError("Save the video replacement first, then upload its subtitle.");
      return;
    }

    setSaving(true);
    setProgress(null);
    setError(null);

    try {
      const res = await api(`/api/media/${mediaData.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description: description || "",
          ...((isAudio || isVideo) ? {
            track_order: trackOrder ? Number.parseInt(trackOrder, 10) : null,
            duration: duration ? Math.floor(Number.parseFloat(duration)) : null,
          } : {}),
          ...(isAudio ? { artists: artists.trim() || null, offline_allowed: offlineAllowed } : {}),
        }),
      });

      if (!res.ok) throw new Error(await readApiError(res, "Edit failed"));

      let updated = await res.json();
      if (isVideo && JSON.stringify(subtitleMatch) !== JSON.stringify(matchFromMedia(media))) {
        const matchResponse = await api(`/api/media/${mediaData.id}/subtitle-match`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(subtitleMatch),
        });
        if (!matchResponse.ok) throw new Error(await readApiError(matchResponse, "Subtitle metadata update failed"));
        updated = await matchResponse.json();
      }
      let replacementQueued = false;
      if (file || artwork || (isAudio && lyrics)) {
        setProgress(0);
        const replacement = await replaceMediaFilesInChunks({
          mediaId: mediaData.id,
          file,
          thumbnail: artwork,
          lyricsFile: isAudio ? lyrics : null,
          onWorkerQueued: onOpenUploadQueue,
          onProgress: setProgress,
        });
        replacementQueued = replacement.queued;
        if (replacement.media) updated = replacement.media;
      }

      if (isVideo && subtitleFile) {
        const form = new FormData();
        form.append("language", subtitleLanguage);
        if (subtitleTargetId) form.append("replaceId", subtitleTargetId);
        form.append("file", subtitleFile);
        const subtitleResponse = await api(`/api/media/${mediaData.id}/subtitles`, { method: "POST", body: form });
        if (!subtitleResponse.ok) throw new Error(await readApiError(subtitleResponse, "Subtitle upload failed"));
      }

      await onSave?.(updated, { replacementQueued });
      onClose();
    } catch (err) {
      setError(err.message || "Failed to save changes");
    } finally {
      setSaving(false);
      setProgress(null);
    }
  };

  return (
    <div className="admin-modal-overlay premium-modal-overlay" style={styles.overlay} onClick={saving || subtitleSearchOpen || lyricsModalOpen ? undefined : onClose}>
      <div
        className="admin-modal premium-modal"
        style={styles.modal}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="admin-modal-header" style={styles.header}>
          <div>
            <h2 style={styles.title}>Edit {mediaData.title}</h2>
            <p style={styles.subtitle}>Edit this {isVideo ? "video" : isAudio ? "audio track" : isImage ? "photo" : "media item"} and its related files.</p>
          </div>
          <button type="button" style={styles.close} disabled={saving} onClick={onClose}>
            Close
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          style={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0, overflow: "hidden" }}
        >
          <div className="admin-modal-body" style={styles.body}>
            {error && <div style={styles.error}>{error}</div>}

            <div className="admin-modal-grid" style={styles.grid}>
              <section style={styles.panel}>
                <div style={styles.panelHeader}>
                  <h3 style={styles.cardTitle}>Metadata</h3>
                  <p style={styles.cardSubtitle}>These changes update the existing media row.</p>
                </div>
                <div style={styles.panelBody}>
                  <div style={styles.fieldGroup}>
                    <label style={styles.label}>Title</label>
                    <input
                      style={styles.input}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Media title"
                      disabled={saving}
                    />
                  </div>

                  {isAudio && <div style={styles.fieldGroup}>
                    <label style={styles.label}>Artists</label>
                    <input
                      style={styles.input}
                      value={artists}
                      onChange={(e) => setArtists(e.target.value)}
                      placeholder="Unknown Artist"
                      disabled={saving}
                    />
                  </div>}

                  {(isAudio || isVideo) && <div style={styles.fieldGroup}>
                    <label style={styles.label}>{isVideo ? "Episode order" : "Track order"}</label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      style={styles.input}
                      value={trackOrder}
                      onChange={(e) => setTrackOrder(e.target.value)}
                      placeholder="No stored track order"
                      disabled={saving}
                    />
                    <p style={styles.helpText}>Leave blank to clear the stored track order.</p>
                  </div>}

                  {isVideo && <details style={{ marginBottom: 16 }}>
                    <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 13 }}>Subtitle match details</summary>
                    <p style={styles.helpText}>Use these details to find the correct film or anime episode. Episode order above is only the library order.</p>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10 }}>
                      <label style={styles.label}>Type<select value={subtitleMatch.type} onChange={(e) => setSubtitleMatch((current) => ({ ...current, type: e.target.value }))} style={styles.input} disabled={saving}><option value="movie">Film</option><option value="tv">Series / anime</option></select></label>
                      <label style={styles.label}>Series title<input value={subtitleMatch.seriesTitle} onChange={(e) => setSubtitleMatch((current) => ({ ...current, seriesTitle: e.target.value }))} style={styles.input} maxLength={160} disabled={saving} placeholder="Optional" /></label>
                      <label style={styles.label}>Year<input type="number" min="1888" max="2100" value={subtitleMatch.year} onChange={(e) => setSubtitleMatch((current) => ({ ...current, year: e.target.value }))} style={styles.input} disabled={saving} placeholder="Optional" /></label>
                      {subtitleMatch.type === "tv" && <>
                        <label style={styles.label}>Season<input type="number" min="1" max="999" value={subtitleMatch.season} onChange={(e) => setSubtitleMatch((current) => ({ ...current, season: e.target.value }))} style={styles.input} disabled={saving} placeholder="Optional" /></label>
                        <label style={styles.label}>Episode<input type="number" min="1" max="9999" value={subtitleMatch.episode} onChange={(e) => setSubtitleMatch((current) => ({ ...current, episode: e.target.value }))} style={styles.input} disabled={saving} placeholder="Optional" /></label>
                        <label style={styles.label}>Absolute episode<input type="number" min="1" max="99999" value={subtitleMatch.absoluteEpisode} onChange={(e) => setSubtitleMatch((current) => ({ ...current, absoluteEpisode: e.target.value }))} style={styles.input} disabled={saving} placeholder="Optional" /></label>
                      </>}
                      <label style={styles.label}>IMDb ID<input value={subtitleMatch.imdbId} onChange={(e) => setSubtitleMatch((current) => ({ ...current, imdbId: e.target.value }))} style={styles.input} maxLength={16} disabled={saving} placeholder="tt1234567" /></label>
                      <label style={styles.label}>TMDB ID<input type="number" min="1" value={subtitleMatch.tmdbId} onChange={(e) => setSubtitleMatch((current) => ({ ...current, tmdbId: e.target.value }))} style={styles.input} disabled={saving} placeholder="Optional" /></label>
                    </div>
                  </details>}

                  <div style={styles.fieldGroup}>
                    <label style={styles.label}>Description</label>
                    <textarea
                      style={styles.textarea}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="A short description..."
                      disabled={saving}
                    />
                  </div>

                  {(isAudio || isVideo) && <div style={styles.fieldGroup}>
                    <label style={styles.label}>
                      Duration <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0 }}>(seconds)</span>
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      style={styles.input}
                      value={duration}
                      onChange={(e) => setDuration(e.target.value)}
                      placeholder="180"
                      disabled={saving}
                    />
                    <p style={styles.helpText}>Leave blank to clear the stored duration; replacing the file can detect it again.</p>
                  </div>}

                  {isAudio && (
                    <label className="admin-protection-option">
                      <input
                        type="checkbox"
                        checked={offlineAllowed}
                        onChange={(e) => setOfflineAllowed(e.target.checked)}
                        disabled={saving}
                      />
                      <span>
                        <strong>Allow offline download</strong>
                        <small>Keep disabled for stream-only media. Enable only when this audio may be stored in the mobile app.</small>
                      </span>
                    </label>
                  )}
                </div>
              </section>

              <section style={styles.panel}>
                <div style={styles.panelHeader}>
                  <h3 style={styles.cardTitle}>Replacement files</h3>
                  <p style={styles.cardSubtitle}>Choose only the assets you want to replace.</p>
                </div>
                <div style={styles.panelBody}>
                  <div style={styles.editReplacementBox}>
                    <div style={{ fontWeight: 800, color: "var(--text)", fontSize: 13 }}>Current file</div>
                    <div style={{ marginTop: 4, color: "var(--muted)", fontSize: 12 }}>
                      {mediaData.mime_type || "Unknown type"}{!isImage && ` · ${mediaData.duration != null ? formatDuration(mediaData.duration) : "unknown duration"}`}
                    </div>
                    {mediaData.playback_status === "preparing" && <div role="status" style={{ marginTop: 6, color: "var(--muted)", fontSize: 12 }}>Preparing playback. This video is visible to admins until the first rendition is ready.</div>}
                    {mediaData.playback_status === "failed" && <div role="alert" style={{ marginTop: 6, color: "var(--warning-text)", fontSize: 12 }}>Playback preparation failed: {mediaData.playback_error || "Unknown error"}</div>}
                    <EncodingProgress detailed status={mediaData.encoding_status} />
                    <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {(mediaData.playback_status === "failed" || Object.values(mediaData.encoding_status || {}).some((item) => item.status === "failed")) && (
                        <button
                          type="button"
                          disabled={saving || encodingRequesting}
                          style={styles.button("secondary", saving || encodingRequesting)}
                          onClick={() => handleRetryEncoding()}
                        >
                          Retry failed
                        </button>
                      )}
                      {isVideo && mediaData.encoding_status?.low?.status === "ready" && missingVideoQualities.length > 0 && (
                        <button
                          type="button"
                          title="Proses hanya kualitas yang belum ada; LOW yang sudah siap tetap dipakai"
                          disabled={editingEncodingBusy || encodingRequesting || saving}
                          style={styles.button("secondary", editingEncodingBusy || encodingRequesting || saving)}
                          onClick={() => handleRetryEncoding({ missing: true })}
                        >
                          Encode {missingVideoQualities.map((quality) => quality.toUpperCase()).join("/")}
                        </button>
                      )}
                    </div>
                    {isVideo && missingVideoQualities.length > 0 && (
                      <p style={styles.helpText}>Kualitas di atas resolusi atau bitrate sumber akan ditandai “Tidak perlu encode”. LOW yang sudah siap tidak diproses ulang.</p>
                    )}
                  </div>

                  <div style={styles.fieldGroup}>
                    <label style={styles.label}>Replace {isVideo ? "video" : isAudio ? "audio" : isImage ? "photo" : "media"} file</label>
                    <input
                      id="admin-edit-media-file"
                      type="file"
                      accept={isVideo ? "video/*" : isAudio ? "audio/*" : isImage ? "image/*" : "video/*,audio/*,image/*"}
                      onChange={(e) => setFile(e.target.files[0] || null)}
                      style={styles.fileInput}
                      disabled={saving}
                    />
                    <p style={styles.helpText}>Large files upload in chunks. If you replace this, the old media file is removed.</p>
                  </div>

                  {isVideo && (
                    <div style={styles.fieldGroup}>
                      <label style={styles.label}>Replace artwork</label>
                      <div className="admin-edit-artwork-row">
                        <img
                          className="admin-edit-artwork-preview"
                          src={artworkPreview}
                          alt={`${artwork ? "Selected" : "Current"} artwork for ${mediaData.title}`}
                        />
                        <div className="admin-edit-artwork-control">
                          <input
                            id="admin-edit-media-artwork"
                            type="file"
                            accept="image/*"
                            onChange={(e) => setArtwork(e.target.files[0] || null)}
                            style={styles.fileInput}
                            disabled={saving}
                          />
                          {artwork && (
                            <button
                              type="button"
                              className="admin-edit-artwork-reset"
                              disabled={saving}
                              onClick={() => {
                                setArtwork(null);
                                const el = document.getElementById("admin-edit-media-artwork");
                                if (el) el.value = "";
                              }}
                            >
                              Keep current artwork
                            </button>
                          )}
                          <p style={styles.helpText}>Choose a poster or still image. It will be resized and stored as this item’s artwork.</p>
                        </div>
                      </div>
                    </div>
                  )}

                  {isAudio && <div style={styles.fieldGroup}>
                    <label style={styles.label}>Replace lyrics</label>
                    <input
                      id="admin-edit-media-lyrics"
                      type="file"
                      accept="application/json,.json"
                      onChange={(e) => setLyrics(e.target.files[0] || null)}
                      style={styles.fileInput}
                      disabled={saving}
                    />
                    <p style={styles.helpText}>Use Whisper JSON. Existing lyrics stay unchanged unless you choose a new file.</p>
                  </div>}

                  {isVideo && <div className="admin-edit-subtitle-panel">
                    <div className="admin-edit-subtitle-heading">
                      <div><strong>Subtitles</strong><p>Choose a language, then add or replace a track.</p></div>
                      <button type="button" style={styles.button("secondary", saving)} disabled={saving} onClick={() => setSubtitleSearchOpen(true)}>Find on SubDL</button>
                    </div>
                    {subtitleTracks.length > 0 && <div className="admin-edit-subtitle-tracks" aria-label="Current subtitle tracks">
                      {subtitleTracks.map((track) => <span key={track.id}><b>{formatLanguageLabel(track.language)}</b> · {track.title || `Track ${track.streamIndex + 1}`}</span>)}
                    </div>}
                    <p className="admin-edit-subtitle-hint">SubDL can add a shared track or replace an existing track in the same language. Save match details first to search by IMDb/TMDB ID.</p>
                    <label htmlFor="admin-edit-media-subtitle" className="admin-edit-subtitle-field-label">Upload a subtitle file</label>
                    <input
                      id="admin-edit-media-subtitle"
                      type="file"
                      accept=".vtt,.srt,.ass,.ssa,text/vtt,application/x-subrip"
                      onChange={(e) => setSubtitleFile(e.target.files[0] || null)}
                      style={styles.fileInput}
                      disabled={saving}
                    />
                    {subtitleFile && <div className="admin-edit-subtitle-options">
                      <label>Language
                        <select aria-label="Subtitle language" value={subtitleLanguage} onChange={(e) => { setSubtitleLanguage(e.target.value); setSubtitleTargetId(""); }} style={styles.input} disabled={saving}>
                          {["id", "en", "ja", "ko", "es", "fr", "und", ...subtitleTracks.map((track) => normalizeSubtitleLanguage(track.language))].filter((language, index, all) => all.indexOf(language) === index).map((language) => <option key={language} value={language}>{formatLanguageLabel(language)}</option>)}
                        </select>
                      </label>
                      <label>Save as
                        <select aria-label="Subtitle track" value={subtitleTargetId} onChange={(e) => setSubtitleTargetId(e.target.value)} style={styles.input} disabled={saving}>
                          <option value="">Add a new {formatLanguageLabel(subtitleLanguage)} track</option>
                          {subtitleTracks.filter((track) => normalizeSubtitleLanguage(track.language) === subtitleLanguage).map((track) => <option key={track.id} value={track.id}>Replace {track.title || `Track ${track.streamIndex + 1}`}</option>)}
                        </select>
                      </label>
                    </div>}
                    {subtitleFile && subtitleTargetId && <p className="admin-edit-subtitle-hint">The selected track keeps its place in the player; its subtitle file will be replaced when you save.</p>}
                  </div>}

                  {isAudio && (
                    <div style={styles.fieldGroup}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                        <div>
                          <label style={styles.label}>Editor Lirik (LRCLIB &amp; Sinkronisasi)</label>
                          <p style={{ ...styles.helpText, margin: 0 }}>Lihat, edit baris lirik per detik, atau ambil dari LRCLIB.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setLyricsModalOpen(true)}
                          disabled={saving}
                          style={{
                            ...styles.button("secondary", saving),
                            padding: "8px 14px",
                            fontWeight: 700,
                            cursor: saving ? "not-allowed" : "pointer",
                          }}
                        >
                          Buka Editor Lirik
                        </button>
                      </div>
                    </div>
                  )}

                  {(isAudio || isVideo) && <div style={styles.fieldGroup}>
                    <label style={styles.label}>
                      Terjemahkan {isVideo ? "Subtitle" : "Lirik"}
                    </label>
                    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
                      <select
                        value={targetLang}
                        onChange={(e) => setTargetLang(e.target.value)}
                        style={{ ...styles.input, width: "auto", minWidth: 200, flex: "1 1 200px" }}
                        disabled={translating || saving}
                      >
                        <option value="id">Bahasa Indonesia (Default)</option>
                        <option value="en">English</option>
                        <option value="ja">Japanese</option>
                        <option value="ko">Korean</option>
                        <option value="es">Spanish</option>
                        <option value="fr">French</option>
                      </select>
                      <button
                        type="button"
                        onClick={handleTranslate}
                        disabled={translating || saving}
                        style={{
                          ...styles.button("secondary", translating || saving),
                          padding: "10px 16px",
                          fontWeight: 700,
                          cursor: translating || saving ? "not-allowed" : "pointer",
                        }}
                      >
                        {translating ? "Menerjemahkan..." : "Terjemahkan"}
                      </button>
                    </div>
                    {translateNotice && (
                      <p
                        style={{
                          ...styles.helpText,
                          color: translateNotice.type === "error" ? "var(--danger)" : "var(--signal)",
                          fontWeight: 700,
                          marginTop: 8,
                        }}
                      >
                        {translateNotice.text}
                      </p>
                    )}
                    <p style={styles.helpText}>
                      Terjemahkan otomatis via Google Apps Script (hanya admin). Bahasa Indonesia dipilih secara default.
                    </p>
                  </div>}
                </div>
              </section>
            </div>
          </div>

          <div className="admin-modal-footer" style={styles.footer}>
            <button
              type="button"
              style={styles.button("secondary", saving)}
              disabled={saving}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !isDirty}
              style={styles.button("primary", saving || !isDirty)}
            >
              {saving && <span style={styles.spinner} />}
              {saving ? `Saving${progress === null ? "..." : ` ${progress}%`}` : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
      <LyricsEditorModal
        isOpen={lyricsModalOpen}
        media={mediaData}
        onClose={() => setLyricsModalOpen(false)}
        onSaved={() => {
          setTranslateNotice({ type: "success", text: "Lirik berhasil diperbarui!" });
        }}
      />
      {subtitleSearchOpen && <SubtitleSearchDialog media={mediaData} initialMatch={subtitleMatch} sharedTracks={subtitleTracks} onClose={() => setSubtitleSearchOpen(false)} onImported={(track) => {
        if (typeof track.id === "number") setSubtitleTracks((current) => [...current.filter((item) => item.id !== track.id), track]);
      }} />}
    </div>
  );
}
