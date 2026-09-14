import test from "node:test";
import assert from "node:assert/strict";
import { listBuildNotes } from "../src/control/build-notes.js";

test("build notes are bounded, unique, newest-first release metadata", () => {
  const notes = listBuildNotes(50);
  assert.ok(notes.length >= 3);
  assert.deepEqual(notes.map((note) => note.shippedAt), [...notes.map((note) => note.shippedAt)].sort().reverse());
  assert.equal(new Set(notes.map((note) => note.id)).size, notes.length);
  for (const note of notes) {
    assert.match(note.id, /^[a-z0-9-]{1,80}$/);
    assert.match(note.shippedAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(note.commit, /^[a-f0-9]{7,40}$/);
    assert.ok(note.title.length > 0 && note.title.length <= 100);
    assert.ok(note.summary.length > 0 && note.summary.length <= 500);
    assert.ok(note.areas.length > 0 && note.areas.length <= 6);
  }
  notes[0].areas.push("fixture");
  assert.ok(!listBuildNotes(1)[0].areas.includes("fixture"));
  assert.equal(listBuildNotes(3).length, 3);
  assert.throws(() => listBuildNotes(0), /limit/);
  assert.throws(() => listBuildNotes(51), /limit/);
});
