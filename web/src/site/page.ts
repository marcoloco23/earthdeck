// Every page but the landing. They arrive complete from `earthdeck watch export` and can be read
// without this script; it adds copy buttons and relative times (common.ts) and, on a case page, the
// reply form and the in-browser proof check. No map code here.

import { page, root } from "./common";
import "./pages.css";
import { mountReplyForms } from "./reply";
import { verifyCase } from "./verify";

if (page === "case") {
  mountReplyForms(document);
  // The check downloads the checkpoint and a hash tile: only for a reader who opens that section.
  const box = document.querySelector<HTMLElement>(".verify");
  const tech = box?.closest("details");
  if (box && tech && !tech.open) tech.addEventListener("toggle", () => void verifyCase(box, root), { once: true });
  else if (box) void verifyCase(box, root);
}

// A link to a folded group on the cases index (`watch/#checking`) opens it.
if (page === "watch") {
  const unfold = () => {
    const group = /^#[a-z]+$/.test(location.hash) ? document.querySelector(location.hash) : null;
    if (group instanceof HTMLDetailsElement) {
      group.open = true;
      group.scrollIntoView();
    }
  };
  unfold();
  addEventListener("hashchange", unfold);
}
