# Contributing to TerraKeep

Bug reports, new documented events for the backtest, new rules and new open data sources are welcome. A miss or a false
alarm you can document is as useful as code.

## Set up

You need Node 20 or newer (CI runs 22) and pnpm at the version in `package.json` (`corepack enable` picks it up).

```bash
git clone https://github.com/marcoloco23/terrakeep.git && cd terrakeep
pnpm install                                  # also builds
pnpm typecheck && pnpm typecheck:test
pnpm test                                     # offline: every HTTP call is mocked, no keys needed
pnpm build
```

To try a change by hand: `pnpm dev` (MCP server), `pnpm dev:dashboard`, `pnpm dev:web`. Keys go into `.env`
(copy `.env.example`); it is git-ignored.

The browser test is separate because it needs a served export and a browser. The commands are at the top of
`test/e2e/marker-click.e2e.mjs`; then run `pnpm test:e2e`.

## Ground rules

- **Open data only.** Free, documented, public sources. No paid services, no satellite tasking, no scraping against a
  provider's terms. Name the licence. There is exactly one exception, and it is not a data source: zoomed in close, the
  public map's background picture can be Esri World Imagery, a commercial product on its free tier
  ([docs/runbook.md](docs/runbook.md#deep-zoom-imagery-esri-world-imagery)). No rule, case, number or evidence image may
  use it.
- **Never let a gap look like good news.** A source that fails is an error or a recorded gap, never "nothing found".
- **No people.** Cases are about places, assets and institutions.
- **No language model decides** whether a case opens or is confirmed.
- **The signed ledger is append-only.** Never change the meaning of an old entry, a schema id or a policy version. New
  fields are optional.
- Dependencies are pinned exactly (no `^` or `~`) and rare. Tests never touch the network.
- Plain words in everything a reader sees: short sentences, units, dates, no jargon.

## Add or change a rule

Rules live in `src/watch/rules/`, one file each. Read [docs/rules.md](docs/rules.md) and a small existing rule first
(`methaneAnomaly.ts`). A rule needs all of this:

1. **`defineRule({ … })`**, registered in `src/watch/rules/index.ts`, with
   - `name` and `version` (`MAJOR.MINOR`). Any change to what opens or confirms a case is a new version;
   - `supersedes`: the older versions whose unpublished cases the new one replaces, when their checks no longer count.
     Published cases are never touched by this; they are corrected in the open ([TRUST.md](TRUST.md));
   - `blindSpots`: what it cannot see. An empty list is refused, and the list is written into every case;
   - `requires`: the keys it needs. Without them the rule is skipped, not failed;
   - `tier`: 0 for natural hazards, 2 or higher where a party could be named.
2. **A comparison with the place itself.** "Unusual here, at this time of year" beats a fixed line. Both fire and forest rules
   had to be rewritten because they opened cases on ordinary seasons.
3. **A real second signal** in `confirm`: another sensor, another provider or a later pass, and say which. The same data read
   again is not a second signal.
4. **Evidence a stranger can fetch again.** Each piece carries `query`, `asOf`, and `records` or `valuePaths`
   ([schema/README.md](schema/README.md)). Check it with `terrakeep reproduce <case.json>`. Never store a key: write `{KEY}`.
5. **A plain-language template** in `src/analyst/template.ts`: what was seen and by which sensor, what the second signal was,
   what the case does not prove. Every number must come from the evidence. A rule without a template cannot be published,
   and a test fails. New wording for an existing rule means a new template version.
6. **A backtest event and a control** in `backtest/events/`: at least one documented past event it should catch, and at least one
   quiet place or look-alike where it must stay silent. Every date needs a cited source. Do not tune thresholds to the
   event. Format: [backtest/README.md](backtest/README.md). A new source needs an entry in `src/backtest/sources.ts`, so that a replay
   cannot read the future. If a rule cannot be replayed, say so and why.
7. **Offline tests** for opening, not opening, confirming, not confirming, and a failing source.
8. **A section in [docs/rules.md](docs/rules.md)** with each threshold and the measurement behind it. Write `UNCONFIRMED` where there is
   none. Update the version there and in the README table; a test compares both with the code.

```bash
pnpm build
node --env-file=.env dist/cli.js watch --once --dry-run --rules my_rule      # writes nothing
node --env-file=.env dist/cli.js backtest --event my-event.json
```

A miss is a result. Commit it with the reason instead of loosening the rule until it passes.

## Add an MCP tool

Register it in `src/tools/` with `server.registerTool`, a zod input schema and the shared `safe()` wrapper. Return numbers
and their source, not only a picture. The dashboard push is best effort and must never fail or slow a tool. Add a test with a
mocked answer, and the tool to the README table and its count.

## Pull request checklist

- [ ] `pnpm typecheck`, `pnpm typecheck:test`, `pnpm test` and `pnpm build` pass
- [ ] New behaviour has an offline test
- [ ] For a rule: version, `supersedes`, blind spots, template, backtest event and control, `docs/rules.md`
- [ ] Evidence can be fetched again, and no key or personal data is in code, fixtures or cases
- [ ] `terrakeep ledger verify --remote https://vitalearth.io` still passes if you touched `src/ledger/`
- [ ] New sources are credited in the README with their licence
- [ ] The description says what you measured, and what you could not

Some identifiers still say `earthdeck` on purpose; see "The old name" in the [README](README.md#the-old-name) before renaming anything.

By contributing you agree that your work is released under the [MIT licence](LICENSE).
