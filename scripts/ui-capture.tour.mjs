// The tour of the TerraKeep landing, as plain data for scripts/ui-capture.mjs. Nothing is imported
// here on purpose: another runner can read the same file. How the parts work: docs/ui-capture.md
//
// A step: { name, action, args, measure, … }
//   before    [{ action, args }] done first, not measured
//   until     "still" = the measured window ends when the camera has stopped
//   tailMs    …or this long after the action
//   measure   "frames" (pacing, layout shift, long tasks, a film strip) · "map" (wait for idle, look
//             for blank ground) · "shot" (a screenshot). Default: all three
//   read      { key: [selector, property path] } noted after the step; expect: the values it must have
//   after     [{ action, args }] done last, not measured
// A drag moves at one speed to its end, which a sheet reads as a throw; args.holdMs rests before the
// release, as a hand does when it places something.
// "{A.id}" in a text is a field of case A.

export const site = {
  /** The MapLibre instance, exposed by the page as a test hook: document.querySelector(host)[property]. */
  map: { host: ".xp", property: "xpMap" },
  /** Matches once the live map has replaced the still picture. */
  mapShown: "figure.world.is-live",
};

/** Two places to visit: A is the first in the list that fits, B the one farthest from it. */
export const cases = { url: "api/map.json", list: "cases", where: { group: "published", global: false } };

export const schemes = ["dark"];

const ALL = ["frames", "map", "shot"];
const caseIs = (open) => ({ read: { caseHidden: [".case-view", "hidden"] }, expect: { caseHidden: !open } });
const load = { name: "load", action: "load", args: { path: "/", shotsAtMs: [300, 1000, 2000, 4000, 8000], stripMs: 6000 }, measure: ["map", "shot"] };
const idle = { name: "idle", action: "wait", args: { ms: 3000 }, measure: ["frames"] };
const closeCase = { action: "tap", args: { selector: ".cv-bar button", or: { action: "key", args: { key: "Escape" } } }, until: "still", measure: ALL, ...caseIs(false) };
// ("today" came with the redesign: on an older build that step is skipped, like every step whose target is missing.)
const modes = ["planet", "live", "metrics", "about", "cases", "today"].map((m) => ({ name: `mode-${m}`, action: "tap", args: { selector: `a.mode[data-mode="${m}"]` }, tailMs: 600, measure: ALL }));
const tab = (m) => ({ action: "tap", args: { selector: `a.mode[data-mode="${m}"]` } });
const pause = (ms) => ({ action: "wait", args: { ms } });
const layer = (nth) => ({
  name: `live-layer-${nth + 1}`,
  before: [tab("live"), pause(700)],
  action: "tap",
  args: { selector: ".lg-row input", nth },
  tailMs: 1500,
  measure: ALL,
  after: [{ action: "tap", args: { selector: ".lg-row input", nth } }],
});
/** A slow pull on the grip: no flick, so the sheet settles at the detent nearest to where it is let go (from full, 450 px down is "half"). */
const slowGrip = (dy) => ({ action: "drag", args: { selector: ".panel-grip", dx: 0, dy, steps: 60, holdMs: 150 } });
const sheet = (name, dy) => ({ name, action: "drag", args: { selector: ".panel-grip", dx: 0, dy, steps: 24 }, tailMs: 500, measure: ["frames", "shot"], read: { snap: ["#panel", "dataset.snap"] } });

