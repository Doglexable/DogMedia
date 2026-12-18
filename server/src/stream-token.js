import { createHash, randomBytes } from "node:crypto";

export const STREAM_TOKEN_RE = /^pfs_bot_[A-Za-z0-9_-]{43}$/;

export function hashStreamToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function createStreamToken() {
  return `pfs_bot_${randomBytes(32).toString("base64url")}`;
}

export async function authenticateStreamToken(fastify, authorization) {
  const match = /^Bearer (pfs_bot_[A-Za-z0-9_-]{43})$/.exec(String(authorization || ""));
  if (!match || !STREAM_TOKEN_RE.test(match[1])) return null;
  const { rows } = await fastify.pg.query(
    `SELECT u.id, u.username, u.access_tier
     FROM stream_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1 AND t.revoked_at IS NULL
       AND t.session_version = u.session_version AND u.password_hash <> 'disabled'`,
    [hashStreamToken(match[1])]
  );
  return rows[0] || null;
}
