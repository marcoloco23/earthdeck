// The landing's interactive globe: the lazy chunk with MapLibre, started once the page has painted
// (web/src/site/main.ts) and laid over the still globe in the same box. It shares one state
// with the panel (web/src/site/hub.ts): the panel filters, opens cases and switches modes; the map
// clusters and colours the cases, flies to what is selected, draws the case outline and its
// evidence overlay, and runs the live layers.
//
// Open data throughout, with one stated exception: zoomed in past the Sentinel-2 mosaic, and only when
// the site has a key for it, the background is Esri World Imagery (commercial; "deep zoom" below). It
// is never evidence, the map says so while it shows, and "Open imagery only" in the credits turns it off.
// Otherwise: the shared zoom-dependent basemap (web/src/layers/basemap.ts); per-case evidence
// overlays from GFW (forest alerts) and GIBS HLS (30 m before/after); live layers from any module in
// web/src/layers/ that registers a group (weather.ts here; others register themselves). Every
// overlay is decoration: when a source fails, the map just shows less. Ledger text is public input —
// everything below is built with textContent, never innerHTML.

import maplibregl, { type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./explore.css";
import { el, reducedMotion } from "../../ui";
import {
  BASEMAP_LABELS_BELOW,
  CAP_SCHEME,
  DEEP_ID,
  basemapStyle,
  deepEntry,
  deepStyleUrl,
  gibsDay,
  liveImagerySupported,
  liveSpan,
  mountBasemapCaption,
  opacityFor,
  registerDeepImagery,
  registerLiveImagery,
  todayOverlays,
  validArcgisKey,
  type BasemapEntry,
} from "../../layers/basemap";
import { addLayer, handleFor, stormsLayer, WEATHER_LAYERS, type LayerHandle, type Legend, type RasterSpec } from "../../layers/weather";
import { layerGroups, onLayerGroup, registerLayerGroup, type CustomLayer, type LayerGroup, type RegisteredLayer } from "../../layers/registry";
import type { Hub } from "../hub";
import {
  CLUSTER_PROPERTIES,
  DEFAULT_VIEW,
  EASE_IN_OUT,
  MAX_MAP_ZOOM,
  caseFeatures,
  clusterGroup,
  dayOf,
  decodeView,
  deepZoomCap,
  defaultOverlays,
  endMsOf,
  firstDay,
  fmtDay,
  isGlobal,
  isListed,
  isVisible,
  search,
  setDeepZoom,
  topicOfCase,
  windowRange,
  type Hit,
  type Kind,
  type MapCase,
  type MapData,
  type Metrics,
  type View,
} from "./model";

// Every module in web/src/layers/ runs once, so a layer group registers itself just by existing there.
import.meta.glob(["../../layers/*.ts", "!../../layers/*.test.ts"], { eager: true });

const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";
const HLS = (day: string) => `${GIBS}/HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/${day}/GoogleMapsCompatible_Level12/{z}/{y}/{x}.png`;
const GFW = (from: string, to: string) =>
  `https://tiles.globalforestwatch.org/gfw_integrated_alerts/latest/dynamic/{z}/{x}/{y}.png?render_type=true_color&start_date=${from}&end_date=${to}`;
const FALLBACK_STYLE = "https://tiles.openfreemap.org/styles/dark";
const GIBS_WMS = "https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi";
/** Sea-surface temperature against normal, GIBS "default" = the latest complete day (verified 2026-12-23). The scale is NASA's own colour map for the layer. */
const SST_ANOMALY: RasterSpec = {
  kind: "raster",
  id: "cl-sst",
  title: "Ocean heat against normal",
  tiles: [`${GIBS}/GHRSST_L4_MUR_Sea_Surface_Temperature_Anomalies/default/default/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png`],
  maxzoom: 7,
  opacity: 0.85,
  attribution: "NASA EOSDIS GIBS · GHRSST MUR (JPL)",
  publicSafe: true,
  note: "Sea-surface temperature against the average for the date. Latest day, about a day behind.",
  dimBase: true,
  legend: {
    title: "Sea surface against normal",
    unit: "°C",
    stops: [[-3, "#7400d6"], [-2, "#0094ff"], [-1, "#88ff84"], [-0.5, "#bff4a3"], [0, "#cacab7"], [0.5, "#fff679"], [1, "#ffb601"], [2, "#f90113"], [3, "#88000f"]],
    ticks: [-3, -2, -1, 0, 1, 2, 3],
  },
};
/** Sea-ice concentration from the same analysis (GHRSST MUR), latest day. */
const SEA_ICE: RasterSpec = {
  kind: "raster",
  id: "cl-ice",
  title: "Sea ice",
  tiles: [`${liveImagerySupported() ? GIBS.replace("https", CAP_SCHEME) : GIBS}/GHRSST_L4_MUR_Sea_Ice_Concentration/default/default/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png`],
  maxzoom: 7,
  opacity: 0.85,
  attribution: "NASA EOSDIS GIBS · GHRSST MUR (JPL)",
  publicSafe: true,
  note: "How much of the sea surface is ice, latest day, about a day behind. Web maps stop at 85°: the cap around the pole is left open, not filled in.",
  dimBase: true,
  legend: {
    title: "Share of the sea surface that is ice",
    unit: "%",
    stops: [[0, "#111111"], [10, "#a300a3"], [20, "#b100ff"], [30, "#0700ff"], [40, "#00bdff"], [50, "#00d98e"], [60, "#1eb400"], [70, "#d2f000"], [80, "#ff7f00"], [90, "#ff3333"], [100, "#ffffff"]],
    ticks: [0, 20, 40, 60, 80, 100],
  },
};
/** Fires and other hot spots the VIIRS instrument saw on the last complete day (GIBS WMS draws the detections as dots). */
const fireDay = gibsDay(new Date());
const FIRES: RasterSpec = {
  kind: "raster",
  id: "cl-fires",
  title: "Fires and hot spots",
  tiles: [`${GIBS_WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=VIIRS_NOAA20_Thermal_Anomalies_375m_All&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256&FORMAT=image/png&TRANSPARENT=true&TIME=${fireDay}`],
  maxzoom: 9,
  opacity: 1,
  attribution: "NASA EOSDIS GIBS · VIIRS NOAA-20 (FIRMS)",
  publicSafe: true,
  note: `Every place the satellite measured unusual heat on ${fmtDay(fireDay)}: wildfires, farm burning, gas flares, volcanoes. A dot is a detection, not a confirmed fire.`,
};
const USGS_WEEK = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson";

const STORMS_FILE = "api/storms.json";

const DAY_MS = 86_400_000;
/** How close fly-to gets, per case type: fires stay coarse (the pin is a cluster centroid on purpose). */
const MAX_ZOOM: Record<Kind, number> = { forest: 11.5, fire: 7.5, flaring: 9, "flaring-stopped": 9, methane: 7, other: 8 };
const WORLD = DEFAULT_VIEW.center;
/** The link named a camera (`#map:…&c=…`): keep it rather than fitting the globe to the screen. */
const decodedCamera = () => location.hash.startsWith("#map:") && /[&:]c=/.test(location.hash);

// What became of a case, as on the panel's tally (base.css, --o-*; the dark set, the map is always
// dark). A false alarm or an open case is hollow, so it never reads as something that stands.
const ST = { published: "#ff9f5a", withdrawn: "#ab98f2", other: "#c3d0d4" };
const INK = "#050c10";
const LIGHT = "#eaf3f4";

const shift = (iso: string, days: number) => dayOf(Date.parse(iso) + days * DAY_MS);

interface Options {
  figure: HTMLElement;
  data: MapData;
  hub: Hub;
}

export function mountExplorer({ figure, data, hub }: Options): void {
  const cases = data.cases.filter((c) => /^[A-Za-z0-9-]{1,64}$/.test(c.id) && Number.isFinite(c.lon) && Number.isFinite(c.lat));
  const byId = new Map(cases.map((c) => [c.id, c]));
  const local = cases.filter((c) => !isGlobal(c));
  const root = hub.root;
  const latestDay = dayOf(Date.parse(data.generatedAt) || Date.now());
  const startDay = firstDay(local) ?? latestDay;
  let only: Set<string> | null = null;
  const v0 = hub.get();

  // ---- DOM shell ----------------------------------------------------------------------------------
  const xp = el("div", "xp");
  xp.tabIndex = 0;
  xp.setAttribute("role", "region");
  xp.setAttribute("aria-label", "Map of the cases. Arrow keys move between cases, Enter opens one, Escape closes.");
  const mapBox = el("div", "xp-map");
  const top = el("div", "xp-top");
  const bar = el("div", "xp-time");
  const tip = el("div", "xp-tip");
  tip.hidden = true;
  const live = el("p", "sr-only");
  live.setAttribute("aria-live", "polite");
  xp.append(mapBox, top, bar, tip, live);
  figure.appendChild(xp);
  // The still globe gives way once the live one has something to show.
  const goLive = () => figure.classList.add("is-live");

  let map: maplibregl.Map;
  const liveSat = registerLiveImagery(maplibregl);
  try {
    map = new maplibregl.Map({
      container: mapBox,
      // The cloud-free base, so the land is always in sight and the first picture never swaps under the
      // reader; the day's real, cloudy picture is the "Today from orbit" layer. The sky is MapLibre's
      // own globe atmosphere (a scattering glow at the limb), faded out as the ground fills the view.
      style: { ...basemapStyle({ clear: true, live: liveSat }), sky: { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 4.5, 0.6, 7, 0] } },
      center: v0.center,
      zoom: v0.zoom,
      pitch: v0.pitch,
      bearing: v0.bearing,
      maxPitch: 60,
      maxZoom: MAX_MAP_ZOOM, // the deepest the imagery is sharp at (model.ts): never a blurred or blank frame
      keyboard: false, // arrows cycle cases instead (see the keyboard section)
      attributionControl: false, // added below, in its own order
      fadeDuration: 240,
    });
  } catch {
    xp.remove(); // no WebGL: the still globe and its pins stay
    return;
  }
  // Test hook (browser tests project a case to screen pixels); read-only use, nothing secret.
  (xp as HTMLElement & { xpMap?: maplibregl.Map }).xpMap = map;
  // The hand-over from the still globe is one crossfade onto a finished picture: the same cloud-free
  // Earth from the same viewpoint, with its markers and names already drawn. So: the first moment
  // nothing is loading any more.
  map.once("load", () => map.once("idle", goLive));
  window.setTimeout(goLive, 4000); // slow tiles: a half-drawn live map beats a still one that ignores you
  map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
  const caption = mountBasemapCaption(map, { clear: true, live: liveSat });
  // …and, above that line, which live layers are drawn over it, and the colour scale of the top one.
  // Both stand beside the zoom buttons, out of their column: switching a layer on must not push the buttons.
  const drawn = el("p", "layers-on");
  const legendBox = el("div", "xp-legend");
  legendBox.hidden = true;
  const side = el("div", "xp-side");
  side.append(legendBox, drawn);
  xp.querySelector(".bm-caption")?.before(side);

  // Credits open when the reader asks, never by themselves: MapLibre unfolds the box whenever a layer
  // brings a new credit, which used to cover the time bar. (The footer lists them all too.)
  const credits = xp.querySelector<HTMLDetailsElement>(".maplibregl-ctrl-attrib");
  if (credits) {
    const OPEN = "maplibregl-compact-show";
    let asked = false;
    credits.querySelector("summary")?.addEventListener("click", () => (asked = !credits.classList.contains(OPEN)), { capture: true });
    const fold = () => {
      if (!credits.classList.contains(OPEN)) asked = false;
      else if (!asked) {
        credits.classList.remove(OPEN);
        credits.removeAttribute("open");
      }
    };
    new MutationObserver(fold).observe(credits, { attributes: true, attributeFilter: ["class"] });
    fold();
  }

  // ---- deep zoom: Esri World Imagery, the one source on this site that is not open data ---------------
  // Only when api/map.json carries a key, and until the reader ticks "Open imagery only" (in the credits,
  // remembered in this browser). Without a key nothing here runs and the map is the open one, as before.
  // Esri's style document is read when the reader comes near the crossfade zoom, never earlier, and
  // tiles are asked for only while the layer is drawn (from map zoom 13): that keeps the demand on the
  // key's free monthly tiles low. The zoom limit follows what Esri really has at the place in view.
  const deepKey = validArcgisKey(data.deepImagery?.key) ? data.deepImagery.key : null;
  if (deepKey && credits) {
    const OPEN_ONLY = "tk-open-imagery";
    const NEAR = 12; // one level before the crossfade starts
    let openOnly = false;
    try {
      openOnly = localStorage.getItem(OPEN_ONLY) === "1";
    } catch {
      /* no storage: the choice lasts for this visit */
    }
    let state: "off" | "loading" | "on" | "failed" = "off";
    let entry: BasemapEntry | null = null;
    let linkZoom: number | undefined;
    const missing = new Set<string>();
    let recapSoon = 0;
    let easing = false; // our own way back to the limit is under way
    const drawn = () => state === "on" && !!map.getLayer(DEEP_ID);
    /** Stop the zoom where Esri's picture stops at this place; say what is on screen. */
    const recap = () => {
      const c = map.getCenter();
      const cap = drawn() ? deepZoomCap(missing, c.lng, c.lat) : MAX_MAP_ZOOM;
      caption.deep(cap > MAX_MAP_ZOOM ? entry : null);
      if (map.getMaxZoom() === cap || easing) return;
      if (map.getZoom() <= cap + 0.01 || reducedMotion()) return void map.setMaxZoom(cap);
      // Deeper than the picture goes here: ease back, then set the limit. (Starting a move ends the one
      // under way, and MapLibre reports that end from inside the call: hence the flag, and `later`.)
      easing = true;
      camera(() => map.easeTo({ zoom: cap, duration: 250, easing: EASE_IN_OUT }));
      map.once("moveend", () => {
        easing = false;
        later();
      });
    };
    /** After the frame MapLibre is in: tiles are reported, and moves end, while it draws. Once for all of them. */
    const later = () => {
      window.clearTimeout(recapSoon);
      recapSoon = window.setTimeout(recap, 0);
    };
    const drop = (next: "off" | "failed") => {
      state = next;
      entry = null;
      if (map.getLayer(DEEP_ID)) map.removeLayer(DEEP_ID);
      if (map.getSource(DEEP_ID)) map.removeSource(DEEP_ID);
      recap();
    };
    const ensure = () => {
      if (openOnly || state !== "off" || map.getZoom() < NEAR || !map.getLayer("bm-eox")) return;
      state = "loading";
      fetch(deepStyleUrl(deepKey), { referrerPolicy: "strict-origin-when-cross-origin" })
        .then((r) => (r.ok ? r.json() : null))
        .then((style: unknown) => {
          const d = deepEntry(style, deepKey);
          if (!d) throw new Error("Esri's style document is not as documented");
          if (openOnly || !map.getLayer("bm-eox")) return void (state = "off");
          registerDeepImagery(maplibregl, d.template, {
            missing: (z, x, y) => {
              missing.add(`${z}/${x}/${y}`);
              later();
            },
            // Key not valid here, expired, or the month's free tiles used up: back to the open map for this visit.
            refused: () => window.setTimeout(() => state === "on" && drop("failed"), 0),
          });
          entry = d.entry;
          const layers = map.getStyle().layers;
          const above = layers[layers.findIndex((l) => l.id === "bm-eox") + 1]?.id;
          map.addSource(DEEP_ID, { type: "raster", tiles: entry.tiles, tileSize: d.tileSize, maxzoom: entry.maxzoom, attribution: entry.attribution });
          // The mosaic stays drawn below: where Esri has nothing the reader sees that, never a hole.
          map.addLayer({ id: DEEP_ID, type: "raster", source: DEEP_ID, minzoom: entry.fadeIn![0], paint: { "raster-opacity": opacityFor(entry), "raster-fade-duration": 200 } }, above);
          state = "on";
          recap();
          // A link that named a deeper view: on to it, as a link does, if the reader has not gone elsewhere
          // meanwhile. After the next frame: until then MapLibre still holds the camera to the old limit.
          const deeper = linkZoom;
          linkZoom = undefined;
          if (deeper !== undefined) {
            map.once("render", () =>
              window.setTimeout(() => {
                const v = hub.get();
                if (!v.open && v.zoom >= MAX_MAP_ZOOM - 0.01) hub.set({ zoom: deeper }, { origin: "url" });
              }, 0),
            );
          }
        })
        .catch((e: unknown) => {
          state = "failed";
          console.warn("deep-zoom imagery unavailable, the map stays on open imagery:", e instanceof Error ? e.message : e);
        });
    };
    const apply = () => {
      setDeepZoom(!openOnly);
      if (openOnly) drop("off");
      else ensure();
    };
    if (!openOnly) {
      setDeepZoom(true);
      const z = hub.entryHash.startsWith("#map:") ? decodeView(hub.entryHash)?.zoom : undefined; // read again, now that deeper is allowed
      if (z !== undefined && z > MAX_MAP_ZOOM) linkZoom = z;
    }
    map.on("zoom", ensure);
    map.on("moveend", () => {
      ensure();
      later();
    });
    map.once("load", ensure);

    const row = el("label", "xp-open-only");
    const tick = el("input");
    tick.type = "checkbox";
    tick.checked = openOnly;
    tick.addEventListener("change", () => {
      openOnly = tick.checked;
      try {
        if (openOnly) localStorage.setItem(OPEN_ONLY, "1");
        else localStorage.removeItem(OPEN_ONLY);
      } catch {
        /* see above */
      }
      apply();
    });
    row.append(tick, "Open imagery only");
    const note = el("p", "xp-open-note");
    const terms = el("a");
    terms.href = "https://www.esri.com/en-us/legal/requirements/arcgis-location-platform-agreement";
    terms.target = "_blank";
    terms.rel = "noopener";
    terms.textContent = "Esri’s terms";
    note.append("Zoomed in close, the background is Esri World Imagery: commercial, undated, never our evidence. Tick to stay on open data. ", terms, ".");
    credits.append(row, note);
  }

  // Basemap fallback: GIBS failing before any tile arrives → OpenFreeMap (keyless vector).
  let baseLoaded = false;
  let baseErrors = 0;
  let fellBack = false;
  map.on("sourcedata", (e) => {
    if (e.sourceId === "bm-gibs" && e.isSourceLoaded) baseLoaded = true;
  });
  map.on("error", (e) => {
    const src = (e as unknown as { sourceId?: string }).sourceId;
    if (!src) console.warn("map:", e.error?.message ?? e); // style/expression problems; tile misses stay quiet
    if (src === "bm-gibs" && !baseLoaded && !fellBack && ++baseErrors >= 4) {
      fellBack = true;
      map.removeControl(caption);
      map.setStyle(FALLBACK_STYLE);
      map.once("style.load", () => {
        try {
          map.setProjection({ type: "globe" });
        } catch {
          /* mercator is fine */
        }
        addCaseLayers();
        mapLoaded = true;
        drawOverlays();
        for (const [id, on] of liveState) if (on) void setLive(id, true, true);
      });
    }
  });

  // ---- the cases: clustered at low zoom, coloured by what became of them ---------------------------------
  const all = caseFeatures(local); // stable numeric ids, so hover/selection survive re-filtering
  const fidOf = new Map(all.features.map((f) => [f.properties.id, f.id]));
  const visible = () => {
    const end = endMsOf(hub.get(), data.generatedAt);
    return local.filter((c) => isVisible(c, hub.get(), end, only));
  };
  /** The markers to draw: what the filters let through, and always the selected case (a link can name any). */
  const markers = (vis: MapCase[]) => {
    const ids = new Set(vis.map((c) => c.id)).add(hub.get().sel ?? "");
    return { type: "FeatureCollection", features: all.features.filter((f) => ids.has(f.properties.id)) } as GeoJSON.FeatureCollection;
  };
  function addCaseLayers(): void {
    if (map.getSource("cases")) return;
    map.addSource("cases", {
      type: "geojson",
      data: markers(visible()),
      cluster: true,
      clusterRadius: 42,
      clusterMaxZoom: 6,
      clusterProperties: CLUSTER_PROPERTIES as unknown as Record<string, unknown>,
    });
    // = clusterGroup() in model.ts: a status colour only when the whole cluster has that status.
    const clusterColor = ["case", ["==", ["get", "pub"], ["get", "point_count"]], ST.published, ["==", ["get", "wd"], ["get", "point_count"]], ST.withdrawn, ST.other] as unknown as string;
    map.addLayer({
      id: "cl",
      type: "circle",
      source: "cases",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": clusterColor,
        "circle-opacity": 0.9,
        "circle-radius": ["step", ["get", "point_count"], 13, 10, 16, 50, 20, 200, 25],
        "circle-stroke-color": ["case", ["boolean", ["feature-state", "hover"], false], LIGHT, "rgba(5, 12, 16, 0.85)"],
        "circle-stroke-width": 2,
      },
    });
    map.addLayer({
      id: "cl-n",
      type: "symbol",
      source: "cases",
      filter: ["has", "point_count"],
      layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 12.5, "text-allow-overlap": true },
      paint: { "text-color": INK },
    });
    const hot = ["boolean", ["feature-state", "hover"], false];
    // Zoomed out a case is a dot. Zoomed in (where the map shows towns and roads) the dot opens into
    // a ring, so it marks the place without covering the place's own name.
    const z = (far: unknown, near: unknown) => ["interpolate", ["linear"], ["zoom"], 7, far, 8.5, near];
    const tone = ["match", ["get", "g"], "published", ST.published, "withdrawn", ST.withdrawn, ST.other];
    map.addLayer({
      id: "pt",
      type: "circle",
      source: "cases",
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-radius": z(["+", 6, ["case", hot, 2.5, 0]], ["+", 15, ["case", hot, 2, 0]]) as unknown as number,
        "circle-color": ["match", ["get", "g"], "published", ST.published, INK] as unknown as string,
        "circle-opacity": z(["match", ["get", "g"], "published", 1, 0.55], 0.1) as unknown as number,
        "circle-stroke-color": z(["case", hot, LIGHT, ["match", ["get", "g"], "published", INK, "withdrawn", ST.withdrawn, ST.other]], ["case", hot, LIGHT, tone]) as unknown as string,
        "circle-stroke-width": z(2, 2.5) as unknown as number,
      },
    });
    map.addLayer({
      id: "pt-sel",
      type: "circle",
      source: "cases",
      filter: ["==", ["get", "id"], hub.get().sel ?? ""],
      paint: { "circle-radius": z(13, 22) as unknown as number, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": LIGHT, "circle-stroke-width": 2 },
    });
    // Town and village names go on top: they only show where a case is a ring, and a ring must not strike through the name of the place it marks.
    for (const id of ["bm-village", "bm-town"]) if (map.getLayer(id)) map.moveLayer(id);
  }
  function applyFilter(): void {
    const vis = visible();
    (map.getSource("cases") as GeoJSONSource | undefined)?.setData(markers(vis));
    const from = windowRange(hub.get().win, endMs())[0];
    // The list beside the map counts planet-wide cases too; they have no place to put a marker on. Say so, so the two numbers agree.
    const wide = cases.filter((c) => isGlobal(c) && isListed(c, hub.get(), endMs(), only)).length;
    timeLabel.textContent = `${from === null ? "Up to" : `${fmtDay(dayOf(from + 1))} to`} ${fmtDay(dayOf(endMs()))}: ${vis.length} on the map${wide ? `, ${wide} planet-wide` : ""}`;
  }

  // Hover: the headline in a small tip; the panel row lights up too.
  let hovered: { src: string; id: number } | null = null;
  const setHover = (h: { src: string; id: number } | null) => {
    if (hovered) map.setFeatureState({ source: "cases", id: hovered.id }, { hover: false });
    hovered = h;
    if (h) map.setFeatureState({ source: "cases", id: h.id }, { hover: true });
  };
  const showTip = (e: MapLayerMouseEvent, text: string) => {
    tip.textContent = text;
    tip.hidden = false;
    tip.style.transform = `translate(${Math.round(e.point.x)}px, ${Math.round(e.point.y) - 14}px) translate(-50%, -100%)`;
  };
  // Hit-testing in screen space. MapLibre's own circle hit-test on the globe shrinks toward the
  // limb (a dot drawn 13 px wide took clicks only ~6 px from its centre at zoom 2), and the drawn
  // dots are small anyway. So: the nearest visible dot within HIT_PX of the pointer wins, else a
  // cluster whose drawn disc (+4 px) holds the pointer. Dots behind the globe are skipped.
  const hitPx = () => (map.getZoom() >= 8.5 ? 19 : map.getZoom() > 7 ? 15 : 12); // the dot opens into a ring when zoomed in
  const clusterR = (n: number) => (n >= 200 ? 25 : n >= 50 ? 20 : n >= 10 ? 16 : 13) + 4;
  type MarkerHit = { kind: "pt" | "cl"; f: maplibregl.MapGeoJSONFeature };
  function pick(pt: maplibregl.Point): MarkerHit | null {
    if (!map.getLayer("pt")) return null;
    let best: MarkerHit | null = null;
    let bestD = Infinity;
    const pad = 28;
    for (const f of map.queryRenderedFeatures([[pt.x - pad, pt.y - pad], [pt.x + pad, pt.y + pad]], { layers: ["pt", "cl"] })) {
      const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates as [number, number];
      const p = map.project([lon, lat]);
      const back = map.unproject(p);
      if (Math.abs(back.lat - lat) > 0.5 || Math.abs(((back.lng - lon + 540) % 360) - 180) > 0.5) continue; // far side
      const d = Math.hypot(p.x - pt.x, p.y - pt.y);
      const isCl = f.layer.id === "cl";
      const reach = isCl ? clusterR(Number(f.properties?.point_count ?? 0)) : hitPx();
      if (d > reach) continue;
      // Dots beat clusters; nearer beats farther.
      const score = isCl ? d + 1000 : d;
      if (score < bestD) {
        bestD = score;
        best = { kind: isCl ? "cl" : "pt", f };
      }
    }
    return best;
  }
  map.on("zoomstart", () => clearHover()); // the tip names what is under the pointer, and a zoom moves that away
  const clearHover = () => {
    if (!hovered) return;
    map.getCanvas().style.cursor = "";
    setHover(null);
    tip.hidden = true;
    hub.emit("hot", { id: null });
  };
  map.on("mousemove", (e) => {
    const h = pick(e.point);
    const f = h?.f;
    if (!h || !f || typeof f.id !== "number") return clearHover();
    map.getCanvas().style.cursor = "pointer";
    if (hovered?.id !== f.id) setHover({ src: h.kind, id: f.id });
    if (h.kind === "pt") {
      showTip(e, String(f.properties?.title ?? ""));
      hub.emit("hot", { id: String(f.properties?.id ?? "") });
    } else {
      const n = Number(f.properties?.point_count ?? 0);
      const what = clusterGroup(f.properties as { point_count: number; pub?: number; wd?: number });
      const pub = Number(f.properties?.pub ?? 0);
      showTip(e, `${n} ${what === "mixed" ? "" : `${what} `}cases${what === "mixed" && pub ? `, ${pub} published` : ""}. Click to zoom in.`);
    }
  });
  map.getCanvas().addEventListener("mouseleave", clearHover);
  map.on("click", (e) => {
    const h = pick(e.point);
    if (h?.kind === "pt") {
      const id = String(h.f.properties?.id ?? "");
      if (byId.has(id)) open(id);
      return;
    }
    if (h?.kind === "cl") {
      const cid = h.f.properties?.cluster_id;
      if (typeof cid !== "number") return;
      void (map.getSource("cases") as GeoJSONSource)
        .getClusterExpansionZoom(cid)
        .then((z) => map.easeTo({ center: (h.f.geometry as GeoJSON.Point).coordinates as [number, number], zoom: Math.max(z + 0.3, map.getZoom() + 1.5), duration: reducedMotion() ? 0 : 700, easing: EASE_IN_OUT }))
        .catch(() => {});
      return;
    }
    const v = hub.get();
    if (v.sel && !v.open) hub.set({ sel: null });
  });
  // The panel's rows light the marker.
  let rowHot: number | null = null;
  hub.on("hot", ({ id }) => {
    if (rowHot !== null) map.setFeatureState({ source: "cases", id: rowHot }, { hover: false });
    rowHot = id ? (fidOf.get(id) ?? null) : null;
    if (rowHot !== null && map.getSource("cases")) map.setFeatureState({ source: "cases", id: rowHot }, { hover: true });
  });

  function open(id: string): void {
    hub.touch();
    const c = byId.get(id);
    hub.set({ sel: id, open: true, overlays: c ? defaultOverlays(c) : [] }, { push: !hub.get().open });
  }

  const endMs = () => endMsOf(hub.get(), data.generatedAt);

  // ---- camera: follow the camera into the URL; fly where the panel points -------------------------------
  const follow = () => {
    const c = map.getCenter();
    hub.set({ center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() }, { origin: "camera" });
  };
  // A camera call of ours ends whatever motion is under way, and MapLibre reports that as a "moveend"
  // from inside the call. Where that motion happened to be is not a place the reader went, and it must
  // not go into the view: written there while the hub was still telling everyone that a case had closed,
  // it read as a camera named by a link, and the map flew to it and not back to the reader's place.
  let own = false;
  function camera(go: () => void): void {
    own = true;
    try {
      go();
    } finally {
      own = false;
    }
    if (map.isMoving()) return;
    // A jump (reduced motion, or the padding alone) is there already; the idle turn it ended goes on.
    if (spinning) spinStep();
    else follow();
  }
  map.on("moveend", () => {
    if (own) return;
    if (spinning) return void spinStep(); // the idle turn is not the reader's camera
    follow();
  });
  for (const ev of ["pointerdown", "wheel", "keydown"] as const) xp.addEventListener(ev, () => hub.touch(), { passive: true });

  // While nobody touches it, the whole Earth turns slowly (one degree a second, eastward as the planet
  // does). It is the one motion on the page nobody asked for, so it ends for good at the first sign
  // of the reader: a pointer over the map, a key, a tap anywhere in the panel, any change of view. Not
  // on a phone (battery), not with reduced motion, not when the link named a camera or a case.
  let spinning = false;
  let spinUntil = 0;
  function spinStep(): void {
    if (!spinning) return;
    if (performance.now() > spinUntil || document.hidden) return stopSpin();
    const c = map.getCenter();
    map.easeTo({ center: [c.lng + 30, c.lat], duration: 30_000, easing: (t) => t });
  }
  function stopSpin(): void {
    if (!spinning) return;
    spinning = false;
    map.stop();
  }
  function startSpin(): void {
    const v = hub.get();
    if (spinning || spinDone || reducedMotion() || decodedCamera() || v.open || v.sel || !matchMedia("(min-width: 900px) and (hover: hover)").matches) return;
    spinning = true;
    spinUntil = performance.now() + 120_000;
    spinStep();
  }
  let spinDone = false;
  const endSpin = () => {
    spinDone = true;
    stopSpin();
  };
  for (const ev of ["pointermove", "pointerdown", "wheel", "keydown", "touchstart"] as const) xp.addEventListener(ev, endSpin, { passive: true });
  document.getElementById("panel")?.addEventListener("pointerdown", endSpin, { passive: true });
  document.addEventListener("visibilitychange", () => document.hidden && stopSpin());

  /**
   * What the chrome covers (search on top, the time bar or the phone's sheet below), as the map's own
   * padding, so the globe sits in the part you can see and every fly-to lands there. Measured from the
   * box the still globe sits in (landing.css, .stage), so the two globes are in the same place.
   */
  const stage = figure.querySelector<HTMLElement>(".stage");
  function insets(): { top: number; left: number; right: number; bottom: number } {
    if (!stage) return { top: 0, left: 0, right: 0, bottom: 0 };
    const [a, b] = [xp.getBoundingClientRect(), stage.getBoundingClientRect()];
    const top = Math.max(0, b.top - a.top);
    // A phone sheet pulled all the way up leaves no stage at all: keep a strip to aim the camera at, or MapLibre cannot fit anything.
    return { top, left: Math.max(0, b.left - a.left), right: Math.max(0, a.right - b.right), bottom: Math.max(0, Math.min(a.bottom - b.bottom, a.height - top - 160)) };
  }
  /**
   * Whole-Earth zoom for the visible area: the globe 90 % of it across, exactly the still globe's size
   * (landing.css, .globe), so the hand-over is a cross-fade and not a change of size. MapLibre looks at
   * the globe from 1.5 screen heights away: a sphere of radius R then shows an edge of radius
   * r = f·R / √(f² + 2fR) on screen. Solved for R here, then turned into a zoom (R = 512·2^z / 2π / cos lat).
   */
  function worldZoom(): number {
    const p = insets();
    const r = 0.45 * Math.max(133, Math.min(xp.clientWidth - p.left - p.right, xp.clientHeight - p.top - p.bottom));
    const f = 1.5 * xp.clientHeight;
    const sphere = (r * r + r * Math.hypot(r, f)) / f;
    return Math.max(0.3, Math.min(3, Math.log2((2 * Math.PI * sphere * Math.cos((WORLD[1] * Math.PI) / 180)) / 512)));
  }
  const world = () => ({ center: WORLD, zoom: worldZoom(), pitch: 0, bearing: 0 });
  type Flight = { bbox?: [number, number, number, number]; maxZoom?: number; center?: [number, number]; zoom?: number; pitch?: number; bearing?: number };
  type Pad = { top: number; left: number; right: number; bottom: number };
  let flight: Flight | null = null; // where the camera is flying to, while it is on its way there
  let aim: Pad | null = null; // and the padding it will arrive with
  const same = (a: Partial<Pad>, b: Pad): boolean => a.top === b.top && a.bottom === b.bottom && a.left === b.left && a.right === b.right;
  function syncInsets(animate: boolean): void {
    const pad = insets();
    const under = flight && aim && map.isMoving() ? flight : null;
    if (same(under ? aim! : map.getPadding(), pad)) return;
    // The sheet or the panel moved while the camera is on its way somewhere (closing a case lowers the
    // sheet in the same moment). Easing the padding would end the flight where it happens to be, so the
    // flight goes on instead, to the same place in the new visible area.
    if (under) return fly(under);
    camera(() => (animate && !reducedMotion() ? map.easeTo({ padding: pad, duration: 300, easing: EASE_IN_OUT }) : map.setPadding(pad)));
  }
  map.on("moveend", () => {
    if (!map.isMoving()) flight = null;
  });
  map.on("movestart", (e) => {
    if ((e as { originalEvent?: Event }).originalEvent) flight = null; // the reader took the map: nothing flies on
  });
  map.setPadding(insets());
  if (!decodedCamera() && !v0.open) map.jumpTo({ zoom: worldZoom() });
  map.on("resize", () => syncInsets(false)); // the window, or the panel folding away
  hub.on("inset", () => syncInsets(true));

  function fly(t: Flight): void {
    endSpin();
    const duration = reducedMotion() ? 0 : 1400; // camera travel, not UI: long enough to keep your bearings
    const pad = insets(); // the visible area as it is now, or as the sheet has just announced it will be
    if (t.bbox) {
      const [w, s, e, n] = t.bbox;
      camera(() => {
        if (!same(map.getPadding(), pad)) map.setPadding(pad); // fitBounds aims at the padding the map has
        map.fitBounds(
          [
            [w, s],
            [e, n],
          ],
          { padding: 32, maxZoom: t.maxZoom ?? 9, duration, easing: EASE_IN_OUT, pitch: map.getPitch(), bearing: map.getBearing() },
        );
      });
    } else {
      // Only the fields we mean to change: an explicit `undefined` pitch breaks the globe transform.
      const o: maplibregl.FlyToOptions = { center: t.center ?? map.getCenter(), duration, easing: EASE_IN_OUT };
      if (t.zoom !== undefined) o.zoom = t.zoom;
      if (t.pitch !== undefined) o.pitch = t.pitch;
      if (t.bearing !== undefined) o.bearing = t.bearing;
      o.padding = pad; // travels with the camera
      camera(() => map.flyTo(o));
    }
    flight = map.isMoving() ? t : null;
    aim = flight && pad;
  }
  const flyToCase = (c: MapCase) => (isGlobal(c) ? fly(world()) : fly({ bbox: c.bbox, maxZoom: MAX_ZOOM[c.kind] }));
  hub.on("fit", ({ bbox, maxZoom }) => fly({ bbox, maxZoom }));
  hub.on("look", ({ center, zoom }) => fly({ center, zoom: Math.max(zoom, worldZoom()), pitch: 0, bearing: 0 }));

  // ---- toolbar: search · whole Earth · copy link ------------------------------------------------------------
  const searchBox = el("div", "xp-search");
  const input = el("input", "xp-input");
  input.type = "search";
  input.placeholder = matchMedia("(max-width: 899px)").matches ? "Search a place" : "Search a place, or lat, lon";
  input.setAttribute("aria-label", "Search watched places, cases, or a latitude and longitude");
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-autocomplete", "list");
  input.autocomplete = "off";
  input.spellcheck = false;
  const results = el("ul", "xp-results");
  results.id = "xp-results";
  results.setAttribute("role", "listbox");
  results.hidden = true;
  input.setAttribute("aria-controls", results.id);
  searchBox.append(input, results);

  let hits: Hit[] = [];
  let active = -1;
  function renderHits(): void {
    results.replaceChildren();
    hits.forEach((h, i) => {
      const li = el("li", `xp-hit${i === active ? " is-active" : ""}`);
      li.setAttribute("role", "option");
      li.id = `${results.id}-${i}`;
      li.setAttribute("aria-selected", String(i === active));
      li.append(el("span", "xp-hit-l", h.label), el("span", "xp-hit-s", h.sub));
      li.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        go(h);
      });
      results.appendChild(li);
    });
    if (input.value.trim().length >= 2 && !hits.length) results.appendChild(el("li", "xp-hit xp-hit--none", "No watched place or case by that name"));
    results.hidden = input.value.trim().length < 2;
    input.setAttribute("aria-expanded", String(!results.hidden));
    if (active >= 0) input.setAttribute("aria-activedescendant", `${results.id}-${active}`);
    else input.removeAttribute("aria-activedescendant");
  }
  function go(h: Hit): void {
    hub.touch();
    input.value = h.label;
    results.hidden = true;
    input.setAttribute("aria-expanded", "false");
    if (h.kind === "case" && h.id) return open(h.id);
    if (h.bbox) fly({ bbox: h.bbox, maxZoom: 9 });
    else fly({ center: [h.lon, h.lat], zoom: 8 });
    announce(`Moved to ${h.label}`);
  }
  input.addEventListener("input", () => {
    hits = search(input.value, data.places, cases);
    active = hits.length ? 0 : -1;
    renderHits();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!hits.length) return;
      active = (active + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
      renderHits();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const h = hits[active] ?? hits[0];
      if (h) go(h);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      if (!results.hidden) {
        results.hidden = true;
        input.setAttribute("aria-expanded", "false");
      } else xp.focus();
    }
  });
  input.addEventListener("blur", () => {
    results.hidden = true;
    input.setAttribute("aria-expanded", "false");
  });

  const btn = (cls: string, label: string, title: string) => {
    const b = el("button", `xp-btn ${cls}`, label);
    b.type = "button";
    b.title = title;
    return b;
  };
  const worldBtn = btn("xp-btn--world", "Whole Earth", "Back out to the whole planet");
  const shareBtn = btn("xp-btn--share", "Copy link", "Copy a link to exactly this view");
  const tools = el("div", "xp-tools");
  tools.append(worldBtn, shareBtn);
  top.append(searchBox, tools);
  worldBtn.addEventListener("click", () => {
    hub.touch();
    if (hub.get().open) hub.set({ open: false });
    fly(world());
  });
  let copyTimer = 0;
  shareBtn.addEventListener("click", () => {
    hub.touch();
    const c = map.getCenter();
    hub.set({ center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() }, { origin: "camera" });
    window.setTimeout(() => {
      void navigator.clipboard?.writeText(location.href).then(
        () => {
          shareBtn.textContent = "Copied";
          clearTimeout(copyTimer);
          copyTimer = window.setTimeout(() => (shareBtn.textContent = "Copy link"), 1400);
        },
        () => (shareBtn.textContent = "Copy failed"),
      );
    }, 300); // after the hub has written the URL
  });

  // ---- time: scrubber + replay (the window itself is a menu in the panel) ------------------------------
  const span = Math.max(1, Math.round((Date.parse(latestDay) - Date.parse(startDay)) / DAY_MS));
  const range = el("input", "xp-range");
  range.type = "range";
  range.min = "0";
  range.max = String(span);
  range.step = "1";
  range.setAttribute("aria-label", "Show cases seen up to this day");
  const dayAt = (i: number) => shift(startDay, i);
  range.addEventListener("input", () => {
    hub.touch();
    stopReplay();
    const i = Number(range.value);
    hub.set({ end: i >= span ? null : dayAt(i) });
  });
  const replayBtn = btn("xp-btn--replay", "Replay", "Play the cases in the order they were seen");
  const timeLabel = el("span", "xp-time-l");
  bar.append(replayBtn, range, timeLabel);
  function syncTime(v: View): void {
    const i = v.end ? Math.round((Date.parse(v.end) - Date.parse(startDay)) / DAY_MS) : span;
    range.value = String(Math.max(0, Math.min(span, i)));
    range.setAttribute("aria-valuetext", fmtDay(v.end ?? latestDay));
  }
  let replay = 0;
  function stopReplay(): void {
    if (!replay) return;
    cancelAnimationFrame(replay);
    replay = 0;
    replayBtn.textContent = "Replay";
  }
  replayBtn.addEventListener("click", () => {
    hub.touch();
    if (replay) return stopReplay();
    // Linear on purpose: it is time passing, not an object moving. ~6 s whatever the span.
    const win = hub.get().win;
    const from = win ? Math.min(span, Math.round(win / 2)) : 0;
    const t0 = performance.now();
    const dur = 6000;
    replayBtn.textContent = "Pause";
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      const i = Math.round(from + (span - from) * k);
      hub.set({ end: i >= span ? null : dayAt(i) });
      if (k < 1) replay = requestAnimationFrame(step);
      else stopReplay();
    };
    replay = requestAnimationFrame(step);
  });

  // ---- the selected case: outline + evidence overlays --------------------------------------------------------
  function announce(t: string): void {
    live.textContent = t;
  }
  /** HLS days: the "after" stack ends on the observation day, the "before" stack a month before first evidence. */
  function imageryDays(c: MapCase): [string[], string[]] {
    const obs = c.observedAt.slice(0, 10);
    const first = c.firstSeen.slice(0, 10);
    const stack = (end: string) => [0, 2, 4, 6, 8, 10].map((d) => shift(end, -d));
    return [stack(shift(first < obs ? first : obs, -30)), stack(obs)];
  }
  let afterOpacity = 1;
  let hlsAfterIds: string[] = [];
  const ovLayers: string[] = [];
  hub.on("fade", ({ value }) => {
    afterOpacity = value;
    for (const id of hlsAfterIds) if (map.getLayer(id)) map.setPaintProperty(id, "raster-opacity", afterOpacity);
  });
  let left = false; // the reader has just closed this case: its overlays stay off until it is chosen again
  let caseDrawn: string[] = []; // what the open case has laid over the base picture, in words with source and dates
  function clearOverlays(): void {
    for (const id of ovLayers.splice(0)) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
    hlsAfterIds = [];
    caseDrawn = [];
  }
  const below = () => (map.getLayer("cl") ? "cl" : map.getLayer(BASEMAP_LABELS_BELOW) ? BASEMAP_LABELS_BELOW : undefined);
  function addRaster(id: string, tiles: string, bounds: [number, number, number, number], maxzoom: number, opacity: number, attribution: string): void {
    map.addSource(id, { type: "raster", tiles: [tiles], tileSize: 256, minzoom: 5, maxzoom, bounds, attribution });
    map.addLayer({ id, type: "raster", source: id, minzoom: 5, paint: { "raster-opacity": opacity, "raster-fade-duration": 200 } }, map.getLayer(BASEMAP_LABELS_BELOW) ? BASEMAP_LABELS_BELOW : undefined);
    ovLayers.push(id);
  }
  let caseWeather = false; // the rain layer was switched on by a weather case, not by the reader
  let mapLoaded = false;
  let overlaysDue = false;
  function drawOverlays(): void {
    // Off at once, also while tiles are still arriving (isStyleLoaded is false all through a flight):
    // what belonged to the last selection must not ride along. Only adding waits, for the camera to land.
    clearOverlays();
    syncDrawn();
    if (!mapLoaded) return; // the load handler draws them
    const v = hub.get();
    const c = v.sel ? byId.get(v.sel) : undefined;
    if (map.getLayer("pt-sel")) map.setFilter("pt-sel", ["==", ["get", "id"], v.sel ?? ""]);
    const wantRain = !!c && v.overlays.includes("weather") && topicOfCase(c) === "weather";
    if (wantRain && !liveState.get(WEATHER_LAYERS.precip.id)) {
      caseWeather = true;
      void setLive(WEATHER_LAYERS.precip.id, true, true);
    } else if (!wantRain && caseWeather) {
      caseWeather = false;
      void setLive(WEATHER_LAYERS.precip.id, false, true);
    }
    // On the way somewhere: the outline and pictures are for where the camera lands, and are asked for
    // once, there (not for every zoom level it passes, and not only when the last base tile is in).
    if (map.isMoving()) {
      if (!overlaysDue) {
        overlaysDue = true;
        map.once("moveend", () => {
          overlaysDue = false;
          drawOverlays();
        });
      }
      return;
    }
    if (!c || isGlobal(c) || left) return;
    const [w, s, e, n] = c.bbox;
    const pad = Math.max(0.05, (e - w) * 1.5, (n - s) * 1.5);
    const bounds: [number, number, number, number] = [Math.max(-180, w - pad), Math.max(-85, s - pad), Math.min(180, e + pad), Math.min(85, n + pad)];
    try {
      if (v.overlays.includes("imagery") && c.kind !== "fire" && c.kind !== "methane") {
        const [before, after] = imageryDays(c);
        // Oldest first so the newest day paints on top; empty days are transparent.
        [...before].reverse().forEach((d, i) => addRaster(`hls-b-${i}`, HLS(d), bounds, 12, 1, "NASA HLS (Sentinel-2 / Landsat) via GIBS"));
        [...after].reverse().forEach((d, i) => {
          addRaster(`hls-a-${i}`, HLS(d), bounds, 12, afterOpacity, "NASA HLS (Sentinel-2 / Landsat) via GIBS");
          hlsAfterIds.push(`hls-a-${i}`);
        });
        // The caption under it names the base picture; this names what lies over it, and from which days.
        caseDrawn.push(`Satellite pictures of ${fmtDay(after.at(-1)!)} to ${fmtDay(after[0]!)}, before: ${fmtDay(before.at(-1)!)} to ${fmtDay(before[0]!)} (NASA HLS)`);
      }
      if (v.overlays.includes("alerts") && c.kind === "forest") {
        const from = shift(c.firstSeen.slice(0, 10), -90);
        addRaster("gfw", GFW(from, latestDay), bounds, 12, 0.9, "Global Forest Watch integrated alerts (CC BY 4.0)");
        caseDrawn.push(`Forest alerts, ${fmtDay(from)} to ${fmtDay(latestDay)} (Global Forest Watch)`);
      }
      // The case's own outline (and public registry points), always on for the selection.
      const feats: GeoJSON.Feature[] = [{ type: "Feature", geometry: c.geometry as GeoJSON.Geometry, properties: {} }];
      for (const p of c.points ?? []) feats.push({ type: "Feature", geometry: { type: "Point", coordinates: p }, properties: { site: 1 } });
      map.addSource("sel", { type: "geojson", data: { type: "FeatureCollection", features: feats } });
      const tone = c.group === "published" ? ST.published : c.group === "withdrawn" ? ST.withdrawn : ST.other;
      const poly = ["any", ["==", ["geometry-type"], "Polygon"], ["==", ["geometry-type"], "MultiPolygon"]] as unknown as maplibregl.FilterSpecification;
      map.addLayer({ id: "sel-fill", type: "fill", source: "sel", filter: poly, paint: { "fill-color": tone, "fill-opacity": 0.1 } }, below());
      map.addLayer({ id: "sel-line", type: "line", source: "sel", filter: poly, paint: { "line-color": tone, "line-width": 2 } }, below());
      map.addLayer({ id: "sel-pts", type: "circle", source: "sel", filter: ["==", ["get", "site"], 1], paint: { "circle-radius": 4, "circle-color": "#4ade9b", "circle-stroke-color": INK, "circle-stroke-width": 1 } }, below());
      ovLayers.push("sel-fill", "sel-line", "sel-pts", "sel");
    } catch {
      /* an overlay that can't be added is an overlay not shown */
    }
    syncDrawn();
  }

  // ---- live layers: every registered group, as toggles in the Live panel ----------------------------------------
  const storms = stormsLayer(async () => {
    const r = await fetch(`${root}${STORMS_FILE}`);
    if (!r.ok) throw new Error("no cyclone snapshot in this export");
    const j = (await r.json()) as GeoJSON.FeatureCollection;
    if (!Array.isArray(j.features)) throw new Error("bad cyclone snapshot");
    return { type: "FeatureCollection", features: j.features };
  });
  // Today's real picture: the day's satellite passes over the cloud-free base (clouds, smoke, snow as
  // they are). Where the browser cannot cut out the no-data black, the last complete day alone.
  const todayFromOrbit: RegisteredLayer = liveSat
    ? ({
        kind: "custom",
        id: WEATHER_LAYERS.clouds.id,
        title: "Today from orbit",
        note: `The real picture, ${liveSpan()} (NASA VIIRS): clouds, smoke and snow as the satellite saw them. One pass per place per day; where it has not passed yet, the cloud-free picture shows through.`,
        attribution: "NASA EOSDIS GIBS · VIIRS",
        publicSafe: true,
        async add(m, opts) {
          const days = todayOverlays();
          const before = m.getLayer("bm-eox") ? "bm-eox" : opts?.beforeId; // under the sharp mosaic, which takes over as you zoom in
          for (const d of days) {
            if (!m.getSource(d.id)) m.addSource(d.id, { type: "raster", tiles: d.tiles, tileSize: 256, maxzoom: d.maxzoom, attribution: "NASA EOSDIS GIBS · VIIRS" });
            if (!m.getLayer(d.id)) m.addLayer({ id: d.id, type: "raster", source: d.id, maxzoom: 9, paint: { "raster-opacity": 0, "raster-fade-duration": 200 } }, before);
          }
          const h = handleFor(m, WEATHER_LAYERS.clouds.id, days.map((d) => d.id), () => days.forEach((d) => m.getSource(d.id) && m.getLayer(d.id) === undefined && m.removeSource(d.id)), 1);
          h.setVisible(true);
          return h;
        },
      } satisfies CustomLayer)
    : { ...WEATHER_LAYERS.clouds, title: "Today from orbit" };
  /** Earthquakes of magnitude 4.5 and up in the last 7 days, straight from the USGS feed when switched on. */
  const quakesLayer: CustomLayer = {
    kind: "custom",
    id: "eq-week",
    title: "Earthquakes, last 7 days",
    note: "Magnitude 4.5 and up, from the USGS feed at the moment you switch it on. A bigger circle is a stronger quake. Recent ones may still be revised.",
    attribution: "USGS Earthquake Hazards Program",
    publicSafe: true,
    async add(m, opts) {
      const r = await fetch(USGS_WEEK);
      if (!r.ok) throw new Error(`USGS feed ${r.status}`);
      const j = (await r.json()) as GeoJSON.FeatureCollection;
      if (!Array.isArray(j.features)) throw new Error("bad USGS feed");
      m.addSource("eq-week", { type: "geojson", data: j, attribution: "USGS" });
      m.addLayer(
        {
          id: "eq-week",
          type: "circle",
          source: "eq-week",
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "mag"], 4.5], 4.5, 3.5, 6, 8, 7, 14, 8, 22],
            "circle-color": "rgba(255, 224, 130, 0.22)",
            "circle-stroke-color": "#ffe082",
            "circle-stroke-width": 1.5,
          },
        },
        opts?.beforeId,
      );
      return handleFor(m, "eq-week", ["eq-week"]);
    },
  };
  registerLayerGroup({
    id: "weather",
    label: "Sky and weather",
    order: 10,
    layers: [
      todayFromOrbit,
      WEATHER_LAYERS.precip,
      WEATHER_LAYERS.wind,
      { ...storms, file: STORMS_FILE },
    ],
  });
  registerLayerGroup({ id: "climate", label: "Planet now", order: 5, layers: [FIRES, quakesLayer, SEA_ICE, SST_ANOMALY] });
  const handles = new Map<string, LayerHandle>();
  const liveState = new Map<string, boolean>();
  const specs = new Map<string, RegisteredLayer>();
  const rows = new Map<string, { cb: HTMLInputElement; row: HTMLElement }>();
  /** Under the map's corner: which layers are on, the colour scale of the topmost one that has a scale, and the base muted while a colour-coded layer is read against it. */
  function syncDrawn(): void {
    const on = [...liveState].filter(([, v]) => v).flatMap(([id]) => specs.get(id) ?? []);
    const lg = on.filter((x) => x.legend).at(-1);
    drawn.textContent = [...caseDrawn, ...on.filter((x) => x !== lg).map((x) => x.title)].join("; "); // the scale's own title names its layer
    legendBox.hidden = !lg;
    if (lg?.legend && legendBox.dataset.id !== lg.id) {
      legendBox.dataset.id = lg.id;
      legendBox.replaceChildren(...legendParts(lg.legend));
    }
    const dim = on.some((x) => x.dimBase);
    for (const id of ["bm-gibs", "bm-eox"]) {
      if (!map.getLayer(id)) continue;
      map.setPaintProperty(id, "raster-saturation", dim ? -0.8 : 0);
      map.setPaintProperty(id, "raster-brightness-max", dim ? 0.5 : 1);
    }
  }
  function legendParts(l: Legend): HTMLElement[] {
    const [lo, hi] = [l.stops[0]![0], l.stops.at(-1)![0]];
    const pos = (v: number) => ((v - lo) / (hi - lo)) * 100;
    const barEl = el("div", "xp-legend-bar");
    barEl.style.background = `linear-gradient(90deg, ${l.stops.map(([v, c]) => `${c} ${pos(v).toFixed(1)}%`).join(", ")})`;
    const ticks = el("div", "xp-legend-ticks");
    for (const t of l.ticks) {
      const x = el("span", "", `${t > 0 && lo < 0 ? "+" : ""}${String(t).replace("-", "−")}`);
      x.style.left = `${pos(t)}%`;
      ticks.appendChild(x);
    }
    return [el("p", "xp-legend-t", `${l.title} (${l.unit})`), barEl, ticks];
  }
  /** Show or hide one live layer, adding it on first use. `quiet` = not the reader's choice (no URL). */
  async function setLive(id: string, on: boolean, quiet = false): Promise<void> {
    liveState.set(id, on);
    syncDrawn();
    const r = rows.get(id);
    if (r) r.cb.checked = on;
    if (!quiet) {
      hub.touch();
      const l = hub.get().layers.filter((x) => x !== id);
      hub.set({ layers: on ? [...l, id] : l });
    }
    const spec = specs.get(id);
    if (!spec) return;
    const h = handles.get(id);
    if (h) return h.setVisible(on);
    if (!on) return;
    r?.row.classList.add("is-loading");
    try {
      if (!map.isStyleLoaded()) await new Promise((res) => map.once("idle", res));
      // Pictures go under the place names; marks (arrows, cones, quakes) over them, under the cases.
      const under = map.getLayer(BASEMAP_LABELS_BELOW) ? BASEMAP_LABELS_BELOW : undefined;
      const beforeId = map.getLayer("cl") ? "cl" : undefined;
      handles.set(id, spec.kind === "custom" ? await spec.add(map, { beforeId }) : await addLayer(map, spec, { beforeId: spec.kind === "raster" ? (under ?? beforeId) : beforeId }));
      if (!liveState.get(id)) handles.get(id)?.setVisible(false);
    } catch (err) {
      console.warn(`${spec.title} unavailable:`, err);
      liveState.set(id, false);
      syncDrawn();
      if (r) {
        r.cb.checked = false;
        r.row.classList.add("is-error");
        r.row.querySelector(".lg-note")!.textContent = `Not available right now. ${spec.note}`;
      }
    } finally {
      r?.row.classList.remove("is-loading");
    }
  }
  const groupsBox = document.getElementById("layer-groups");
  function renderGroup(g: LayerGroup): void {
    if (!groupsBox) return;
    groupsBox.querySelector(".pane-note")?.remove();
    groupsBox.querySelector(`[data-group="${CSS.escape(g.id)}"]`)?.remove();
    // A layer whose data this edition of the site does not carry is not offered at all.
    const layers = g.layers.filter((s) => s.publicSafe && (!s.file || !data.files || data.files.includes(s.file)));
    if (!layers.length) return;
    const fs = el("fieldset", "lg-group");
    fs.dataset.group = g.id;
    fs.appendChild(el("legend", "pane-sub", g.label));
    for (const spec of layers) {
      specs.set(spec.id, spec);
      const row = el("label", "lg-row");
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = liveState.get(spec.id) ?? false;
      cb.addEventListener("change", () => void setLive(spec.id, cb.checked));
      const txt = el("span", "lg-txt");
      txt.append(el("span", "lg-title", spec.title), el("span", "lg-note", spec.note));
      row.append(cb, txt);
      fs.appendChild(row);
      rows.set(spec.id, { cb, row });
    }
    // Keep the groups in their declared order.
    const order = layerGroups().map((x) => x.id);
    const after = [...groupsBox.querySelectorAll<HTMLElement>("[data-group]")].find((n) => order.indexOf(n.dataset.group!) > order.indexOf(g.id));
    groupsBox.insertBefore(fs, after ?? null);
  }
  for (const g of layerGroups()) renderGroup(g);
  onLayerGroup(renderGroup);

  // A mode is what the panel shows; it never moves the camera or switches a layer on. A reader who has
  // zoomed in stays there, and the map never shows a colour nobody chose (each vital sign has its own
  // "show on the map" button, which also turns the globe to it).

  // ---- react to the shared state ---------------------------------------------------------------------------------------
  let saved: { center: [number, number]; zoom: number; pitch: number; bearing: number } | null = null;
  hub.subscribe((v, prev, origin) => {
    if (origin === "camera") return;
    endSpin();
    if (v.groups !== prev.groups || v.topics !== prev.topics || v.win !== prev.win || v.end !== prev.end || v.sel !== prev.sel) {
      syncTime(v);
      applyFilter();
    }
    if (v.metric !== prev.metric) void resolveMetric(v).then(applyFilter);
    // The panel (a vital sign's "show on the map") and a link both name layers through the view.
    if (v.layers !== prev.layers) for (const id of specs.keys()) if ((liveState.get(id) ?? false) !== v.layers.includes(id)) void setLive(id, v.layers.includes(id), true);
    // Leaving a case takes its outline and pictures off before the flight back: sharp in a view the
    // imagery under it has not caught up with, they stood out as a patch. The pin stays marked.
    const leaving = !v.open && prev.open;
    if (leaving || v.sel !== prev.sel || v.open) left = leaving;
    const redraw = v.open !== prev.open || v.sel !== prev.sel || v.overlays !== prev.overlays;
    // Opening a case: remember where you were, then fly there. Closing: fly back.
    if (v.open && v.sel && (v.sel !== prev.sel || !prev.open)) {
      if (!prev.open) {
        const c = map.getCenter();
        saved = { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
      }
      const c = byId.get(v.sel);
      if (c) {
        flyToCase(c);
        announce(`${c.statusLabel}: ${c.title}`);
      }
    } else if (!v.open && prev.open) {
      // A link followed while a case was open names its own view; otherwise back to where the reader was.
      const linked = origin === "url" && (v.center[0] !== prev.center[0] || v.center[1] !== prev.center[1] || v.zoom !== prev.zoom);
      if (linked) fly({ center: v.center, zoom: v.zoom, pitch: v.pitch, bearing: v.bearing });
      else if (saved) fly(saved);
      saved = null;
      xp.focus({ preventScroll: true });
    } else if (v.sel && v.sel !== prev.sel) {
      const c = byId.get(v.sel);
      if (c) {
        flyToCase(c);
        announce(`${c.statusLabel}: ${c.title}. Press Enter to open the case.`);
      }
    } else if (origin === "url" && !v.open && (v.center[0] !== prev.center[0] || v.zoom !== prev.zoom)) fly({ center: v.center, zoom: v.zoom, pitch: v.pitch, bearing: v.bearing });
    if (redraw) drawOverlays(); // after the camera has been sent on its way, so they wait for it to land
  });
  async function resolveMetric(v: View): Promise<void> {
    if (!v.metric) {
      only = null;
      return;
    }
    const m: Metrics | null = await hub.metrics();
    const hit = m?.stake.find((s) => s.key === v.metric);
    only = hit ? new Set(hit.caseIds) : null;
  }

  // ---- keyboard: arrows cycle cases, Enter opens, Esc closes the innermost thing --------------------------------------------
  xp.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    const v = hub.get();
    if (e.key === "Escape") {
      if (v.open) return; // the panel closes the case (and pops the history entry)
      if (v.sel) {
        hub.set({ sel: null });
        e.preventDefault();
      }
      return;
    }
    if (t !== xp && !t.classList.contains("maplibregl-canvas")) return; // inputs, sliders and buttons keep their keys
    if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      hub.touch();
      const vis = visible();
      if (!vis.length) return announce("No cases in this view. Widen the time window or change a filter.");
      const i = vis.findIndex((c) => c.id === v.sel);
      const fwd = e.key === "ArrowRight" || e.key === "ArrowDown";
      const next = vis[i < 0 ? (fwd ? 0 : vis.length - 1) : (i + (fwd ? 1 : vis.length - 1)) % vis.length]!;
      if (v.open) open(next.id);
      else hub.set({ sel: next.id });
    } else if (e.key === "Enter" && v.sel && !v.open) {
      e.preventDefault();
      open(v.sel);
    }
  });

  // ---- go --------------------------------------------------------------------------------------------------
  map.on("load", () => {
    addCaseLayers();
    applyFilter();
    mapLoaded = true;
    drawOverlays();
    const v = hub.get();
    for (const id of v.layers) void setLive(id, true, true);
    if (v.sel) {
      const c = byId.get(v.sel);
      if (c) {
        if (v.open && !v.overlays.length) hub.set({ overlays: defaultOverlays(c) }, { origin: "init" });
        if (v.open) saved = world();
        if (!decodedCamera()) flyToCase(c);
      }
    }
    map.once("idle", () => window.setTimeout(startSpin, 1200));
  });
  syncTime(hub.get());
  void resolveMetric(hub.get()).then(() => map.getSource("cases") && applyFilter());
}
