import { useEffect, useState } from "react";
import { api } from "../api";

export function SubtitleProviderSettings() {
  const [configured, setConfigured] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    api("/api/subtitle-provider/subdl").then((response) => response.json()).then((data) => {
      if (active) setConfigured(Boolean(data.configured));
    }).catch(() => { if (active) setMessage("Could not load SubDL status."); });
    return () => { active = false; };
  }, []);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await api("/api/subtitle-provider/subdl", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey: key.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save key");
      setConfigured(true);
      setKey("");
      setMessage("SubDL key saved. You can now search from a video player.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true);
    setMessage("");
    try {
      const response = await api("/api/subtitle-provider/subdl", { method: "DELETE" });
      if (!response.ok) throw new Error("Could not remove key");
      setConfigured(false);
      setMessage("SubDL key removed. Previously imported subtitles remain available.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  return <div className="subtitle-provider-settings">
    <h3>SubDL subtitles</h3>
    <p>Use your own free <a href="https://subdl.com/developers" target="_blank" rel="noreferrer">SubDL API key</a> to find film and anime subtitles. Get this key from SubDL; it is different from the server&apos;s SUBTITLE_CREDENTIAL_KEY in .env. Searches send the title or original filename to SubDL only when you press Search. Your key is stored encrypted on the server and never shown again.</p>
    <p>Status: {configured ? "Connected" : "Not connected"}</p>
    <form onSubmit={save}>
      <label htmlFor="subdl-api-key">{configured ? "Replace API key" : "API key"}</label>
      <input id="subdl-api-key" type="password" value={key} onChange={(event) => setKey(event.target.value)} autoComplete="off" minLength={8} maxLength={512} required />
      <button type="submit" disabled={busy || !key.trim()}>{busy ? "Verifying…" : "Verify and save key"}</button>
    </form>
    {configured && <button type="button" onClick={remove} disabled={busy}>Remove key</button>}
    {message && <p role="status">{message}</p>}
  </div>;
}
