import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The public site bundle: two page templates, each with one small script. index.html is the
// landing (panel + map), page.html every other page (web/src/site/page.ts, no map code). MapLibre
// is its own chunk, fetched by the landing after its first paint, never by another page.
// `terrakeep watch export` fills the templates with each server-rendered page and copies assets/ +
// public files next to the ledger. test/site-bundle.test.ts holds the size budget.
const page = (name: string) => fileURLToPath(new URL(`web/site/${name}.html`, import.meta.url));
export default defineConfig({
  root: "web/site",
  base: "./",
  build: {
    outDir: "../../dist/site",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1100, // MapLibre itself, ~250 kB gz
    rollupOptions: {
      input: { index: page("index"), page: page("page") },
      output: { manualChunks: (id) => (id.includes("/maplibre-gl/") ? "maplibre" : undefined) },
    },
  },
});
