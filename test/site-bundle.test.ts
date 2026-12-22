// The public site's size budget, on the built bundle (dist/site, from `pnpm build`): a case page must
// be readable without the map, and the landing must not grow heavy. Skipped when nothing is built.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const DIST = new URL("../dist/site/", import.meta.url);
const built = existsSync(new URL("page.html", DIST));
const gz = (file: string) => gzipSync(readFileSync(new URL(file, DIST))).length / 1024;
/** Scripts and styles a template asks for up front (its tags and module preloads). */
const upFront = (html: string) => [...readFileSync(new URL(html, DIST), "utf8").matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]!);

test("site bundle: the map loads on demand, and every page stays inside its budget", { skip: !built && "run pnpm build first" }, () => {
  const [landing, page] = [upFront("index.html"), upFront("page.html")];
  assert.ok(landing.length >= 2 && page.length >= 2, "templates reference their bundle");
  for (const f of [...landing, ...page]) assert.ok(!/maplibre|explore/.test(f), `${f} would load the map before the first paint`);
  const kb = (files: string[]) => files.reduce((a, f) => a + gz(f), 0);
  assert.ok(kb(page) <= 14, `text pages: ${kb(page).toFixed(1)} kB gzipped script + style, budget 14`);
  assert.ok(kb(landing) <= 32, `landing before the map: ${kb(landing).toFixed(1)} kB, budget 32`);
  const map = readdirSync(new URL("assets/", DIST)).filter((f) => /^(maplibre|explore)-.*\.(js|css)$/.test(f)).map((f) => `assets/${f}`);
  assert.ok(map.length >= 4, "the map is its own chunk");
  assert.ok(kb(map) <= 300, `the map: ${kb(map).toFixed(1)} kB, budget 300`);
});
