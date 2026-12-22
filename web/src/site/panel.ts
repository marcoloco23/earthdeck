// The landing's reading column: five modes (Cases, Planet, Live, Metrics, About), the case list and
// its filters, a case opened in full without leaving the map, the planet dashboard, and the metrics
// screen. On a phone it is a bottom sheet (peek / half / full). It runs from api/map.json alone; the
// map chunk joins when it arrives and listens to the same hub.
//
// Ledger text is public input: every string from data goes in with textContent. The one exception
// is a case's own server-rendered article (fetched from its static page on this site, already
// escaped at export), which is parsed inert and stripped of anything executable before use.

import { EASE_OUT, el, reducedMotion } from "../ui";
import type { Hub } from "./hub";
import {
  DEFAULT_VIEW,
  GROUP_LABEL,
  GROUPS,
  MODES,
  TOPIC_LABEL,
  TOPICS,
  WINDOWS,
  defaultOverlays,
  endMsOf,
  fmtDay,
  isGlobal,
  isListed,
  nearestSnap,
  topicOfCase,
  boundsOf,
  type Group,
  type MapCase,
  type MapData,
  type Metrics,
  type Mode,
  type Snap,
  type Topic,
  type View,
  type Win,
} from "./map/model";
import { mountReplyForms } from "./reply";
import { verifyCase, wireCopy } from "./verify";

const LIST_STEP = 100;
const safe = (s: string) => s.replace(/[^a-z_]/g, "");
const phone = matchMedia("(max-width: 899px)");
const smooth = () => (reducedMotion() ? "auto" : "smooth") as ScrollBehavior;
const WIN_LABEL: Record<Win, string> = { 0: "Any time", 30: "Last 30 days", 90: "Last 90 days", 365: "Last year" };
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const key = (g: Group) => el("span", `key key--${g}`);

