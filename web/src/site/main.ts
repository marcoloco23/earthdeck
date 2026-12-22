// The landing. It arrives server-rendered: the sentence, the tally, the latest cases, and a still
// globe with the standing cases on it. The panel (panel.ts) then runs from api/map.json. The live
// map (map/explore.ts + the MapLibre chunk) is loaded after the page has painted and gone quiet, or
// at once when the reader reaches for the globe or arrives by a link into it. On a phone, where
// starting it holds up the page for seconds, it waits for the first touch, scroll or key, or for a
// while without any. With data saving on or a very slow connection it waits until it is asked for.
// If it fails, the still globe stays.

import { root } from "./common";
import "./landing.css";
import { createHub } from "./hub";
import { mountPanel } from "./panel";

const hub = createHub(root);
mountPanel(hub);

const figure = document.querySelector<HTMLElement>("figure.world[data-map]");
if (figure) {
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    void Promise.all([import("./map/explore"), hub.data])
      .then(([mod, data]) => {
        if (data) mod.mountExplorer({ figure, data, hub });
      })
      .catch((e: unknown) => console.warn("map unavailable, the still globe stays:", e))
      .finally(() => {
        const note = document.querySelector("#layer-groups > .pane-note");
        if (note && !figure.querySelector(".xp")) note.textContent = "The live layers need the map, and it could not start in this browser. The cases and their pages work without it.";
      });
  };
  for (const ev of ["pointerdown", "pointerenter"] as const) figure.addEventListener(ev, start, { once: true, passive: true });
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  const thrifty = conn?.saveData === true || /(^|-)2g$/.test(conn?.effectiveType ?? "");
  if (/^#(map:|case=)/.test(location.hash)) start();
  else {
    // The Live layers, a case and a number in Metrics all need the map.
    const stop = hub.subscribe((v, _prev, origin) => {
      if (origin === "camera" || (thrifty && !v.open && v.mode !== "live")) return;
      stop();
      start();
    });
    if (!thrifty) {
      const phone = matchMedia("(max-width: 899px)").matches;
      if (phone) for (const ev of ["pointerdown", "scroll", "keydown"] as const) addEventListener(ev, start, { once: true, passive: true, capture: true });
      const quiet = () => (phone ? setTimeout(start, 8000) : "requestIdleCallback" in window ? requestIdleCallback(start, { timeout: 2000 }) : setTimeout(start, 300));
      if (document.readyState === "complete") quiet();
      else addEventListener("load", quiet, { once: true });
    }
  }
}
