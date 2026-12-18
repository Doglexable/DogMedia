import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import likesRoutes from "./likes.js";

describe("favorite share settings", () => {
  it("creates embed links with preview off, enables preview explicitly, and revokes the link", async () => {
    let share = null;
    const app = Fastify();
    app.decorate("pg", { async query(sql, params) {
      if (sql.includes("SELECT embed_enabled, allow_preview FROM liked_music_shares")) return { rows: share ? [{ embed_enabled: share.embedEnabled, allow_preview: share.allowPreview }] : [] };
      if (sql.includes("INSERT INTO liked_music_shares")) {
        share = { tokenHash: params[1], embedEnabled: true, allowPreview: false };
        return { rows: [] };
      }
      if (sql.includes("UPDATE liked_music_shares SET allow_preview")) {
        if (!share?.embedEnabled) return { rows: [] };
        share.allowPreview = params[1];
        return { rows: [{ allow_preview: share.allowPreview }] };
      }
      if (sql.includes("DELETE FROM liked_music_shares")) { share = null; return { rows: [] }; }
      throw new Error(`Unexpected query: ${sql}`);
    } });
    app.addHook("onRequest", async (request) => { request.user = { id: 4 }; });
    await app.register(likesRoutes, { prefix: "/api/likes" });
    try {
      expect((await app.inject("/api/likes/share")).json()).toEqual({ enabled: false, embedEnabled: false, allowPreview: false });
      expect((await app.inject({ method: "PATCH", url: "/api/likes/share", payload: { allowPreview: true } })).statusCode).toBe(404);
      const created = await app.inject({ method: "POST", url: "/api/likes/share" });
      expect(created.json()).toMatchObject({ enabled: true, embedEnabled: true, allowPreview: false });
      expect(created.json().token).toHaveLength(43);
      expect(share.tokenHash).not.toBe(created.json().token);
      expect((await app.inject({ method: "PATCH", url: "/api/likes/share", payload: { allowPreview: true } })).json()).toEqual({ enabled: true, allowPreview: true });
      expect((await app.inject("/api/likes/share")).json()).toEqual({ enabled: true, embedEnabled: true, allowPreview: true });
      share.embedEnabled = false;
      expect((await app.inject({ method: "PATCH", url: "/api/likes/share", payload: { allowPreview: true } })).statusCode).toBe(404);
      share.embedEnabled = true;
      const rotated = await app.inject({ method: "POST", url: "/api/likes/share" });
      expect(rotated.json().allowPreview).toBe(false);
      expect(rotated.json().token).not.toBe(created.json().token);
      expect((await app.inject({ method: "DELETE", url: "/api/likes/share" })).json()).toEqual({ enabled: false });
    } finally { await app.close(); }
  });
});
