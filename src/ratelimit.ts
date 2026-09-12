// Tiny in-memory rate limiter (single instance). Abuse throttle, not a security
// boundary. Keys on req.ip (trust proxy is on; Railway sets XFF).
const hits = new Map<string, number[]>();

export function rateLimit(max: number, windowMs: number) {
  return (req: any, res: any, next: any) => {
    const now = Date.now();
    const key = `${req.ip}`;
    const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (arr.length >= max) {
      res.status(429).json({ error: "rate limited, retry shortly" });
      return;
    }
    arr.push(now);
    hits.set(key, arr);
    // bounded memory: prune idle keys opportunistically
    if (hits.size > 5000) {
      for (const [k, v] of hits) {
        if (v.length === 0 || now - v[v.length - 1] > windowMs) hits.delete(k);
        if (hits.size <= 4000) break;
      }
    }
    next();
  };
}
