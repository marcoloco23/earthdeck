// Entry point of the site's single-file verifier (`verify.mjs`, served next to the ledger it
// checks): the same `verifyRemote` the CLI runs, bundled with its few dependencies so it needs
// nothing but Node 20+. Built by `pnpm build` (vite.verify.config.ts) into dist/site/.
//
//   node verify.mjs https://<site> [--trusted <saved-checkpoint-file>] [--pubkey <base64>]

import { readFileSync } from "node:fs";
import { reportLines, verifyRemote } from "./verify.js";

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const base = args.find((a) => /^https?:\/\//.test(a));
if (!base) {
  process.stderr.write("usage: node verify.mjs https://<site> [--trusted <saved-checkpoint-file>] [--pubkey <base64>]\n");
  process.exit(2);
}
const trusted = opt("--trusted");
verifyRemote(base, { pinnedKey: opt("--pubkey"), trustedCheckpoint: trusted ? readFileSync(trusted, "utf8") : undefined }).then(
  (r) => {
    process.stdout.write(`${reportLines(base, r).join("\n")}\n`);
    process.exit(r.ok ? 0 : 1);
  },
  (e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  },
);
