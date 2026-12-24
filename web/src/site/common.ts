// What every page of the public site needs from a browser: the shared stylesheet, copy buttons,
// relative times, and commands that point at wherever this copy of the site is served from.

import "./base.css";
import { ago } from "../ui";
import { wireCopy } from "./verify";

const DEPTH: Record<string, number> = { landing: 0, trust: 0, watch: 1, developers: 1, flaring: 1, case: 3 };
export const page = document.body.dataset.page ?? "";
/** Relative prefix from this page to the site root. */
export const root = "../".repeat(DEPTH[page] ?? 0);

wireCopy(document);

for (const t of document.querySelectorAll<HTMLTimeElement>("time.ago")) {
  t.title = t.dateTime;
  t.textContent = ago(t.dateTime);
}

// Exported without --base-url: the commands carry a placeholder address.
const siteRoot = new URL(root || ".", location.href).href.replace(/\/+$/, "");
for (const code of document.querySelectorAll<HTMLElement>("[data-base-cmd]")) {
  const text = (code.textContent ?? "").split("https://<this-site>").join(siteRoot);
  code.textContent = text;
  const btn = code.parentElement?.querySelector<HTMLButtonElement>("button[data-copy]");
  if (btn) btn.dataset.copy = text;
}
