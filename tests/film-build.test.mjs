import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { test } from "node:test";

test("the built Film editor includes its HTML and JavaScript entry", async () => {
  const dist = new URL("../packages/film/studio/ui/dist/", import.meta.url);
  const html = await readFile(new URL("index.html", dist), "utf8");
  const entry = html.match(/<script\b[^>]*\bsrc="\/?([^"]+\.js)"/);
  assert.ok(entry, "Film index.html has no JavaScript entry");
  assert.ok((await stat(new URL(entry[1], dist))).size > 0);
});
