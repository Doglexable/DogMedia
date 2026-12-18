import { useEffect, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { api } from "../api";
import { useModalScrollLock } from "../utils/modal-scroll-lock";
import "./favorite-share-dialog.css";

export function FavoriteShareDialog({ onClose }) {
  useModalScrollLock();
  const [status, setStatus] = useState({ loading: true, enabled: false, embedEnabled: false, allowPreview: false });
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    api("/api/likes/share")
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load share settings");
        if (!cancelled) setStatus({ loading: false, ...data });
      })
      .catch((error) => { if (!cancelled) { setStatus((current) => ({ ...current, loading: false })); setMessage(error.message); } });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const shareUrl = token ? `${window.location.origin}/share/likes/${token}` : "";
  const embedUrl = token ? `${window.location.origin}/embed/likes/${token}` : "";
  const embedCode = embedUrl ? `<iframe src="${embedUrl}" title="Dogmedia Favorites" width="400" height="500" loading="lazy" allow="autoplay" style="border:0;border-radius:12px"></iframe>` : "";

  const copy = async (value, label) => {
    try { await navigator.clipboard.writeText(value); setMessage(`${label} copied.`); }
    catch { setMessage("Copy failed. Select the text and copy it manually."); }
  };

  const rotate = async () => {
    setBusy(true); setMessage("");
    try {
      const response = await api("/api/likes/share", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create link");
      setStatus({ loading: false, enabled: true, embedEnabled: true, allowPreview: false });
      setToken(data.token);
      setConfirm("");
      setMessage("New link ready. Copy it now; it will not be shown again after closing this dialog.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };

  const setPreview = async (allowPreview) => {
    setBusy(true); setMessage("");
    try {
      const response = await api("/api/likes/share", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ allowPreview }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update preview access");
      setStatus((current) => ({ ...current, allowPreview: data.allowPreview }));
      setMessage(allowPreview ? "30-second previews are now public to anyone with the link." : "Audio previews are off.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };

  const revoke = async () => {
    setBusy(true); setMessage("");
    try {
      const response = await api("/api/likes/share", { method: "DELETE" });
      if (!response.ok) throw new Error("Could not revoke link");
      setStatus({ loading: false, enabled: false, embedEnabled: false, allowPreview: false });
      setToken(""); setConfirm(""); setMessage("Share link revoked.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };

  return <div className="favorite-share-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="favorite-share-dialog" role="dialog" aria-modal="true" aria-labelledby="favorite-share-title">
      <header><div><p>Favorites</p><h2 id="favorite-share-title">Share collection</h2></div>
        <button type="button" aria-label="Close" onClick={onClose}><FontAwesomeIcon icon={faXmark} /></button></header>
      <div className="favorite-share-content">
        <p>Share your favorite song list as a link or compact widget. Your library files stay private unless you turn on audio previews.</p>
        {status.loading ? <p role="status">Loading share settings…</p> : <>
          <div className="favorite-share-row"><div><strong>Share link</strong><small>{status.enabled ? "Active" : "Off"}</small></div>
            {!status.enabled ? <button type="button" disabled={busy} onClick={rotate}>Create link</button>
              : confirm === "rotate" ? <span><button type="button" disabled={busy} onClick={rotate}>Confirm rotation</button><button type="button" onClick={() => setConfirm("")}>Cancel</button></span>
                : <button type="button" disabled={busy} onClick={() => setConfirm("rotate")}>Rotate link</button>}</div>
          {status.enabled && <>
            <div className="favorite-share-row"><div><strong>30-second audio previews</strong><small>Anyone with the link can listen to and save the previews.</small></div>
              <button type="button" role="switch" aria-checked={status.allowPreview} disabled={busy || !status.embedEnabled} onClick={() => setPreview(!status.allowPreview)}>{status.allowPreview ? "On" : "Off"}</button></div>
            {token ? <>
              <label>Share URL<input readOnly value={shareUrl} onFocus={(event) => event.target.select()} /></label>
              <button type="button" disabled={busy} onClick={() => copy(shareUrl, "Share link")}>Copy link</button>
              <label>Embed code<textarea readOnly rows={3} value={embedCode} onFocus={(event) => event.target.select()} /></label>
              <button type="button" disabled={busy} onClick={() => copy(embedCode, "Embed code")}>Copy embed code</button>
            </> : <p className="favorite-share-hint">{status.embedEnabled ? "Your existing link is active. Rotate it to reveal a new copyable link; the old link will stop working." : "This older link still shares titles only. Rotate it to enable the new embed and preview options; the old link will stop working."}</p>}
            <div className="favorite-share-revoke">{confirm === "revoke" ? <><span>Revoke this link and all previews?</span><button type="button" disabled={busy} onClick={revoke}>Confirm revoke</button><button type="button" onClick={() => setConfirm("")}>Cancel</button></>
              : <button type="button" disabled={busy} onClick={() => setConfirm("revoke")}>Revoke share link</button>}</div>
          </>}
        </>}
        {message && <p className="favorite-share-status" role="status">{message}</p>}
      </div>
    </section>
  </div>;
}
