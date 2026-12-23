# The finding-event schema

`finding-event.v1.json` is the published form of one ledger event (JSON Schema 2020-12). It is
generated from the zod schemas in `src/ledger/schema.ts` by `pnpm schema`; a test fails when the
two drift. The schema describes the shape of an event. The state rules (which step may follow
which, who may review, what may be published) are enforced by the ledger itself and checked by
`terrakeep ledger verify`.

Everything below was added without changing the meaning of older entries: new fields are
optional, and an entry written before they existed still verifies byte for byte.

## Evidence that can be fetched again

A piece of evidence says what was observed (`id`, `source`, `datetime`, `summary`, `values`). Four
optional fields make it re-fetchable by a stranger and honest about its date:

| field | what it holds |
|---|---|
| `dataset` | The provider's dataset or layer id, when `source` names only the provider. |
| `query` | The exact request that returned this evidence (below). |
| `asOf` | When the source was asked (RFC 3339, UTC). Providers revise and backfill, so a total is only true as of a moment. |
| `records` | The records the source returned (detections with coordinates, table rows), as flat objects of strings, numbers, booleans or null. At most 2,000. |
| `validUntil` | For a forecast or other time-limited observation: when it stops being current. The case page then says when it expired. |

`query` is one of two shapes:

```jsonc
// an HTTP request
{ "url": "https://example.org/api/detections?bbox=47,30.2,47.6,30.8&key={KEY}",
  "method": "GET",                  // or "POST", with "body"
  "keyEnv": "FIRMS_MAP_KEY",        // the env var that fills {KEY}; the key itself is never stored
  "recordsPath": "features",        // where `records` are in the answer
  "valuePaths": { "detections": "meta.count" } }   // where each of `values` is in the answer

// a TerraKeep tool call
{ "tool": "forest_alerts", "args": { "bbox": [-55.6, -7.4, -55.1, -6.9], "days": 90 },
  "valuePaths": { "ha": "areaHa", "alerts": "alertCount" } }
```

A path is dot-separated (`data.0.area`); `[key=value]` picks the first element of a list whose
`key` equals `value` (`rows.[Year=2022].value`). A CSV answer is read as a list of rows.
Never put a secret in `url`: write `{KEY}` and name the variable in `keyEnv`.

## `terrakeep reproduce`

`terrakeep reproduce <case.json | https://<site>/api/ledger/<id>.json | findingId>` takes a case's
public JSON and asks each source again. Per piece of evidence it reports:

- **match** — the source returns today what the case recorded (`records`, the `values` named in
  `valuePaths`, or, with neither, the `digest` of the raw answer);
- **drift** — it returns something else, and what changed;
- **not reproducible** — no `query` is stored, or nothing is stored to compare the answer with;
- **could not ask** — a key is missing here, or the source failed.

It follows this schema only and knows no rule, so a rule becomes reproducible by storing `query`
(and `records` or `valuePaths`) on the evidence it writes. Cases written before these fields
existed report "not reproducible (no query stored)".

Two rules keep their request under `method.params` instead, beside every detection they used;
`reproduce` reads both shapes, asks the same tool again and reports **match** when every stored
detection is still in the answer (a source may have added detections since), **drift** otherwise:

- `flaring` 2.0 — `method.params.query = { tool, args }`, `method.params.detections` = the rows the
  tool returned (`detectionColumns` names them);
- `fires_in_protected` 2.0 — `method.params.query = { sources: [{ source, date, dayRange }], bbox,
  minFrp }` (the exact FIRMS feeds and days), `method.params.detections` = `[lon, lat, MW, time]`.

Version 1.0 of both rules stored the settings (box, window length, thresholds) but not the day
asked about; those cases report "not reproducible" and are never guessed at.

## Withdrawing and replacing

A `retracted` event may carry `supersededBy`: the id of the finding that replaces this one (a
revised source, a duplicate). The ledger refuses an id that does not exist, or the finding's own.

## Reopening a wrong machine closure

A `reinstated` event (added 2026-12-23) returns a closed finding to `confirmed`. It carries
`from` (`false_positive` or `expired`, the status it leaves) and a `reason` of at least ten
characters. The ledger accepts it only when all of this holds:

- the actor is `reviewer:<handle>`;
- the finding's status is `false_positive` or `expired`, and equals `from`;
- the event that closed it was written by a `model:` or `system:` actor, not by a reviewer;
- the finding has a `confirmed` event (there is a state to return to) and was never public
  (no `published`, `notified` or `resolved` step in its history).

Nothing is rewritten: the closing `status_changed` event stays where it is, and the folded
finding gains `reinstated: { at, by, reason, from, closedAt, closedBy }`. `status_changed`
still has no step out of `false_positive` or `expired`; this event is the only way back. The
analyst takes a reinstated finding up again as a case awaiting review, so the review that
came with the wrong closure never publishes it. In a corrections file the action is `reinstate` (`findingId`, `reason`).

A verifier built before this event existed rejects a log that contains one, as it would any
unknown event kind. Logs without one verify exactly as before, byte for byte.
