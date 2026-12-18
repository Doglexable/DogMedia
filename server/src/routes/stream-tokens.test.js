import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { hashPassword } from "../password.js";
import streamTokenRoutes from "./stream-tokens.js";
import { hashStreamToken } from "../stream-token.js";

describe("stream token management", () => {
  it("requires the current password, stores only a hash, lists metadata, and revokes tokens", async () => {
    const passwordHash = await hashPassword("correct secure password");
    const tokens = [];
    const attempts = new Map();
    const app = Fastify();
    app.decorate("redis", {
      async get(key) { return attempts.get(key) || null; },
      async incr(key) { const value = Number(attempts.get(key) || 0) + 1; attempts.set(key, value); return value; },
      async expire() {},
      async del(key) { attempts.delete(key); },
    });
    app.decorate("pg", { async query(sql, params) {
      if (sql.includes("SELECT password_hash")) return { rows: [{ password_hash: passwordHash }] };
      if (sql.includes("COUNT(*)")) return { rows: [{ count: tokens.filter((token) => !token.revoked_at).length }] };
      if (sql.includes("INSERT INTO stream_tokens")) {
        const row = { id: 1, name: params[1], token_hash: params[2], session_version: params[3], created_at: new Date().toISOString(), revoked_at: null };
        tokens.push(row);
        return { rows: [{ id: row.id, name: row.name, created_at: row.created_at }] };
      }
      if (sql.includes("UPDATE stream_tokens")) {
        const token = tokens.find((item) => String(item.id) === String(params[0]) && !item.revoked_at);
        if (token) token.revoked_at = new Date().toISOString();
        return { rows: token ? [{ id: token.id }] : [] };
      }
      if (sql.includes("SELECT id, name, created_at")) return { rows: tokens.filter((token) => !token.revoked_at).map(({ id, name, created_at }) => ({ id, name, created_at })) };
      throw new Error(`Unexpected query: ${sql}`);
    } });
    app.addHook("onRequest", async (request) => { request.user = { id: 4, session_version: 2 }; });
    await app.register(streamTokenRoutes, { prefix: "/api/stream-tokens" });
    try {
      const wrong = await app.inject({ method: "POST", url: "/api/stream-tokens", payload: { name: "Discord", password: "wrong" } });
      expect(wrong.statusCode).toBe(403);
      const created = await app.inject({ method: "POST", url: "/api/stream-tokens", payload: { name: "Discord", password: "correct secure password" } });
      expect(created.statusCode).toBe(201);
      const rawToken = created.json().token;
      expect(rawToken).toMatch(/^pfs_bot_[A-Za-z0-9_-]{43}$/);
      expect(tokens[0].token_hash).toBe(hashStreamToken(rawToken));
      expect(tokens[0].session_version).toBe(2);
      expect(JSON.stringify(tokens)).not.toContain(rawToken);
      const listed = await app.inject("/api/stream-tokens");
      expect(listed.json().tokens).toEqual([{ id: 1, name: "Discord", created_at: tokens[0].created_at }]);
      expect((await app.inject({ method: "DELETE", url: "/api/stream-tokens/1" })).statusCode).toBe(200);
      expect((await app.inject("/api/stream-tokens")).json().tokens).toEqual([]);
    } finally { await app.close(); }
  });
});
