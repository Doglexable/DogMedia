import { useEffect, useState } from "react";
import { api } from "../api";

export function SubtitleProviderSettings() {
  const [configured, setConfigured] = useState(null);

  useEffect(() => {
    let active = true;
    api("/api/subtitle-provider/subdl")
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (active) setConfigured(data ? Boolean(data.configured) : false); })
      .catch(() => { if (active) setConfigured(false); });
    return () => { active = false; };
  }, []);

  return <div className="subtitle-provider-settings">
    <h3>SubDL subtitles</h3>
    <p>Search film and anime subtitles from a video player. The title or original filename is sent to SubDL only when you press Search.</p>
    <p role="status">{configured === null ? "Checking availability…" : configured ? "SubDL is ready on this server." : "SubDL is not configured on this server. Ask the administrator to set SUBDL_API_KEY."}</p>
  </div>;
}
