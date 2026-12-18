import { useEffect, useState } from "react";
import { api } from "../api";

export function StreamTokenManager({ active }) {
  const [tokens, setTokens] = useState([]);
  const [name, setName] = useState("Discord bot");
  const [password, setPassword] = useState("");
  const [createdToken, setCreatedToken] = useState("");
  const [confirmId, setConfirmId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!active) {
      setCreatedToken("");
      setPassword("");
      return;
    }
    let cancelled = false;
    api("/api/stream-tokens")
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load tokens");
        if (!cancelled) setTokens(data.tokens || []);
      })
      .catch((cause) => { if (!cancelled) setError(cause.message); });
    return () => { cancelled = true; };
  }, [active]);

  const createToken = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await api("/api/stream-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), password }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create token");
      const { token, ...metadata } = data;
      setTokens((current) => [metadata, ...current]);
      setCreatedToken(token);
      setPassword("");
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };

  const revokeToken = async (id) => {
    setBusy(true);
    setError("");
    try {
      const response = await api(`/api/stream-tokens/${id}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not revoke token");
      setTokens((current) => current.filter((token) => token.id !== id));
      setConfirmId(null);
      setCreatedToken("");
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };

  if (!active) return null;
  return (
    <section className="profile-modal-section-group stream-token-manager" aria-label="Bot stream tokens" onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}>
      <div className="profile-modal-section-title">
        <strong>Bot stream tokens</strong>
        <small className="profile-modal-help">Read-only access to your permitted media. Store the token in your bot’s environment, never in its source code.</small>
      </div>
      <div className="profile-modal-field">
        <label className="profile-modal-label" htmlFor="stream-token-name">Token name</label>
        <input id="stream-token-name" className="profile-modal-input" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="profile-modal-field">
        <label className="profile-modal-label" htmlFor="stream-token-password">Current password</label>
        <input id="stream-token-password" className="profile-modal-input" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
      </div>
      <button type="button" className="profile-modal-btn profile-modal-btn-primary" disabled={busy || !name.trim() || !password || tokens.length >= 5} onClick={createToken}>Create token</button>
      {createdToken && (
        <div className="stream-token-reveal" role="status">
          <strong>Copy this token now. It is shown only once.</strong>
          <code>{createdToken}</code>
          <button type="button" className="profile-modal-btn profile-modal-btn-secondary" onClick={() => navigator.clipboard.writeText(createdToken).catch(() => setError("Copy failed. Select the token manually."))}>Copy token</button>
        </div>
      )}
      {error && <div role="alert" className="profile-modal-alert profile-modal-alert-error">{error}</div>}
      <div className="stream-token-list">
        {tokens.map((token) => (
          <div className="stream-token-row" key={token.id}>
            <span><strong>{token.name}</strong><small>{new Date(token.created_at).toLocaleDateString()}</small></span>
            {confirmId === token.id ? (
              <span className="stream-token-row-actions">
                <button type="button" disabled={busy} onClick={() => revokeToken(token.id)}>Confirm revoke</button>
                <button type="button" disabled={busy} onClick={() => setConfirmId(null)}>Cancel</button>
              </span>
            ) : <button type="button" disabled={busy} onClick={() => setConfirmId(token.id)}>Revoke</button>}
          </div>
        ))}
      </div>
      <small className="profile-modal-help">Use <code>Authorization: Bearer TOKEN</code> with <code>/api/bot/media</code> and the <code>streamUrl</code> returned for each item. Range requests are supported.</small>
    </section>
  );
}
