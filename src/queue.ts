import { listRecords, newRecordId, putRecord, updateRecord } from "./kernel/records.js";
import { safeErrorMessage } from "./kernel/log-safe.js";
import { assertUnitOperational } from "./kernel/unit-state.js";

// Growth approval queue. Runtime state is stored in the kernel; external
// posting remains a separately allowlisted, human-approved connector.
export interface QueuedPost { id: string; channel: string; text: string; createdAt: string; status: "pending" | "approved" | "posted"; postedAt?: string }

const COLLECTION = "queue";
const MAXLEN: Record<string, number> = { x: 280, farcaster: 320, blog: 5000 };

export function loadQueue(): QueuedPost[] {
  return listRecords<QueuedPost>(COLLECTION).map((record) => record.value);
}

async function main() {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === "propose") {
    assertUnitOperational("growth");
    const [channel, ...textParts] = a;
    const text = textParts.join(" ");
    if (!channel || !text) throw new Error("usage: propose <x|farcaster|blog> <text...>");
    if (!MAXLEN[channel]) throw new Error("channel: x|farcaster|blog");
    if (text.length > MAXLEN[channel]) throw new Error(`${channel} max ${MAXLEN[channel]} chars (got ${text.length})`);
    if (channel === "x" && /^@\w+/.test(text)) throw new Error("@-replies need explicit X approval — originals only in queue");
    const p: QueuedPost = { id: newRecordId("post"), channel, text, createdAt: new Date().toISOString(), status: "pending" };
    putRecord(COLLECTION, p.id, p);
    console.log(`queued ${p.id} [${channel}] (${text.length} chars) — awaiting human approval`);
  } else if (cmd === "list") {
    const f = a[0];
    const posts = loadQueue().filter((post) => !f || post.status === f);
    for (const p of posts) console.log(`${p.status.toUpperCase()} ${p.id} [${p.channel}] :: ${p.text.slice(0, 90)}`);
    if (!posts.length) console.log("(queue empty)");
  } else if (cmd === "approve") {
    assertUnitOperational("growth");
    const id = a[0];
    const post = loadQueue().find((p) => p.id === id && p.status === "pending");
    if (!post) throw new Error(`no pending post ${id}`);
    updateRecord<QueuedPost>(COLLECTION, id, (current) => ({ ...current, status: "approved" }));
    console.log(`approved ${id} — ready to post`);
  } else if (cmd === "post") {
    const id = a[0];
    const post = loadQueue().find((p) => p.id === id && p.status === "approved");
    if (!post) throw new Error(`no approved post ${id} (approve first — no direct post)`);
    // An approved queue item is still a draft until a narrow, configured
    // connector exists. This compatibility command intentionally performs no
    // external write and does not mark the item as posted.
    void post;
    throw new Error("no external social connector is configured; approved drafts cannot be posted by this command");
  } else {
    console.log("usage: npm run queue -- propose|list|approve|post ...");
  }
}

if (process.argv[1]?.endsWith("queue.ts")) {
  main().catch((e) => {
    console.error("queue error:", safeErrorMessage(e));
    process.exit(1);
  });
}
