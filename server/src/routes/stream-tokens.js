import { createStreamToken, hashStreamToken } from "../stream-token.js";
import { matchesPassword } from "../password.js";

export default async function (fastify) {
  fastify.get("/", async (request) => {
    const { rows } = await fastify.pg.query(
      `SELECT id, name, created_at FROM stream_tokens
       WHERE user_id = $1 AND session_version = $2 AND revoked_at IS NULL ORDER BY created_at DESC`,
      [request.user.id, Number(request.user.session_version ?? 0)]
    );
    return { tokens: rows };
  });

  fastify.post("/", async (request, reply) => {
    const name = typeof request.body?.name === "string" ? request.body.name.trim() : "";
    const password = request.body?.password;
    if (!name || name.length > 80) return reply.code(400).send({ error: "Token name must be 1–80 characters" });
    if (typeof password !== "string") return reply.code(400).send({ error: "Current password required" });
    const attemptKey = `auth:stream-token-attempts:${request.user.id}`;
    if (Number(await fastify.redis.get(attemptKey)) >= 10) {
      return reply.code(429).send({ error: "Too many password attempts; retry later" });
    }
    const { rows: users } = await fastify.pg.query("SELECT password_hash FROM users WHERE id = $1", [request.user.id]);
    if (!users[0] || !await matchesPassword(password, users[0].password_hash)) {
      const attempts = await fastify.redis.incr(attemptKey);
      if (attempts === 1) await fastify.redis.expire(attemptKey, 300);
      return reply.code(403).send({ error: "Current password incorrect" });
    }
    await fastify.redis.del(attemptKey);
    const { rows: countRows } = await fastify.pg.query(
      "SELECT COUNT(*)::int AS count FROM stream_tokens WHERE user_id = $1 AND session_version = $2 AND revoked_at IS NULL",
      [request.user.id, Number(request.user.session_version ?? 0)]
    );
    if (Number(countRows[0]?.count) >= 5) return reply.code(409).send({ error: "Revoke an existing token before creating another" });
    const token = createStreamToken();
    const { rows } = await fastify.pg.query(
      "INSERT INTO stream_tokens (user_id, name, token_hash, session_version) VALUES ($1, $2, $3, $4) RETURNING id, name, created_at",
      [request.user.id, name, hashStreamToken(token), Number(request.user.session_version ?? 0)]
    );
    reply.header("Cache-Control", "no-store");
    return reply.code(201).send({ ...rows[0], token });
  });

  fastify.delete("/:id", async (request, reply) => {
    if (!/^\d+$/.test(request.params.id)) return reply.code(400).send({ error: "Invalid token id" });
    const { rows } = await fastify.pg.query(
      `UPDATE stream_tokens SET revoked_at = NOW()
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id`,
      [request.params.id, request.user.id]
    );
    if (!rows.length) return reply.code(404).send({ error: "Token not found" });
    return { ok: true };
  });
}
