import type { RequestHandler } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export interface AccessConfig { team: string; audience: string; ownerEmail: string }

export function accessVerifier(config: AccessConfig, keys?: JWTVerifyGetKey) {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(config.team)
      || !/^[a-f0-9]{64}$/.test(config.audience)
      || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.ownerEmail)) {
    throw new Error("Private workspace access configuration is invalid");
  }
  const issuer = `https://${config.team}.cloudflareaccess.com`;
  const jwks = keys ?? createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`), {
    timeoutDuration: 5000, cooldownDuration: 30_000, cacheMaxAge: 600_000,
  });
  return async (token: string): Promise<void> => {
    if (!token || token.length > 16_384) throw new Error("Access assertion required");
    const { payload } = await jwtVerify(token, jwks, {
      issuer, audience: config.audience, algorithms: ["RS256"],
      requiredClaims: ["exp", "iat", "sub", "email", "type"],
    });
    if (payload.type !== "app" || typeof payload.sub !== "string" || !payload.sub
        || typeof payload.email !== "string"
        || payload.email.toLowerCase() !== config.ownerEmail.toLowerCase()) {
      throw new Error("Owner identity required");
    }
  };
}

// The gate runs before any private assets or records. Never trust the email
// header, cookies alone, or Cloudflare routing as proof of origin authentication.
export function privateAccessGate(verify?: (token: string) => Promise<void>): RequestHandler {
  return async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!verify) { res.status(503).send("Private workspace access is not configured."); return; }
    try {
      await verify(req.get("cf-access-jwt-assertion") ?? "");
    } catch {
      res.status(403).send("Owner sign-in required.");
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      res.status(405).send("Private workspace is read-only.");
      return;
    }
    next();
  };
}

export function isPrivateWorkspaceHost(host: string | undefined): boolean {
  return /^(bh\.dev)(:443)?$/i.test(host ?? "");
}

/** Private routes protected at both Cloudflare and the Railway origin. */
export function isPrivateWorkspacePath(path: string): boolean {
  const normalized = path.toLowerCase();
  return normalized === "/admin" || normalized.startsWith("/admin/")
    || normalized === "/workspace-api" || normalized.startsWith("/workspace-api/")
    || /^\/(?:identity|ledger|risk)\/?$/.test(normalized);
}

// Exact public service endpoints. Private handlers must never live beneath
// /api, including in the local app.
export function isPublicServicePath(path: string): boolean {
  return [
    "/api/summarize", "/api/github-stats", "/api/signal-pack", "/api/readme-audit",
    "/api/summarize-batch", "/api/arb-scan", "/api/treasury-quote",
    "/health", "/pricing", "/stats", "/paywall.js",
  ].includes(path);
}
