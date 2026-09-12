// Per-policy in-memory rate limiters. Each limiter owns a bounded store
// (hard cap + oldest-first eviction, no O(n) scans). Trust model: Railway is
// the only ingress, so req.ip is the edge-reported client (spoofed XFF entries
// are ignored by Express trust-proxy-1: leftmost untrusted = edge-seen IP).
export function createLimiter(max: number, windowMs: number, cap = 2000) {
  const hits = new Map<string, number[]>();
  return (req: any, res: any, next: any) => {
    const now = Date.now();
    const key = `${req.ip}`;
    let arr = hits.get(key);
    if (arr) {
      // in-place prune of expired entries (amortized, no full scans)
      let cut = 0;
      while (cut < arr.length && now - arr[cut] > windowMs) cut++;
      if (cut > 0) arr = arr.slice(cut);
    } else {
      arr = [];
    }
    if (arr.length >= max) {
      hits.set(key, arr);
      res.status(429).json({ error: "rate limited, retry shortly" });
      return;
    }
    arr.push(now);
    hits.delete(key);
    hits.set(key, arr); // re-insert: refreshes LRU position
    while (hits.size > cap) {
      const oldest = hits.keys().next();
      if (oldest.done) break;
      hits.delete(oldest.value);
    }
    next();
  };
}
