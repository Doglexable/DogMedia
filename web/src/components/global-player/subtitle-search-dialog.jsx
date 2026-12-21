import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../../api";
import { useAccess } from "../../access-context";
import { useModalScrollLock } from "../../utils/modal-scroll-lock";
import { ConfirmationDialog } from "../confirmation-dialog";
import { formatLanguageLabel } from "./subtitles-menu";
import { normalizeSubtitleLanguage } from "../../utils/subtitle-language";
import "./subtitle-search-dialog.css";

export function SubtitleSearchDialog({ media, initialMatch = null, sharedTracks = null, onClose, onImported }) {
  const access = useAccess();
  const titleId = useId();
  const [title, setTitle] = useState(initialMatch?.seriesTitle || media?.title || "");
  const titleEditedRef = useRef(false);
  const sharePanelRef = useRef(null);
  const [queryMode, setQueryMode] = useState(initialMatch ? "title" : "metadata");
  const [originalFilename, setOriginalFilename] = useState(media?.original_filename || "");
  const [type, setType] = useState(initialMatch?.type || (media?.content_kind === "video_episode" ? "tv" : "movie"));
  const [languages, setLanguages] = useState("id,en");
  const [season, setSeason] = useState(initialMatch?.season || "");
  const [episode, setEpisode] = useState(initialMatch?.episode || "");
  const [absoluteEpisode, setAbsoluteEpisode] = useState(initialMatch?.absoluteEpisode || "");
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(null);
  const [message, setMessage] = useState("");
  const [shareCandidate, setShareCandidate] = useState(null);
  const [shareTargetId, setShareTargetId] = useState("");
  const [confirmShare, setConfirmShare] = useState(false);
  const [availableTracks, setAvailableTracks] = useState([]);
  const [tracksReady, setTracksReady] = useState(false);
  useModalScrollLock(true);

  useEffect(() => { if (shareCandidate) sharePanelRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, [shareCandidate]);

  useEffect(() => {
    let active = true;
    api(`/api/media/${media.id}/subtitle-match`).then((response) => response.ok ? response.json() : null).then((match) => {
      if (!active || !match) return;
      setOriginalFilename(match.originalFilename || "");
      if (initialMatch) return;
      if (!titleEditedRef.current) setTitle(match.title || media.title || "");
      setType(match.type || "movie");
      setSeason(match.season || "");
      setEpisode(match.episode || "");
      setAbsoluteEpisode(match.absoluteEpisode || "");
    }).catch(() => {});
    return () => { active = false; };
  }, [initialMatch, media.id, media.title]);

  useEffect(() => {
    let active = true;
    Promise.all([
      sharedTracks ? Promise.resolve(sharedTracks) : api(`/api/media/${media.id}/subtitles`).then((response) => response.ok ? response.json() : []),
      api(`/api/media/${media.id}/my-subtitles`).then((response) => response.ok ? response.json() : []),
    ]).then(([shared, personal]) => {
      if (active) {
        setAvailableTracks([...(Array.isArray(shared) ? shared : []), ...(Array.isArray(personal) ? personal : [])]);
        setTracksReady(true);
      }
    }).catch(() => { if (active) setMessage("Could not load the current subtitle languages. Try reopening search."); });
    return () => { active = false; };
  }, [media.id, sharedTracks]);

  async function search(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setItems([]);
    try {
      const params = new URLSearchParams({ languages, type });
      if (queryMode === "title") params.set("title", title.trim());
      if (queryMode === "filename") params.set("strategy", "filename");
      if (season) params.set("season", season);
      if (episode) params.set("episode", episode);
      else if (absoluteEpisode) params.set("absoluteEpisode", absoluteEpisode);
      const response = await api(`/api/media/${media.id}/subtitle-candidates?${params}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Search failed");
      setItems(data.items || []);
      if (!data.items?.length) setMessage("No matching subtitles found. Try another title or language.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  async function importCandidate(item, share = false, replaceId = "") {
    setImporting(item.lookupId);
    setMessage("");
    try {
      const response = await api(`/api/media/${media.id}/subtitle-candidates/import`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lookupId: item.lookupId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Import failed");
      let track = data;
      if (share) {
        const subtitleId = String(data.id).replace(/^mine:/, "");
        const promoted = await api(`/api/media/${media.id}/my-subtitles/${subtitleId}/promote`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(replaceId ? { replaceId } : {}),
        });
        track = await promoted.json();
        if (!promoted.ok) throw new Error(track.error || "Could not share subtitle");
      }
      onImported(track);
      onClose();
    } catch (error) { setMessage(error.message); }
    finally { setImporting(null); setShareCandidate(null); setConfirmShare(false); }
  }

  const isAdmin = access?.tier >= 100;
  const matchingSharedTracks = shareCandidate
    ? availableTracks.filter((track) => typeof track.id === "number" && normalizeSubtitleLanguage(track.language) === normalizeSubtitleLanguage(shareCandidate.language))
    : [];
  const selectedShareTarget = matchingSharedTracks.find((track) => String(track.id) === shareTargetId);

  return createPortal(<div
    className="subtitle-search-overlay"
    onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }}
  >
    <section className="subtitle-search-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header><h2 id={titleId}>Find subtitles</h2><button type="button" onClick={onClose} aria-label="Close subtitle search">×</button></header>
      <p>Choose a subtitle for this video. The title and search details are sent to SubDL when you search.</p>
      <form onSubmit={search}>
        <label>Search using<select value={queryMode} onChange={(event) => setQueryMode(event.target.value)}><option value="metadata">Saved match details</option><option value="title">Title</option>{originalFilename && <option value="filename">Original filename</option>}</select></label>
        {queryMode === "filename" ? <p>Original filename: {originalFilename}</p> : <label>Title<input value={title} onChange={(event) => { titleEditedRef.current = true; setTitle(event.target.value); setQueryMode("title"); }} maxLength={160} required={queryMode === "title"} autoFocus /></label>}
        <label>Type<select value={type} onChange={(event) => setType(event.target.value)}><option value="movie">Film</option><option value="tv">Series / anime</option></select></label>
        <label>Languages <span>(comma separated: id,en,ja)</span><input value={languages} onChange={(event) => setLanguages(event.target.value)} required /></label>
        {type === "tv" && <div className="subtitle-search-numbers">
          <label>Season<input type="number" min="1" value={season} onChange={(event) => setSeason(event.target.value)} /></label>
          <label>Episode<input type="number" min="1" value={episode} onChange={(event) => setEpisode(event.target.value)} /></label>
          <label>Absolute episode<input type="number" min="1" value={absoluteEpisode} onChange={(event) => setAbsoluteEpisode(event.target.value)} /></label>
        </div>}
        <button type="submit" disabled={busy || (queryMode === "title" && !title.trim())}>{busy ? "Searching…" : "Search SubDL"}</button>
      </form>
      {message && <p role="status">{message}</p>}
      <div className="subtitle-search-results">
        {items.map((item) => {
          const exists = availableTracks.some((track) => normalizeSubtitleLanguage(track.language) === normalizeSubtitleLanguage(item.language));
          return <article key={item.lookupId}>
          <div><strong>{item.title}</strong><small>{formatLanguageLabel(item.language)} · {item.format.toUpperCase()}{item.season ? ` · S${item.season}` : ""}{item.episode ? ` E${item.episode}` : ""}{item.hearingImpaired ? " · Hearing impaired" : ""}</small>{item.release && <small>{item.release}</small>}{item.match === "review" && <small>Check the episode before importing.</small>}</div>
          <div className="subtitle-search-actions">
            <button type="button" disabled={Boolean(importing) || (!isAdmin && (!tracksReady || exists))} onClick={() => importCandidate(item)}>{importing === item.lookupId ? "Importing…" : !isAdmin && exists ? "Language available" : "Use personally"}</button>
            {isAdmin && <button type="button" disabled={Boolean(importing)} onClick={() => { setShareCandidate(item); setShareTargetId(""); }}>Add or replace for everyone</button>}
          </div>
        </article>;
        })}
      </div>
      {shareCandidate && <div className="subtitle-search-share-panel" ref={sharePanelRef}>
        <strong>{formatLanguageLabel(shareCandidate.language)} subtitle for everyone</strong>
        <label>Save as
          <select value={shareTargetId} onChange={(event) => setShareTargetId(event.target.value)}>
            <option value="">Add a new track</option>
            {matchingSharedTracks.map((track) => <option key={track.id} value={track.id}>Replace {track.title || `Track ${track.streamIndex + 1}`}</option>)}
          </select>
        </label>
        <p>{selectedShareTarget ? `This will replace “${selectedShareTarget.title}” and keep its position in the player.` : "This will add another selectable subtitle track."}</p>
        <div><button type="button" onClick={() => setShareCandidate(null)}>Cancel</button><button type="button" disabled={Boolean(importing)} onClick={() => setConfirmShare(true)}>{selectedShareTarget ? "Review replacement" : "Review sharing"}</button></div>
      </div>}
      <ConfirmationDialog confirmation={confirmShare && shareCandidate ? {
        title: selectedShareTarget ? `Replace ${formatLanguageLabel(shareCandidate.language)} subtitle?` : "Share this subtitle with everyone?",
        description: shareCandidate.title,
        impact: selectedShareTarget ? `“${selectedShareTarget.title}” will be replaced for everyone who can access this video.` : "All accounts with access to this video can select the new subtitle.",
        confirmLabel: selectedShareTarget ? "Replace subtitle" : "Import and share",
      } : null} onCancel={() => setConfirmShare(false)} onConfirm={() => importCandidate(shareCandidate, true, shareTargetId)} />
    </section>
  </div>, document.body);
}
