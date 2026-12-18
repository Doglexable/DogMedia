import { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBookmark } from "@fortawesome/free-solid-svg-icons/faBookmark";
import { faMusic } from "@fortawesome/free-solid-svg-icons/faMusic";
import { faPause } from "@fortawesome/free-solid-svg-icons/faPause";
import { faPlay } from "@fortawesome/free-solid-svg-icons/faPlay";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { NewLogoMark } from "../components/new-logo-mark";
import "./shared-liked-music.css";

export default function SharedLikedMusic({ embed = false }) {
  const { token } = useParams();
  const audioRef = useRef(null);
  const [state, setState] = useState({ loading: true, tracks: [], trackCount: 0, ownerDisplayName: "", allowPreview: false, error: "" });
  const [activeId, setActiveId] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [loadingId, setLoadingId] = useState(null);
  const [playbackError, setPlaybackError] = useState("");

  useEffect(() => {
    let cancelled = false;
    audioRef.current?.pause();
    setState((current) => ({ ...current, loading: true, error: "" }));
    setActiveId(null);
    setPlaying(false);
    api(`/api/public/liked-music/${encodeURIComponent(token)}`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Shared list not found");
        if (!cancelled) setState({ loading: false, tracks: data.tracks || (data.titles || []).map((title, index) => ({ id: `legacy-${index}`, title, artists: "", previewAvailable: false })), trackCount: data.trackCount ?? data.titles?.length ?? 0,
          ownerDisplayName: data.ownerDisplayName || "", allowPreview: Boolean(data.allowPreview), error: "" });
      })
      .catch((error) => { if (!cancelled) setState((current) => ({ ...current, loading: false, error: error.message })); });
    return () => { cancelled = true; audioRef.current?.pause(); };
  }, [token]);

  const togglePreview = async (track) => {
    const audio = audioRef.current;
    if (!audio || !track.previewAvailable) return;
    setPlaybackError("");
    if (activeId === track.id) {
      if (playing) { audio.pause(); setPlaying(false); return; }
      try { await audio.play(); setPlaying(true); }
      catch { setPlaybackError("Tap play again to start the preview."); }
      return;
    }
    setLoadingId(track.id);
    try {
      const response = await api(`/api/public/liked-music/${encodeURIComponent(token)}/preview-session`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mediaId: track.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Preview unavailable");
      audio.pause();
      audio.src = data.streamUrl;
      setActiveId(track.id);
      setPlaying(false);
      try { await audio.play(); setPlaying(true); }
      catch { setPlaybackError("Tap play again to start the preview."); }
    } catch (error) { setPlaybackError(error.message || "Preview unavailable"); }
    finally { setLoadingId(null); }
  };

  return (
    <main className={embed ? "liked-share liked-share--embed" : "liked-share liked-share--page"}>
      <section className="liked-share-card" aria-label="Shared favorite music">
        <header className="liked-share-header">
          <div className="liked-share-brand">
            {embed ? <a href="/" target="_blank" rel="noreferrer" aria-label="Dogmedia home"><NewLogoMark decorative showName={false} /></a>
              : <Link to="/" aria-label="Dogmedia home"><NewLogoMark decorative showName={false} /></Link>}
            <span>Dogmedia</span>
          </div>
          <div className="liked-share-heading">
            <div className="liked-share-mark"><FontAwesomeIcon icon={faBookmark} /></div>
            <div><p>Shared collection</p><h1>{state.ownerDisplayName ? `${state.ownerDisplayName}'s Favorites` : "Favorites"}</h1>
              <span>{state.trackCount} tracks · {state.allowPreview ? "30-second previews" : "Titles only"}</span></div>
          </div>
        </header>

        {state.loading ? <p className="liked-share-message" role="status">Loading favorites…</p>
          : state.error ? <p className="liked-share-message liked-share-message--error" role="alert">{state.error}</p>
          : state.tracks.length === 0 ? <div className="liked-share-message"><FontAwesomeIcon icon={faMusic} /><p>No favorites are currently shared.</p></div>
          : <ol className="liked-share-tracks">
            {state.tracks.map((track, index) => (
              <li key={track.id} className={activeId === track.id ? "liked-share-track liked-share-track--active" : "liked-share-track"}>
                <span className="liked-share-number">{String(index + 1).padStart(2, "0")}</span>
                <span className="liked-share-artwork">{track.artworkUrl ? <img src={track.artworkUrl} alt="" loading="lazy" /> : <FontAwesomeIcon icon={faMusic} />}</span>
                <span className="liked-share-track-copy"><strong>{track.title}</strong><small>{track.artists || "Unknown artist"}</small></span>
                {track.previewAvailable && <button type="button" className="liked-share-play" aria-label={`${playing && activeId === track.id ? "Pause" : "Play"} preview of ${track.title}`}
                  disabled={loadingId === track.id} onClick={() => togglePreview(track)}>
                  {loadingId === track.id ? "…" : <FontAwesomeIcon icon={playing && activeId === track.id ? faPause : faPlay} />}
                </button>}
              </li>
            ))}
          </ol>}
        {playbackError && <p className="liked-share-playback-error" role="alert">{playbackError}</p>}
        <audio ref={audioRef} onEnded={() => setPlaying(false)} onPause={() => setPlaying(false)} />
        <footer className="liked-share-footer">
          {embed ? <a href={`/shared/likes/${token}`} target="_blank" rel="noreferrer">Open in Dogmedia ↗</a>
            : <Link to="/">Explore Dogmedia ↗</Link>}
        </footer>
      </section>
    </main>
  );
}
