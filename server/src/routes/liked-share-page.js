import { loadLikedShare, loadLikedTracks } from "./public-liked-music.js";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function publicBaseUrl(request) {
  const configured = process.env.PFS_PUBLIC_BASE_URL;
  if (configured) {
    try {
      const url = new URL(configured);
      if (["http:", "https:"].includes(url.protocol)) return url.origin;
    } catch {}
  }
  const scheme = request.headers["x-forwarded-proto"] === "https" ? "https" : request.protocol === "https" ? "https" : "http";
  const host = String(request.headers.host || "").replace(/[^A-Za-z0-9.:[\]-]/g, "");
  return `${scheme}://${host}`;
}

export default async function (fastify) {
  fastify.get("/:token", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("Referrer-Policy", "no-referrer");
    const token = String(request.params.token || "");
    const share = await loadLikedShare(fastify, token);
    if (!share) return reply.code(404).type("text/plain").send("Shared collection not found");
    const tracks = await loadLikedTracks(fastify, share);
    const base = publicBaseUrl(request);
    const url = `${base}/share/likes/${token}`;
    const appUrl = `${base}/shared/likes/${token}`;
    const title = share.embed_enabled ? `${share.username}'s Favorites · Dogmedia` : "Favorites · Dogmedia";
    const description = tracks.length
      ? `${tracks.length} favorite tracks · ${tracks.slice(0, 3).map((track) => track.title).join(", ")}`
      : "A shared music collection on Dogmedia";
    const list = tracks.slice(0, 12).map((track) => `<li><strong>${escapeHtml(track.title)}</strong>${share.embed_enabled && track.artists ? `<span>${escapeHtml(track.artists)}</span>` : ""}</li>`).join("");
    return reply.type("text/html; charset=utf-8").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="description" content="${escapeHtml(description)}">
<meta property="og:type" content="music.playlist"><meta property="og:site_name" content="Dogmedia">
<meta property="og:title" content="${escapeHtml(title)}"><meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(url)}"><meta property="og:image" content="${escapeHtml(`${base}/dogmedia-mark-512.png`)}">
<meta name="twitter:card" content="summary"><meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}"><link rel="canonical" href="${escapeHtml(url)}">
<title>${escapeHtml(title)}</title><style>
body{margin:0;min-height:100vh;background:#141414;color:#f5f5f5;font:16px system-ui,sans-serif;display:grid;place-items:center;padding:24px;box-sizing:border-box}
main{width:min(100%,640px);background:#202020;border:1px solid #383838;border-radius:20px;overflow:hidden}
header{padding:28px;border-bottom:1px solid #383838}img{width:52px;height:52px}h1{margin:16px 0 4px;font-size:28px}p{margin:0;color:#aaa}
ol{margin:0;padding:0;list-style:none;max-height:420px;overflow:auto}li{padding:12px 28px;border-bottom:1px solid #303030;display:flex;flex-direction:column;gap:3px}li span{color:#aaa;font-size:13px}
footer{padding:20px 28px}a{display:inline-block;background:#e11d48;color:white;text-decoration:none;padding:11px 16px;border-radius:9px;font-weight:700}
</style></head><body><main><header><img src="/dogmedia-mark-96.png" alt=""><h1>${share.embed_enabled ? `${escapeHtml(share.username)}'s Favorites` : "Favorites"}</h1><p>${tracks.length} tracks shared on Dogmedia</p></header>
<ol>${list || "<li>No favorites shared yet.</li>"}</ol><footer><a href="${escapeHtml(appUrl)}">Open collection</a></footer></main></body></html>`);
  });
}
