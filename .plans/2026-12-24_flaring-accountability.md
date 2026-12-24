# Plan: Flaring accountability — who operates a lit flare site, what they pledged, what happened next

**Date**: 2026-12-24
**Status**: DONE (behind a switch, off)
**Phase**: Phase 2 (attribution on cases) — owner's direction of 24 Dec 2026

## Goal

For every published gas-flaring case: the operator a public record names, that operator's public pledge on
flaring, and a signed public record of whether it was told and what it answered. A scoreboard page and a JSON
file, behind a switch that is off.

## Background

The watch sees and verifies but tells nobody: `notified`, `replied`, `no_response` are at 0 in production. The
owner wants accountability ("keep our planet in check … a scoreboard"). Gas flaring is the first domain: fixed
sites, measurable night by night, operators on public record, public pledges (Zero Routine Flaring by 2030).
Research: [docs/research/2026-12-24_flaring-accountability.md](../docs/research/2026-12-24_flaring-accountability.md).

Constraints that shape the design:

- TRUST.md already promises: a party is named only from a cited public registry, on a tier ≥ 2 finding, with two
  reviewers, and after it "was told privately at least 72 hours before publication". The ledger is public
  (`ledger/entries.jsonl`), so anything appended is published.
- The signed texts of published cases are not rewritten.
- Open data only; the site is anonymous; nothing is sent to anyone by this code.

## Approach

Option A: name operators on the scoreboard as soon as a record names them, with the status "not yet told".
Breaks TRUST.md as published ("If you are named, you are told privately first").
Option B: compute attributions privately; append them to the ledger, and name on the site, only for cases whose
operator was told at least 72 hours earlier (or could not be reached, as a record of attempts).
**Decision**: B. The switch turns the page on; the told-first rule decides which rows carry a name. An owner
preview (a CLI flag, never the stack switch) shows every row with its name, marked as not published.
Changing the rule is a TRUST.md policy change and the owner's call.

## Implementation steps

- [x] `src/accountability/site.ts` — nights lit, strongest reading, survey volume from a case's signed evidence
- [x] `src/accountability/commitments.ts` — ZRF endorsers, name for name, with narrow matching
- [x] `src/accountability/operators.ts` + `attribute.ts` — pinned operator records (OGIM v3.1 + World Bank cross-check), `attribute(site)`
- [x] `src/accountability/record.ts` — attribution and commitments as `evidence_added` + `attributed`, the notice flow
- [x] `src/accountability/scoreboard.ts` + `page.ts` — `api/flaring/scoreboard.json`, `/flaring/`
- [x] `src/accountability/notice.ts` — notice drafts (plain text, private folder, nothing sent)
- [x] `src/accountability/cli.ts` — `terrakeep accountability attribute | notices | record`
- [x] switch: `EARTHDECK_ACCOUNTABILITY=off|on`, stack parameter `Accountability`
- [x] `notified` gains `sentAt` and `proof` (additive)
- [x] docs: `docs/accountability.md`, research doc, CONTINUITY/PROGRESS/ROADMAP (TRUST.md left untouched: it is public)

## Files to create / modify

| File | Change |
| --- | --- |
| `src/accountability/*` | new module |
| `src/ledger/schema.ts`, `schema/finding-event.v1.json` | `notified.sentAt`, `notified.proof` |
| `src/watch/export.ts`, `src/watch/site-render.ts` | the page, the JSON, the switch |
| `web/src/site/pages.css`, `web/src/site/common.ts` | table styles, page depth |
| `infra/earthdeck.yaml`, `scripts/deploy.sh` | stack parameter |
| `test/accountability*.test.ts` | offline tests, both switch states |

## Testing

`pnpm test` (offline fixtures), `pnpm typecheck`, `pnpm typecheck:test`, `pnpm build`, `pnpm test:e2e` against a
local export. Real data: attribution over every flaring case of a read-only copy of the production ledger, at
least 15 hand-checked against a second public source.

## Risks / edge cases

- Stale records: a sold asset keeps its old operator in the registry. Source date shown; correction path documented.
- Joint ventures: the record's operator is an operating company, not the pledging group. No pledge is attached then.
- Two assets in range, or records that disagree: not attributed.
- Rule 1.0 cases describe a watch box, not one source: listed, without per-site night counts.

## Definition of done

- [x] builds + typechecks
- [x] tests pass, both switch states
- [x] CONTINUITY.md + PROGRESS.md + ROADMAP.md updated

## Notes / log

- 2026-12-24: plan written; ZRF list verified from the World Bank page (37 governments, 60 companies).
- 2026-12-24: operator source chosen: OGIM v3.1 flare layer (CC BY 4.0) as the cited record, the World Bank flare-level
  file as cross-check (no licence on the file: linked and hashed only). GEM GOGET is behind a form: not used.
- 2026-12-24: real data: 132 flaring cases → record 104 / likely 7 / unknown 21; hand-check 26 → 19 agree, 4 partly, 3
  out of date. Consequence: a `record` is a proposal; a third source is checked before any notice.
- 2026-12-24: no template sentence: under told-first the operator is not on the ledger when a case is written up.
