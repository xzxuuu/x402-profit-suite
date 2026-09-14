import { listBuildNotes } from "./control/build-notes.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

const args = process.argv.slice(2);

function usage(): never {
  throw new Error("usage: npm run notes -- [list|json]");
}

try {
  const command = args[0] ?? "list";
  if (args.length > 1) usage();
  const notes = listBuildNotes();
  if (command === "json") {
    console.log(JSON.stringify({ schemaVersion: "build-notes-v1", notes }, null, 2));
  } else if (command === "list") {
    for (const note of notes) console.log(note.shippedAt + " " + note.commit + " " + note.title + " [" + note.areas.join(", ") + "]\n  " + note.summary);
  } else {
    usage();
  }
} catch (error) {
  console.error("notes command failed:", safeErrorMessage(error));
  process.exit(1);
}
