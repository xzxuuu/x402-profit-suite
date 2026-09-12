import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

// Growth approval queue: 2026 X rules allow original posts, restrict auto-replies.
// So: agents draft, humans approve, poster stub executes only approved items.
// No credentials live here — backends plug in later (X API, OpenTweet, manual).
// Usage:
//   npm run queue -- propose <channel> <text...>   (channel: x|farcaster|blog)
//   npm run queue -- list [pending|approved|posted]
//   npm run queue -- approve <id>
//   npm run queue -- post <id>                     (stub: marks posted, logs channel payload)
export interface QueuedPost { id: string; channel: string; text: string; createdAt: string; status: "pending" | "approved" | "posted"; postedAt?: string }

const PATH = new URL("../data/queue.json", import.meta.url);

function load(): QueuedPost[] {
  try {
    mkdirSync(new URL("../data/", import.meta.url), { recursive: true });
  } catch {}
  if (!existsSync(PATH)) {
    writeFileSync(PATH, "[]");
    return [];
  }
  return JSON.parse(readFileSync(PATH, "utf-8")) as QueuedPost[];
}
const save = (q: QueuedPost[]) => writeFileSync(PATH, JSON.stringify(q, null, 2));

const MAXLEN: Record<string, number> = { x: 280, farcaster: 320, blog: 5000 };

async function main() {
  const [cmd, ...a] = process.argv.slice(2);
  const q = load();
  if (cmd === "propose") {
    const [channel, ...textParts] = a;
    const text = textParts.join(" ");
    if (!channel || !text) throw new Error("usage: propose <x|farcaster|blog> <text...>");
    if (!MAXLEN[channel]) throw new Error("channel: x|farcaster|blog");
    if (text.length > MAXLEN[channel]) throw new Error(`${channel} max ${MAXLEN[channel]} chars (got ${text.length})`);
    // replies/mentions need explicit X approval in 2026: block @-leading and reply-shaped drafts
    if (channel === "x" && /^@\w+/.test(text)) throw new Error("@-replies need explicit X approval — originals only in queue");
    const p: QueuedPost = { id: `post-${Date.now().toString(36)}`, channel, text, createdAt: new Date().toISOString(), status: "pending" };
    q.push(p);
    save(q);
    console.log(`queued ${p.id} [${channel}] (${text.length} chars) — awaiting human approval`);
  } else if (cmd === "list") {
    const f = a[0];
    for (const p of q.filter((x) => !f || x.status === f)) {
      console.log(`${p.status.toUpperCase()} ${p.id} [${p.channel}] :: ${p.text.slice(0, 90)}`);
    }
    if (!q.length) console.log("(queue empty)");
  } else if (cmd === "approve") {
    const p = q.find((x) => x.id === a[0] && x.status === "pending");
    if (!p) throw new Error(`no pending post ${a[0]}`);
    p.status = "approved";
    save(q);
    console.log(`approved ${p.id} — ready to post`);
  } else if (cmd === "post") {
    const p = q.find((x) => x.id === a[0] && x.status === "approved");
    if (!p) throw new Error(`no approved post ${a[0]} (approve first — no direct post)`);
    // Backend stub: prints payload for the connected poster. Real backends come with creds.
    console.log(`[post-stub:${p.channel}] ${p.text}`);
    p.status = "posted";
    p.postedAt = new Date().toISOString();
    save(q);
    console.log(`marked ${p.id} posted. Backend integration pending credentials.`);
  } else {
    console.log("usage: npm run queue -- propose|list|approve|post ...");
  }
}

if (process.argv[1]?.endsWith("queue.ts")) {
  main().catch((e) => {
    console.error("queue error:", (e as Error).message);
    process.exit(1);
  });
}
