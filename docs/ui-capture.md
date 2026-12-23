# UI capture

`scripts/ui-capture.mjs` takes the same tour of the public site every time, at desktop and phone size, and
writes videos, pictures and numbers. Run it before and after a UI change and compare.

```bash
# a static export, served by the script itself
node scripts/ui-capture.mjs --dir <exported site> --out /tmp/ui/before --schemes dark,light
# a live site
node scripts/ui-capture.mjs --url https://vitalearth.io --out /tmp/ui/live
```

| Option | Meaning |
| --- | --- |
| `--tours desktop,phone` | which tours (default: all in the tour file) |
| `--schemes dark,light` | colour schemes (default: the tour file's, `dark`) |
| `--tour <file>` | another tour file |
| `--headed` | a real window instead of headless |
| `--no-video` | no video, so no strips: use it to check that recording does not cost frames |
| `--ffmpeg <path>` | default `/opt/homebrew/bin/ffmpeg` |

With `ARCGIS_API_KEY=<key>` in the environment the tour runs the site as it is with a key for the deep-zoom
background (Esri World Imagery; [runbook](runbook.md#deep-zoom-imagery-esri-world-imagery)), whatever the export
holds: `wheel-to-limit` and `ocean-to-limit` then go on to where Esri's pictures end at that place (map zoom 18.5 at
most), and each tour's `deepImagery` in `metrics.json` is `true`. That uses a few hundred of the key's free tiles a
run, and the key must allow the tour's address as referrer. Compare a keyed run only with a keyed run.

It needs the network (map tiles) and the repo's Playwright browser. Both tours in both schemes take about 6 minutes.

## The tour is data

`scripts/ui-capture.tour.mjs` holds viewports, schemes and steps and imports nothing; the script only
interprets it. A step is `{ name, action, args, measure }`, plus optional `before`, `after`, `until`, `tailMs`,
`read` and `expect` (explained at the top of that file). Actions: `load`, `wait`, `settle`, `camera`, `hash`,
`key`, `focus`, `tap`, `drag`, `wheelOver`, `wheelMap`. A step that fails is recorded (`ok: false`, `error`)
and the tour goes on; a missing element makes it `skipped`. The site must keep `.xp` with its `xpMap` property.

## What it writes

- `<tour>.webm`, for example `desktop-dark.webm`. It opens with a short magenta blink: that ties the video's
  clock to the script's.
- `<tour>-<nn>-<step>.png`: the page after each step, one pixel per CSS pixel. The `load-0300ms` … pictures are
  cut from the video, because a screenshot asked for during the load can block and slow the page. Without the
  video or ffmpeg they are such screenshots (`takenAtMs`: asked, answered): do not compare those load times.
- `strips/<tour>-<step>.png`: the measured stretch as a contact sheet, 8 frames per row, read left to right.
  Frame `i` shows `video.startS + i / strip.fps`. Up to 25 frames a second (the video's rate); a long step gets
  fewer, 96 at most. Without ffmpeg you get a burst of numbered screenshots taken *during* the step instead
  (times in `strip.atMs`); these slow the page, so do not compare frame numbers from such a run.
- `metrics.json`: everything below, plus `definitions`, console errors and failed requests per tour.

## What the numbers mean

- **Load**, in ms from the start of the navigation: `firstGlobeFrameMs` (the map's first draw, possibly still
  without imagery), `globeShownMs` (the live globe replaces the still picture), `imagerySettledMs` (first idle
  with all tiles in view). The site starts the map when the page has gone quiet, on a phone as on a desktop
  (until 2026-12-23 a phone waited 8 s or for a touch, which is what a "before" run from that time shows).
- **Frames**: gaps between `requestAnimationFrame` calls while the step runs: median, 95th percentile, maximum.
  **Dropped** = gaps over 1.5 × `refreshMs`, the median gap on an empty page. This sees a busy main thread, and
  the GPU only once it holds the page up. `mapRenders` counts what the map drew; at idle it should be 0.
- **CLS**: layout shift not caused by input. **Long tasks**: main-thread work over 50 ms.
- **Bytes**: response bodies as sent, split into the site's own host and all others. `--dir` serves files
  uncompressed, so own-host bytes are larger than on the live site.
- **Map check** after each move, on the part of the map no other element covers:
  - `blankRatio`: share of pixels within ±6 of the most common colour; `blank` when over 0.97.
  - `backdropRatio`: share in the colour behind the map, so nothing was drawn there; `holes` when over 0.1. Only
    judged from zoom 5 up: further out the globe does not fill the map and the rest is space.
  - `tilesLoaded: true` does not mean there is a picture: a provider can answer with an empty tile.
  - Open sea is one colour by nature. Look at the picture before calling `blank` a fault.

## The GPU

Frame numbers from software drawing are worthless. The script starts the new headless Chromium on Metal, reads
the WebGL renderer, and falls back to a window if it finds a software one. Check `gpu.backed: true` in
`metrics.json`; a run without it prints a loud warning. A Mac that is busy with other work also distorts the
load times and the maximum gaps: compare `loadAverage` between runs, and repeat a run before trusting one number.

## Before and after

1. Same machine, same options, same export data, one run right after the other, into two folders.
2. Compare `load`, `total` and each step's `frames` and `map` by step name. `refreshMs` and `gpu` must match.
3. Put the strips of the same step side by side to judge motion, then the screenshots.

The two cases it visits are the first published one in `api/map.json` and the one farthest from it, so other
data means other places.

## The budgets that must hold

The numbers that are stable enough to fail a build are tests, in `test/e2e/site-budgets.e2e.mjs`
(`E2E_BASE=<served export> pnpm test:e2e`; the deep-zoom background has its own file, `deep-zoom.e2e.mjs`, which
answers for Esri itself and needs no key): no blank picture at the zoom limit on land or at sea, layout shift
at load at most 0.02 on desktop and phone, the live globe the same size as the still one it replaces, a mode
switch done in 300 ms and leaving the map where it was, the flight to a case in 2.5 s, a case's outline on
the map when the camera lands, a closed case's outline and pictures off the map at once, the phone sheet in
0.7 s, the phone map back where the reader was after a case is closed. The browser tests draw in software,
so they run one file at a time and measure no frames; on a busy machine the flight can run a little over.
