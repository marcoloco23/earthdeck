import { defineConfig } from "vite";

// The site's single-file ledger verifier: src/ledger/standalone.ts and everything it imports
// (the ledger code and zod) in one readable ES module, dist/site/verify.mjs. The export copies
// it to the site root, so the command printed on every case page works with nothing but Node:
//
//   curl -sfO https://<site>/verify.mjs && node verify.mjs https://<site>
//
// Runs after the site build (which empties dist/site), so it must not empty the directory.
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: "src/ledger/standalone.ts",
    outDir: "dist/site",
    emptyOutDir: false,
    minify: false,
    sourcemap: false,
    target: "node20",
    rollupOptions: { output: { format: "es", entryFileNames: "verify.mjs", inlineDynamicImports: true } },
  },
});