export function mountPanel(hub: Hub): void {
  const panel = document.getElementById("panel");
  const body = document.getElementById("panel-body");
  const hero = document.getElementById("hero");
  if (!panel || !body || !hero) return;
  // A wheel over the panel scrolls the panel, never the page: the head/tabs are not a scroll
  // container, so without this their wheel chained to the document and slid the map away.
  panel.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) return;
      // Inside a body that can scroll, overscroll-behavior: contain already stops the chain.
      if (body.contains(e.target as Node) && body.scrollHeight > body.clientHeight) return;
      e.preventDefault();
      body.scrollTop += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    },
    { passive: false },
  );
  const tabs = [...panel.querySelectorAll<HTMLAnchorElement>(".mode[data-mode]")];
  const panes = new Map(MODES.map((m) => [m, document.getElementById(`pane-${m}`)]));
  const toggle = panel.querySelector<HTMLButtonElement>(".panel-toggle");
  const caseView = body.querySelector<HTMLElement>(".case-view") ?? body.appendChild(el("div", "case-view"));
  caseView.hidden = true;
  const root = hub.root;
  let data: MapData | null = null;
  let byId = new Map<string, MapCase>();
  let only: Set<string> | null = null;

  // ---- modes ------------------------------------------------------------------------------------
  const tablist = panel.querySelector<HTMLElement>(".modes");
  for (const t of tabs) {
    t.addEventListener("click", (e) => {
      e.preventDefault();
      hub.touch();
      const m = t.dataset.mode as Mode;
      hub.set({ mode: m, open: false, panel: true });
      if (phone.matches && snap === "peek") setSnap("half");
    });
  }
  tablist?.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    e.stopPropagation();
    const i = tabs.findIndex((t) => t.dataset.mode === hub.get().mode);
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]!;
    hub.touch();
    hub.set({ mode: next.dataset.mode as Mode, open: false });
    next.focus();
  });
  function renderMode(v: View): void {
    for (const t of tabs) {
      const on = t.dataset.mode === v.mode;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    }
    for (const [m, p] of panes) p?.classList.toggle("is-on", m === v.mode && !v.open);
    caseView.hidden = !v.open;
    panel!.dataset.mode = v.mode;
    if (v.mode === "planet") void loadPulse();
    if (v.mode === "metrics") void loadMetrics();
  }

  // ---- fold (desktop) / sheet (phone) ------------------------------------------------------------
  if (toggle) {
    toggle.hidden = false;
    toggle.addEventListener("click", () => {
      if (phone.matches) return setSnap(snap === "full" ? "half" : "full");
      hub.touch();
      hub.set({ panel: !hub.get().panel });
    });
  }
  function renderFold(v: View): void {
    const folded = !v.panel && !phone.matches;
    hero!.classList.toggle("is-folded", folded);
    body!.inert = folded;
    const open = phone.matches ? snap === "full" : !folded;
    toggle?.setAttribute("aria-expanded", String(open));
    toggle?.setAttribute("aria-label", phone.matches ? (open ? "Make the panel smaller" : "Make the panel bigger") : open ? "Hide the panel" : "Show the panel");
  }

  // Bottom sheet: 1:1 drag on the grip + tabs, momentum-projected snap, drawer curve to settle.
  let snap: Snap = "half";
  const safeBottom = () => parseFloat(getComputedStyle(panel!).getPropertyValue("padding-bottom")) || 0;
  const offsets = (): Record<Snap, number> => {
    const h = panel!.offsetHeight;
    return { full: 0, half: Math.round(h * 0.45), peek: Math.max(0, h - 76 - safeBottom()) }; // .45 = --sheet-h in landing.css
  };
  function setSnap(s: Snap, velocity = 0): void {
    snap = s;
    panel!.dataset.snap = s;
    const y = offsets()[s];
    panel!.style.transition = reducedMotion() ? "none" : `transform ${velocity > 1500 ? 280 : 380}ms cubic-bezier(0.32, 0.72, 0, 1)`;
    panel!.style.transform = phone.matches ? `translateY(${y}px)` : "";
    // How much of the sheet can be seen: the map's controls sit above it, the text scrolls clear of the rest.
    if (phone.matches) hero!.style.setProperty("--sheet-h", `${panel!.offsetHeight - y}px`);
    else hero!.style.removeProperty("--sheet-h");
    renderFold(hub.get());
    window.setTimeout(() => hub.emit("inset", {}), reducedMotion() ? 0 : 400); // once the sheet has settled
  }
  const grip = panel.querySelector<HTMLElement>(".panel-grip");
  const dragZone = [grip, panel.querySelector<HTMLElement>(".panel-head")].filter((x): x is HTMLElement => !!x);
  let drag: { start: number; base: number; id: number; hist: [number, number][]; moved: boolean } | null = null;
  for (const z of dragZone) {
    z.addEventListener("pointerdown", (e) => {
      if (!phone.matches || e.button !== 0) return;
      drag = { start: e.clientY, base: offsets()[snap], id: e.pointerId, hist: [[e.clientY, e.timeStamp]], moved: false };
    });
  }
  addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.start;
    if (!drag.moved && Math.abs(dy) < 8) return; // hysteresis: a tap on a tab stays a tap
    if (!drag.moved) {
      drag.moved = true;
      (e.target as Element).setPointerCapture?.(e.pointerId);
      panel.style.transition = "none";
    }
    const o = offsets();
    let y = drag.base + dy;
    if (y < 0) y = -((-y * 0.55 * 60) / (60 + 0.55 * -y)); // rubber-band past the top
    y = Math.min(o.peek + 40, y);
    panel.style.transform = `translateY(${y}px)`;
    drag.hist.push([e.clientY, e.timeStamp]);
    if (drag.hist.length > 6) drag.hist.shift();
  });
  const endDrag = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.moved) return;
    const [y0, t0] = d.hist[0]!;
    const [y1, t1] = d.hist[d.hist.length - 1]!;
    const v = t1 > t0 ? ((y1 - y0) / (t1 - t0)) * 1000 : 0;
    const now = d.base + (e.clientY - d.start);
    setSnap(nearestSnap(now, v, offsets()), Math.abs(v));
    // A drag that ends on a tab must not also switch it.
    addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
  };
  addEventListener("pointerup", endDrag);
  addEventListener("pointercancel", endDrag);
  const onPhone = () => setSnap(phone.matches ? snap : "half");
  phone.addEventListener("change", onPhone);
  addEventListener("resize", () => phone.matches && setSnap(snap));

  // ---- Cases: the tally as filter, topic + time, the list ---------------------------------------------
  const pane = panes.get("cases")!;
  const filters = pane?.querySelector<HTMLElement>(".filters");
  const rowsBox = document.getElementById("case-rows");
  const head = document.getElementById("list-h");
  let limit = LIST_STEP;
  const metricChip = el("p", "metric-chip");
  metricChip.hidden = true;
  filters?.after(metricChip);

  // The five numbers are links to the cases page; here they switch what the list and the map show.
  // Pressing the one that is on shows every case.
  const tally = [...(pane?.querySelectorAll<HTMLAnchorElement>(".tally-b[data-group]") ?? [])];
  for (const a of tally) {
    const g = GROUPS.find((x) => x === a.dataset.group)!;
    a.setAttribute("role", "button");
    const pick = (e: Event) => {
      e.preventDefault();
      hub.touch();
      const on = hub.get().groups;
      hub.set({ groups: on.length === 1 && on[0] === g ? [...GROUPS] : [g] });
    };
    a.addEventListener("click", pick);
    a.addEventListener("keydown", (e) => e.key === " " && pick(e));
  }

  const select = <T extends string>(label: string, options: [T, string][], onPick: (v: T) => void) => {
    const s = el("select", "pick");
    s.setAttribute("aria-label", label);
    for (const [value, text] of options) s.append(new Option(text, value));
    s.addEventListener("change", () => {
      hub.touch();
      onPick(s.value as T);
    });
    return s;
  };
  let topicPick: HTMLSelectElement | null = null;
  let winPick: HTMLSelectElement | null = null;
  function buildFilters(cases: MapCase[]): void {
    if (!filters) return;
    const used = TOPICS.filter((t) => cases.some((c) => topicOfCase(c) === t));
    topicPick = select<Topic | "all">("Topic", [["all", "All topics"], ...used.map((t): [Topic, string] => [t, TOPIC_LABEL[t]])], (t) => hub.set({ topics: t === "all" ? [...TOPICS] : [t] }));
    winPick = select("When it was seen", [...WINDOWS].sort((a, b) => (a || 9999) - (b || 9999)).map((w): [string, string] => [String(w), WIN_LABEL[w]]), (w) => hub.set({ win: Number(w) as Win }));
    filters.replaceChildren(topicPick, winPick);
    filters.hidden = false;
  }
  function renderFilters(v: View): void {
    for (const a of tally) a.setAttribute("aria-pressed", String(v.groups.length === 1 && v.groups[0] === a.dataset.group));
    if (topicPick) {
      // A link can name several topics at once; the menu then says so.
      const several = v.topics.length > 1 && !TOPICS.every((t) => v.topics.includes(t));
      topicPick.querySelector("[value=several]")?.remove();
      if (several) topicPick.append(new Option(`${v.topics.length} topics`, "several"));
      topicPick.value = several ? "several" : v.topics.length === 1 ? v.topics[0]! : "all";
    }
    if (winPick) winPick.value = String(v.win);
  }

  const caseHref = (id: string) => `${root}watch/case/${encodeURIComponent(id)}/`;
  function openCase(id: string): void {
    hub.touch();
    const v = hub.get();
    const c = byId.get(id);
    hub.set({ sel: id, open: true, overlays: c ? defaultOverlays(c) : [] }, { push: !v.open });
  }
  // Server-rendered rows (no-JS, and first paint) and the planet rows open in place too.
  body.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>("a[data-case]");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    openCase(a.dataset.case!);
  });
  body.addEventListener("pointerover", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-case]");
    if (a && (e as PointerEvent).pointerType === "mouse") hub.emit("hot", { id: a.dataset.case! });
  });
  body.addEventListener("pointerout", (e) => {
    if ((e.target as Element).closest("[data-case]")) hub.emit("hot", { id: null });
  });

  /** The same row the server renders (src/watch/site-render.ts, caseRow). */
  function row(c: MapCase): HTMLLIElement {
    const li = el("li");
    const a = el("a", "case-row");
    a.href = caseHref(c.id);
    a.dataset.case = c.id;
    const when = el("time", "", fmtDay(c.observedAt));
    when.dateTime = c.observedAt;
    const meta = el("span", "case-meta");
    meta.append(`${c.group === "published" ? "" : `${c.statusLabel} · `}Seen `, when, c.meta ? ` · ${c.meta}` : "");
    a.append(key(c.group), el("span", "case-title", c.title), meta);
    li.appendChild(a);
    return li;
  }
  const HEAD: Record<Group, (n: number) => string> = {
    published: (n) => plural(n, "published case"),
    withdrawn: (n) => plural(n, "withdrawn case"),
    dropped: (n) => plural(n, "false alarm"),
    expired: (n) => `${plural(n, "case")} not confirmed`,
    checking: (n) => `${plural(n, "case")} being checked`,
  };
  function renderList(v: View): void {
    if (!data || !rowsBox) return;
    const end = endMsOf(v, data.generatedAt);
    const vis = data.cases.filter((c) => isListed(c, v, end, only)).sort((a, b) => b.observedAt.localeCompare(a.observedAt));
    rowsBox.replaceChildren(...vis.slice(0, limit).map(row));
    if (!vis.length) {
      const li = el("li", "live-empty", "No case matches. ");
      const b = el("button", "btn", "Clear the filters");
      b.type = "button";
      b.addEventListener("click", () => {
        hub.touch();
        hub.set({ groups: [...DEFAULT_VIEW.groups], topics: [...TOPICS], win: 0, end: null, metric: null });
      });
      li.appendChild(b);
      rowsBox.appendChild(li);
    }
    if (vis.length > limit) {
      const li = el("li", "more");
      const b = el("button", "btn", `Show ${Math.min(LIST_STEP, vis.length - limit)} more of ${vis.length - limit}`);
      b.type = "button";
      b.addEventListener("click", () => {
        limit += LIST_STEP;
        renderList(hub.get());
        rowsBox.querySelectorAll<HTMLElement>("a.case-row")[limit - LIST_STEP]?.focus();
      });
      li.appendChild(b);
      rowsBox.appendChild(li);
    }
    if (head) head.textContent = v.groups.length === 1 ? HEAD[v.groups[0]!](vis.length) : plural(vis.length, "case");
    markSel(v.sel);
  }
  function markSel(id: string | null): void {
    for (const a of body!.querySelectorAll<HTMLElement>("a.case-row[data-case]")) {
      const on = a.dataset.case === id;
      a.classList.toggle("is-sel", on);
      if (on && !hub.get().open) a.scrollIntoView({ block: "nearest", behavior: smooth() });
    }
  }

  // Metrics narrowing ("the 12 cases behind this number").
  async function renderMetricChip(v: View): Promise<void> {
    if (!v.metric) {
      only = null;
      metricChip.hidden = true;
      return;
    }
    const m = await hub.metrics();
    const hit = m?.stake.find((s) => s.key === v.metric);
    only = hit ? new Set(hit.caseIds) : null;
    metricChip.replaceChildren();
    if (!hit) {
      metricChip.hidden = true;
      return;
    }
    const x = el("button", "btn", "Show all");
    x.type = "button";
    x.addEventListener("click", () => {
      hub.touch();
      hub.set({ metric: null });
    });
    metricChip.append(el("span", "", `Only the cases behind “${hit.label}” (${hit.caseIds.length})`), x);
    metricChip.hidden = false;
  }

  // ---- a case, in full, in the panel -------------------------------------------------------------
  const articles = new Map<string, Promise<HTMLElement | null>>();
  function fetchArticle(id: string): Promise<HTMLElement | null> {
    const hit = articles.get(id);
    if (hit) return hit;
    const url = new URL(caseHref(id), location.href);
    const p = fetch(url)
      .then((r) => (r.ok ? r.text() : null))
      .then((html) => {
        if (!html) return null;
        const doc = new DOMParser().parseFromString(html, "text/html");
        const art = doc.querySelector<HTMLElement>("article.case");
        if (!art) return null;
        // This page has its own h1: the case's becomes a second-level heading here.
        for (const h of art.querySelectorAll("h1, h2, h3")) h.setAttribute("aria-level", String(Number(h.tagName[1]) + 1));
        for (const x of art.querySelectorAll("script, style, iframe, object, embed, form")) x.remove();
        for (const n of art.querySelectorAll<HTMLElement>("*")) {
          for (const at of [...n.attributes]) if (/^on/i.test(at.name)) n.removeAttribute(at.name);
          for (const k of ["href", "src"]) {
            const v = n.getAttribute(k);
            if (v === null) continue;
            const abs = new URL(v, url);
            if (!/^https?:$/.test(abs.protocol)) n.removeAttribute(k);
            else n.setAttribute(k, abs.origin === location.origin ? abs.pathname + abs.search + abs.hash : abs.href);
          }
        }
        return document.importNode(art, true) as HTMLElement;
      })
      .catch(() => null);
    articles.set(id, p);
    return p;
  }
  const MODE_NAME: Record<Mode, string> = { cases: "the list", planet: "Planet", live: "Live", metrics: "Metrics", about: "About" };
  let shown: string | null = null;
  async function renderCase(v: View): Promise<void> {
    if (!v.open || !v.sel) {
      shown = null;
      return;
    }
    if (shown === v.sel) return;
    const id = v.sel;
    shown = id;
    const c = byId.get(id);
    caseView.replaceChildren();
    const bar = el("div", "cv-bar");
    const back = el("button", "btn", `Back to ${MODE_NAME[v.mode]}`);
    back.type = "button";
    back.addEventListener("click", closeCase);
    const full = el("a", "link", "Open as a page");
    full.href = caseHref(id);
    full.title = "The same case as its own page, for sharing or printing";
    bar.append(back, full);
    caseView.appendChild(bar);
    if (c) caseView.appendChild(overlayChips(c));
    const box = el("div", "cv-body");
    box.tabIndex = -1;
    box.appendChild(el("p", "cv-loading", c ? c.title : "Loading the case…"));
    caseView.appendChild(box);
    body!.scrollTop = 0;
    const art = await fetchArticle(id);
    if (shown !== id) return;
    box.replaceChildren();
    if (!art) {
      box.appendChild(el("p", "cv-loading", "This case couldn’t be loaded here."));
      const a = el("a", "link", "Open its page");
      a.href = caseHref(id);
      box.appendChild(a);
      return;
    }
    box.appendChild(art);
    wireCopy(art);
    mountReplyForms(art);
    const vb = art.querySelector<HTMLElement>(".verify");
    const tech = art.querySelector<HTMLDetailsElement>("details.tech");
    if (vb && tech) tech.addEventListener("toggle", () => tech.open && void verifyCase(vb, root), { once: true });
    if (!reducedMotion()) box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: EASE_OUT });
    box.focus({ preventScroll: true }); // a screen reader starts at the case
  }
  function closeCase(): void {
    if (hub.pushed()) history.back();
    else hub.set({ open: false });
  }

  function overlayChips(c: MapCase): HTMLElement {
    const box = el("div", "cv-ov");
    const t = topicOfCase(c);
    const opts: ["alerts" | "imagery" | "weather", string, string][] = [];
    if (t === "forest") opts.push(["alerts", "Forest alerts", "Global Forest Watch integrated alerts around the case dates"]);
    if (t !== "fire" && t !== "methane" && !isGlobal(c)) opts.push(["imagery", "Before / after", "Sentinel-2 / Landsat 30 m images (NASA HLS) from before and after — clouds happen"]);
    if (t === "weather") opts.push(["weather", "Rain now", "Satellite rain rate (NASA GPM IMERG), latest half hour"]);
    if (c.kind === "fire") box.appendChild(el("p", "pane-note", "Shown as the middle of the fire cluster, on purpose: exact detections in Indigenous land are not pinned."));
    if (!opts.length) return box;
    const chips = el("div", "cv-chips");
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", "Evidence on the map");
    const fade = el("label", "cv-fade");
    const fr = el("input", "cv-range");
    fr.type = "range";
    fr.min = "0";
    fr.max = "100";
    fr.value = "100";
    fr.setAttribute("aria-label", "Blend from the before image to the after image");
    fr.addEventListener("input", () => hub.emit("fade", { value: Number(fr.value) / 100 }));
    fade.append(el("span", "", "Before"), fr, el("span", "", "After"));
    const sync = () => {
      const on = hub.get().overlays;
      for (const b of chips.querySelectorAll<HTMLButtonElement>("button")) b.setAttribute("aria-pressed", String(on.includes(b.dataset.ov as never)));
      fade.hidden = !on.includes("imagery");
    };
    for (const [k, label, title] of opts) {
      const b = el("button", "btn", label);
      b.type = "button";
      b.title = title;
      b.dataset.ov = k;
      b.addEventListener("click", () => {
        hub.touch();
        const on = hub.get().overlays;
        hub.set({ overlays: on.includes(k) ? on.filter((x) => x !== k) : [...on, k] });
        sync();
      });
      chips.appendChild(b);
    }
    box.append(chips, fade);
    sync();
    return box;
  }

  // ---- Planet: world pulse with sparklines ----------------------------------------------------------
  let pulseLoaded: Promise<void> | null = null;
  function loadPulse(): Promise<void> {
    return (pulseLoaded ??= buildPulse());
  }
  async function buildPulse(): Promise<void> {
    const box = document.getElementById("pulse");
    if (!box) return;
    type Row = { slug: string; label: string; unit?: string; group?: string; status?: string; latest?: { t: string; v: number }; direction?: string; pctPerDecade?: number; sparkline?: { t: string; v: number }[] };
    const p = await fetch(`${root}api/pulse.json`)
      .then((r) => (r.ok ? (r.json() as Promise<{ rows?: Row[] }>) : null))
      .catch(() => null);
    if (!p || !Array.isArray(p.rows)) return;
    const globalBySlug = new Map<string, MapCase>();
    for (const c of (await hub.data)?.cases ?? []) {
      // One case per indicator: the one that stands, else the newest.
      const had = c.indicator ? globalBySlug.get(c.indicator) : undefined;
      if (isGlobal(c) && c.indicator && (!had || (c.group === "published" && had.group !== "published"))) globalBySlug.set(c.indicator, c);
    }
    const GROUP_NAME: Record<string, string> = { planet: "Climate, ice and oceans", life: "Life", civilization: "People and energy" };
    const TREND: Record<string, [string, string]> = { improving: ["▲", "Getting better"], worsening: ["▼", "Getting worse"], flat: ["", "Little change"] };
    const groups = new Map<string, Row[]>();
    for (const r of p.rows) if (r.status === "ok" && r.latest) groups.set(r.group ?? "other", [...(groups.get(r.group ?? "other") ?? []), r]);
    for (const [g, rows] of groups) {
      const sec = el("section", "pulse-g");
      sec.appendChild(el("h3", "pane-sub", GROUP_NAME[g] ?? g));
      const ul = el("ul", "rows");
      for (const r of rows) {
        const li = el("li", "pulse-row");
        li.id = `pulse-${r.slug.replace(/[^A-Za-z0-9_-]/g, "")}`;
        const [mark, words] = TREND[r.direction ?? "flat"] ?? TREND.flat!;
        const trend = el("span", `pulse-d wp--${safe(r.direction ?? "flat")}`);
        if (mark) trend.append(el("span", "pulse-mark", mark), " ");
        trend.append(`${words}${typeof r.pctPerDecade === "number" ? `, ${r.pctPerDecade > 0 ? "+" : ""}${String(r.pctPerDecade).replace("-", "−")} % in ten years` : ""}`);
        const now = el("span", "pulse-v");
        now.append(el("b", "", `${Number(r.latest!.v.toPrecision(3)).toLocaleString("en-US")}${r.unit ? ` ${r.unit}` : ""}`), ` (${/^\d{4}-\d{2}-\d{2}/.test(r.latest!.t) ? fmtDay(r.latest!.t) : r.latest!.t})`);
        li.append(el("span", "pulse-l", r.label), sparkline(r.sparkline ?? []), now, trend);
        const gc = globalBySlug.get(r.slug);
        if (gc) {
          const a = el("a", "link pulse-case", `${gc.group === "published" ? "" : `${gc.statusLabel}: `}${gc.title}`);
          a.href = caseHref(gc.id);
          a.dataset.case = gc.id;
          li.appendChild(a);
        }
        ul.appendChild(li);
      }
      sec.appendChild(ul);
      box.appendChild(sec);
    }
  }
  function sparkline(pts: { t: string; v: number }[]): SVGSVGElement {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 28");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "spark");
    svg.setAttribute("aria-hidden", "true");
    const vs = pts.map((p) => p.v).filter(Number.isFinite);
    if (vs.length < 2) return svg;
    const lo = Math.min(...vs);
    const hi = Math.max(...vs);
    const d = vs.map((v, i) => `${i ? "L" : "M"}${((i / (vs.length - 1)) * 100).toFixed(2)},${(26 - ((v - lo) / (hi - lo || 1)) * 24).toFixed(2)}`).join("");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("vector-effect", "non-scaling-stroke");
    svg.appendChild(path);
    return svg;
  }

  // ---- Metrics ------------------------------------------------------------------------------------------
  let metricsLoaded = false;
  async function loadMetrics(): Promise<void> {
    if (metricsLoaded) return;
    metricsLoaded = true;
    const box = document.getElementById("metrics");
    const m = await hub.metrics();
    if (!box || !m) return;
    box.replaceChildren(...metricsView(m));
  }
  const goCases = (patch: Partial<View>, bbox?: [number, number, number, number] | null) => {
    hub.touch();
    hub.set({ mode: "cases", open: false, metric: null, groups: [...GROUPS], topics: [...TOPICS], win: 0, end: null, ...patch });
    body.scrollTop = 0;
    if (bbox) hub.emit("fit", { bbox, maxZoom: 7 });
  };
  type Segment = [cls: string, n: number];
  /** One horizontal bar cut into parts; the words beside it carry the numbers. */
  const bar = (parts: Segment[], of: number) => {
    const b = el("span", "mx-track");
    b.setAttribute("aria-hidden", "true");
    for (const [cls, n] of parts) {
      if (!n) continue;
      const s = el("span", `mx-seg mx-seg--${cls}`);
      s.style.width = `${(n / of) * 100}%`;
      b.appendChild(s);
    }
    return b;
  };
  const legend = (items: [string, string][]) => {
    const p = el("p", "mx-legend");
    for (const [cls, label] of items) {
      const s = el("span");
      s.append(el("span", `mx-dot mx-seg--${cls}`), ` ${label}`);
      p.appendChild(s);
    }
    return p;
  };
  function metricsView(m: Metrics): Element[] {
    const out: Element[] = [];

    // How each kind of check did.
    const rules = m.rules.filter((r) => r.decided + r.expired > 0);
    if (rules.length) {
      out.push(el("h3", "pane-sub", "By kind of check"));
      out.push(legend([["held", "Held up"], ["withdrawn", "Withdrawn"], ["dropped", "False alarm"], ["expired", "Not confirmed"]]));
      const ul = el("ul", "mx-rules");
      for (const r of rules) {
        const held = r.decided - r.falsePositives - r.withdrawn;
        const parts: [string, number, string][] = [["held", held, `${held} held up`], ["withdrawn", r.withdrawn, `${r.withdrawn} withdrawn`], ["dropped", r.falsePositives, plural(r.falsePositives, "false alarm")], ["expired", r.expired, `${r.expired} not confirmed`]];
        const li = el("li");
        li.append(el("b", "", r.label), bar(parts.map(([c, n]) => [c, n]), r.decided + r.expired), el("span", "mx-words", parts.filter(([, n]) => n).map(([, , w]) => w).join(", ")));
        ul.appendChild(li);
      }
      out.push(ul, el("p", "pane-note", "“Held up” means a second, independent source agreed and nothing has disproved it since; it includes confirmed cases still waiting for review. Cases still being checked are not counted."));
    }

    // Publishing over time: a pause shows as a gap.
    const pts = m.timeline.points;
    const all = pts.reduce((a, p) => a + p.published + p.withdrawn, 0);
    if (all) {
      out.push(el("h3", "pane-sub", `Cases published, by ${m.timeline.bucket}`), legend([["held", "Still stands"], ["withdrawn", "Withdrawn since"]]), timeline(m, all));
      const table = el("details", "mx-table");
      const t = el("table");
      t.append(tr("th", [`${m.timeline.bucket === "day" ? "Day" : m.timeline.bucket === "week" ? "Week of" : "Month of"}`, "Still stand", "Withdrawn since"]), ...pts.map((p) => tr("td", [fmtDay(p.t), String(p.published), String(p.withdrawn)])));
      table.append(el("summary", "", "The same as a table"), t);
      out.push(table);
    }

    // What's at stake.
    if (m.stake.length) {
      out.push(el("h3", "pane-sub", "What’s at stake"));
      const ul = el("ul", "rows");
      for (const s of m.stake) {
        const li = el("li");
        const b = el("button", "mx-metric");
        b.type = "button";
        b.append(el("span", "mx-k", s.label), el("b", "mx-v", s.display), el("span", "mx-x", s.explain), el("span", "mx-go", `Show ${s.caseIds.length === 1 ? "the case" : `these ${s.caseIds.length} cases`}`));
        b.addEventListener("click", () => {
          const ids = new Set(s.caseIds);
          goCases({ metric: s.key }, boundsOf((data?.cases ?? []).filter((c) => ids.has(c.id) && !isGlobal(c))));
        });
        li.appendChild(b);
        ul.appendChild(li);
      }
      out.push(ul, el("p", "pane-note", `For scale: nature does about $${m.nature.lowUsd / 1e12}–${m.nature.highUsd / 1e12} trillion worth of work for us every year (${m.nature.source}).`));
    }

    // By topic and by place: every case opened, whatever became of it.
    const counted = (title: string, items: [label: string, n: number, go: () => void][]) => {
      if (!items.length) return;
      const max = Math.max(...items.map(([, n]) => n));
      const ul = el("ul", "mx-bars");
      for (const [label, n, go] of items) {
        const b = el("button", "mx-bar");
        b.type = "button";
        b.append(el("span", "mx-bl", label), bar([["count", n]], max), el("span", "mx-bn", n.toLocaleString("en-US")));
        b.addEventListener("click", go);
        const li = el("li");
        li.appendChild(b);
        ul.appendChild(li);
      }
      out.push(el("h3", "pane-sub", title), ul);
    };
    counted(
      "All cases opened, by topic",
      TOPICS.filter((t) => m.totals.byTopic[t])
        .sort((a, b) => m.totals.byTopic[b]! - m.totals.byTopic[a]!)
        .map((t) => [TOPIC_LABEL[t], m.totals.byTopic[t]!, () => goCases({ topics: [t] })]),
    );
    counted(
      "All cases opened, by place",
      m.places.map((p) => [p.name, p.n, () => goCases({}, boundsOf((data?.cases ?? []).filter((c) => p.caseIds.includes(c.id))))]),
    );
    return out;
  }
  const tr = (tag: "th" | "td", cells: string[]) => {
    const r = el("tr");
    for (const c of cells) r.append(el(tag, "", c));
    return r;
  };
  function timeline(m: Metrics, all: number): SVGSVGElement {
    const NS = "http://www.w3.org/2000/svg";
    const make = (tag: string, attrs: Record<string, string | number>, text?: string) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      if (text !== undefined) n.textContent = text;
      return n;
    };
    const pts = m.timeline.points;
    const [W, H, TOP] = [360, 96, 16];
    const max = Math.max(1, ...pts.map((p) => p.published + p.withdrawn));
    const step = W / pts.length;
    const w = Math.min(24, Math.max(1.5, step - 2));
    const svg = make("svg", { viewBox: `0 0 ${W} ${TOP + H + 20}`, class: "mx-time", role: "img", "aria-label": `${all} cases published between ${fmtDay(pts[0]!.t)} and today, by ${m.timeline.bucket}. The numbers are in the table below.` }) as SVGSVGElement;
    svg.append(make("line", { x1: 0, x2: W, y1: TOP + H + 0.5, y2: TOP + H + 0.5, class: "axis" }));
    pts.forEach((p, i) => {
      const x = i * step + (step - w) / 2;
      let y = TOP + H;
      const g = make("g", {});
      g.append(make("title", {}, `${fmtDay(p.t)}: ${p.published} still stand, ${p.withdrawn} withdrawn since`), make("rect", { x: i * step, y: TOP, width: step, height: H, class: "hit" }));
      for (const [cls, n] of [["held", p.published], ["withdrawn", p.withdrawn]] as const) {
        if (!n) continue;
        const h = Math.max(1.5, (n / max) * H - 2); // a 2 px gap between the parts
        y -= h;
        g.append(make("rect", { x, y, width: w, height: h, class: `mx-seg--${cls}` }));
        y -= 2;
      }
      svg.append(g);
      if (p.published + p.withdrawn === max) svg.append(make("text", { x: x + w / 2, y: y - 2, "text-anchor": "middle" }, String(max)));
    });
    const y = TOP + H + 16;
    svg.append(make("text", { x: 0, y }, fmtDay(pts[0]!.t)), make("text", { x: W, y, "text-anchor": "end" }, "today"));
    return svg;
  }

  // ---- About: the reply anchor --------------------------------------------------------------------
  const toChallenge = () => {
    hub.set({ mode: "about", open: false, panel: true });
    document.getElementById("challenge")?.scrollIntoView({ block: "start" });
  };
  if (location.hash === "#challenge") toChallenge();
  addEventListener("hashchange", () => location.hash === "#challenge" && toChallenge());

  // ---- Situation: the strip opens Planet at the briefing; indicator items scroll to their row ----
  const toBrief = () => document.getElementById("sit-brief")?.scrollIntoView({ block: "start", behavior: smooth() });
  document.querySelector<HTMLAnchorElement>(".sit-strip[data-situation]")?.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    hub.touch();
    hub.set({ mode: "planet", open: false, panel: true });
    if (phone.matches && snap === "peek") setSnap("half");
    requestAnimationFrame(toBrief);
  });
  body.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>("a.sit-link[data-indicator]");
    if (!a) return;
    e.preventDefault();
    void loadPulse().then(() => {
      const row = document.getElementById(`pulse-${a.dataset.indicator}`);
      if (!row) return;
      row.scrollIntoView({ block: "center", behavior: smooth() });
      row.classList.add("is-flagged");
    });
  });

  // ---- Esc: innermost first ------------------------------------------------------------------------
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    const t = e.target as HTMLElement;
    if (t.closest?.(".xp-search")) return; // the search box closes its own list
    if (hub.get().open) {
      e.preventDefault();
      closeCase();
    }
  });

  // ---- wire up --------------------------------------------------------------------------------------
  let lastSel: string | null = null;
  let listScroll = 0;
  hub.subscribe((v, prev, origin) => {
    if (origin === "camera") return;
    if (v.mode !== prev.mode || v.open !== prev.open) {
      if (v.open && !prev.open) listScroll = body.scrollTop;
      renderMode(v);
      // A new mode starts at its top; closing a case returns to where the list was.
      body.scrollTop = !v.open && prev.open && v.mode === prev.mode ? listScroll : 0;
    }
    if (v.panel !== prev.panel) renderFold(v);
    if (v.metric !== prev.metric) void renderMetricChip(v).then(() => renderList(hub.get()));
    else if (v.groups !== prev.groups || v.topics !== prev.topics || v.win !== prev.win || v.end !== prev.end) {
      limit = LIST_STEP;
      renderList(v);
    }
    renderFilters(v);
    if (v.sel !== lastSel) {
      lastSel = v.sel;
      markSel(v.sel);
    }
    void renderCase(v);
  });
  const v0 = hub.get();
  renderMode(v0);
  renderFold(v0);
  setSnap("half");
  void hub.data.then(async (d) => {
    if (!d) return;
    data = d;
    byId = new Map(d.cases.map((c) => [c.id, c]));
    buildFilters(d.cases);
    renderFilters(hub.get());
    await renderMetricChip(hub.get());
    renderList(hub.get());
    void renderCase(hub.get());
  });
  void renderCase(v0);
}