export const tours = {
  desktop: {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    steps: [
      load,
      idle,
      { name: "wheel-zoom-in", action: "wheelMap", args: { at: { case: "A" }, ticks: 30, deltaY: -120, gapMs: 50 }, until: "still", measure: ALL },
      { name: "wheel-further", action: "wheelMap", args: { ticks: 40, deltaY: -120, gapMs: 50 }, until: "still", measure: ALL },
      { name: "wheel-to-limit", action: "wheelMap", args: { ticks: 160, deltaY: -120, gapMs: 50, stopAtLimit: true }, until: "still", measure: ALL },
      { name: "ocean-wheel", before: [{ action: "camera", args: { center: [-30, 0], zoom: 5 } }], action: "wheelMap", args: { at: { lonLat: [-30, 0] }, ticks: 40, deltaY: -120, gapMs: 50 }, until: "still", measure: ALL },
      { name: "ocean-to-limit", action: "wheelMap", args: { ticks: 160, deltaY: -120, gapMs: 50, stopAtLimit: true }, until: "still", measure: ALL },
      { name: "whole-earth", action: "tap", args: { selector: ".xp-btn--world" }, until: "still", measure: ALL },
      { name: "open-case-a", action: "tap", args: { selector: '.pane.is-on a.case-row[data-case="{A.id}"]', or: { action: "hash", args: { hash: "#case={A.id}" } } }, until: "still", measure: ALL, ...caseIs(true) },
      { name: "scroll-case", action: "wheelOver", args: { selector: "#panel-body", ticks: 25, deltaY: 120, gapMs: 50 }, tailMs: 300, measure: ["frames", "shot"], read: { scrollTop: ["#panel-body", "scrollTop"] } },
      { name: "close-case-a", ...closeCase },
      {
        name: "case-a-to-b",
        before: [{ action: "hash", args: { hash: "#case={A.id}" } }, pause(100), { action: "settle" }],
        action: "hash",
        args: { hash: "#case={B.id}" },
        until: "still",
        measure: ALL,
        ...caseIs(true),
      },
      { name: "close-case-b", ...closeCase },
      ...modes,
      layer(0),
      layer(1),
      // A vital sign: its tile on Today opens its card in Planet; the card's button draws it on the globe.
      { name: "vital-open", before: [tab("today"), pause(500)], action: "tap", args: { selector: '.pane.is-on a.vt[data-vital="ice_n"]' }, tailMs: 800, measure: ["frames", "shot"], read: { mode: ["#panel", "dataset.mode"] }, expect: { mode: "planet" } },
      { name: "vital-on-map", action: "tap", args: { selector: "#vital-ice_n button.vc-map" }, until: "still", measure: ALL, after: [{ action: "tap", args: { selector: "#vital-ice_n button.vc-map" } }, pause(400)] },
      { name: "replay", before: [tab("cases"), { action: "settle" }], action: "tap", args: { selector: ".xp-btn--replay" }, tailMs: 7000, measure: ["frames", "shot"] },
      { name: "drag-globe", action: "drag", args: { map: true, dx: -300, dy: 0, steps: 20 }, until: "still", measure: ALL },
      { name: "keyboard-arrows", before: [{ action: "focus", args: { selector: ".xp" } }], action: "key", args: { key: "ArrowRight", times: 3, gapMs: 500 }, until: "still", measure: ALL },
      { name: "keyboard-enter", action: "key", args: { key: "Enter" }, until: "still", measure: ALL, ...caseIs(true) },
      { name: "keyboard-escape", action: "key", args: { key: "Escape" }, until: "still", measure: ALL, ...caseIs(false) },
    ],
  },
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    steps: [
      load,
      idle,
      { name: "open-case", action: "tap", args: { selector: ".pane.is-on a.case-row[data-case]", or: { action: "hash", args: { hash: "#case={A.id}" } } }, until: "still", measure: ALL, ...caseIs(true) },
      { name: "close-case", ...closeCase },
      ...modes,
      layer(0),
      { name: "pan-globe", action: "drag", args: { map: true, dx: -200, dy: 0, steps: 24 }, until: "still", measure: ALL },
      { name: "vital-open", before: [tab("today"), pause(500)], action: "tap", args: { selector: '.pane.is-on a.vt[data-vital="ice_n"]' }, tailMs: 800, measure: ["frames", "shot"], read: { mode: ["#panel", "dataset.mode"], snap: ["#panel", "dataset.snap"] }, expect: { mode: "planet" }, after: [tab("today"), pause(300), slowGrip(450)] },
      // The text is a handle too: dragging it up raises a half-open sheet (before the redesign only the grip did).
      { name: "sheet-by-text", action: "drag", args: { selector: "h1.top-line", dx: 0, dy: -260, steps: 24 }, tailMs: 500, measure: ["frames", "shot"], read: { snap: ["#panel", "dataset.snap"], pageScroll: ["html", "scrollTop"] }, expect: { snap: "full", pageScroll: 0 }, after: [slowGrip(450)] },
      // Last, because a sheet that gets stuck would spoil whatever follows.
      { ...sheet("sheet-up", -300), before: [tab("cases"), pause(700)], expect: { snap: "full" } },
      { name: "tab-after-drag", action: "tap", args: { selector: 'a.mode[data-mode="planet"]' }, tailMs: 600, measure: ["frames", "shot"], read: { mode: ["#panel", "dataset.mode"] }, expect: { mode: "planet" } },
      { name: "open-case-sheet-full", before: [tab("cases"), pause(700)], action: "tap", args: { selector: ".pane.is-on a.case-row[data-case]" }, until: "still", measure: ALL, ...caseIs(true) },
      { name: "close-case-sheet-full", ...closeCase },
      { ...sheet("sheet-down", 500), expect: { snap: "peek" } },
    ],
  },
};
