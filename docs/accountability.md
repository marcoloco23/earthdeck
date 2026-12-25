# Accountability: the flaring record

For each published gas-flaring case: who a public record names as the operator of the site, what that operator
and the government of the place have publicly committed to, and a signed public record of whether the operator
was told and what it answered. Code: `src/accountability/`. Research and sources:
[research/2026-12-24_flaring-accountability.md](research/2026-12-24_flaring-accountability.md).

## The switch: three modes

`EARTHDECK_ACCOUNTABILITY=off|places|on` (stack parameter `Accountability`, default `off`; any other value means
`off`). Code: `mode.ts`.

| Mode | `/flaring/` and `api/flaring/scoreboard.json` | Companies | Ledger |
| --- | --- | --- | --- |
| `off` | not written; no link, no source line | none | nothing appended |
| `places` | by country and site, with the government's listed endorsement | **none, anywhere** | nothing appended; a party is refused |
| `on` | per operator and site, with commitments and responses | only operators the signed ledger names (told first) | `accountability record` appends |

**Owner decision, 25 December 2026: the public site runs `places` at most.** The site stays anonymous, no company
is named or ranked by us, and no notice is sent. `on`, the notices and `accountability record` stay in the code,
private and unused; nothing in production runs them.

### `places`: what is published

- **By country.** First the countries whose government is on the World Bank's list of endorsers of "Zero Routine
  Flaring by 2030" (with the link to the list and the day it was read; an endorsement date only where the World
  Bank states one), then the countries that are not. Within each group in alphabetical order: countries are not
  ranked. The number beside a country is the number of sites the watch has cases for, and the page says that it
  is not a national estimate. A country is named as the cases' own place names name it (the trailing
  "(Iraq)"); there is no separate list of territories.
- **Per site**: nights lit of nights checked (30 and 90 days), last seen lit, the strongest reading, the yearly
  survey's volume, the day the watch first saw it, and links to the case and to its signed record.
- **A pointer instead of a name.** Where the site matches a listed flare with confidence `record`: "The open
  public record for this flare: OGIM v3.1, flare `<id>` (EDF / MethaneSAT, CC BY 4.0)", linked to the dataset's
  public page. Otherwise: "no listed flare matched". Only the flare's id leaves the match (`places.ts`); the
  operator and field names of the record are never read into the result.
- **No** operator table, no "told / replied", no reply deadline, no company pledge. An attribution the ledger
  might hold is not read by this mode. (The ledger is public by itself: a party appended under `on` would still
  show in the ledger and on its case page. The export logs a note if it meets one. Production holds none.)
- The box "What this page cannot show" stays, with: "We do not name companies. A government's pledge is voluntary
  and covers routine flaring only."
- Earlier whole-field cases are listed as before, collapsed.
- Navigation: "Flaring record" in the header and footer, one line under "Published cases" in the landing's Today
  view, the sitemap, and the developers page.

Tested in `test/accountability.test.ts`: a fixture ledger with attributable sites is exported with `places`, and
every operator string of both extracts is searched for, case-insensitively, in every exported byte (pages, JSON,
feeds, the ledger copy, file names). One hit fails the test.

### Guards that hold in every mode

- `--accountability-preview` (the owner's preview, which names operators that were not told) is refused in a
  process that deploys the site (`EARTHDECK_SITE_BUCKET` or Lambda) and over a directory that holds a public
  export. It writes `OWNER-PREVIEW-DO-NOT-PUBLISH` into its output, and the runner refuses to upload a directory
  that holds that file.
- The MCP tool `ledger_propose_attribution` refuses a party unless the mode is `on` **and** the finding already
  records a notice to that same party sent at least 72 hours ago (or two failed attempts). A subject without a
  party is still accepted (`src/tools/ledger.ts`, `test/ledger-tools.test.ts`).

### What `places` needs in production

The two pinned extracts in the private state mirror, `ledger/registry/` (see "Data"). Without them the page still
stands, says that the record of listed flares was not at hand, and links no site to a flare id.

## `on`: operators (built, not used)

`on` writes the page and the data per operator, and they name only operators the signed ledger names. Turning
the switch on names nobody by itself. Everything below this line describes `on`.

## The rules, and where the code enforces them

| # | Rule | Enforced in | Tested in `test/accountability.test.ts` |
| --- | --- | --- | --- |
| 1 | Only measured facts and public-record attributions, each with source, date and matching method | `site.ts` counts nights from the case's stored detections; `record.ts` `attributionEvidence` carries file, hash, date, row, distance, method | "site record", "record: an operator is named…" |
| 2 | Operator and owner as the record states. The files name an operator and no owners, so `owners` is never filled and nothing is derived | `attribute.ts` | "attribute" |
| 3 | Confidence is shown. Two listed flares with different operators, files that disagree, no record: **not attributed**, with the reason | `attribute.ts` (`record` / `likely` / `unknown`); only `record` can become evidence, a notice or a name | "attribute", "scoreboard" |
| 4 | "Heat at a listed flare" never becomes "illegal", "routine flaring" or "broke its pledge". The sensors cannot tell routine from safety flaring, and the page and every notice say so | `scoreboard.ts` `LIMITS` (page header and JSON); `notice.ts`; `commitments.ts` quotes the initiative's own limits | "notice draft", "switch" |
| 5 | Told first. An operator is written into the ledger, and so onto the site, no earlier than 72 hours after its notice left, or once two failed attempts are on record | `record.ts` `noticeEvents`; `schema.ts` (`notified.sentAt`, `checkNamedPartyNotice`) | "record: … only 72 hours after", "ledger: a notice cannot…" |
| 6 | Right of reply and correction. A reply is recorded word for word under the company's name; silence is recorded after 30 days; a wrong record is corrected by appending, never by deleting | `record.ts` `replyEvents`, `dueEvents`; corrections as in TRUST.md | "record: unreachable… silence" |
| 7 | No natural persons, ever. A subject is an asset, a party a company named by a record; a reply is filed under the company; a reply holding an e-mail address is refused | `schema.ts` (no such kind exists); `record.ts` | "record: … contact details are refused" |
| 8 | Signed case texts are not rewritten. Attribution and commitments are new evidence events beside them | `record.ts` (`evidence_added`, `attributed`) | "the signed text of the case is not rewritten" |
| 9 | A pledge is attached only when the record names the pledging company itself, as whole words. A joint venture or a successor under another name carries none | `commitments.ts` `operatorCommitments` | "commitments" |
| 10 | A withdrawn case is held against nobody; a whole-field case of the earlier rule is attributed to nobody | `scoreboard.ts` | "scoreboard" |

No template sentence was added. Under rule 5 an operator cannot be known to the ledger when a new case is
written up, so there is nothing a review could verify from the evidence at that moment. The case page already
shows subject and party once the ledger holds them.

## Data

- **Operator record**: OGIM v3.1, layer `Natural_Gas_Flaring_Detections` (CC BY 4.0), cross-checked against the
  World Bank's flare-level file. Both are pinned by SHA-256 in `operators.ts`. The mirror
  (`<ledger dir>/registry/`) holds an eight-column extract of each, built by
  `scripts/build-flare-operators.mjs` from the original and pinned by its own hash; other bytes are refused.
  The World Bank file has no stated licence, so it is linked and hashed, not republished: only the operator
  name of a single flare is quoted, in that flare's evidence.
- **Commitments**: the World Bank's list of endorsers of "Zero Routine Flaring by 2030", name for name, with the
  page hash of the day it was read. Endorsement dates are shown only where the World Bank states one.
- **A new release** of either file: download, run the script, put the extract into the mirror, update the pins
  and dates in `operators.ts`, re-run `terrakeep accountability attribute`.

The two operator files are not independent: OGIM takes its names from the World Bank. Comparing them catches a
newer edition. It does not catch an error both share, and a hand-check found 3 of 26 operators out of date.
That is why a `record` is a proposal, and why rule 5 puts two reviewers and the operator itself in front of
every name.

## The flow

```
terrakeep accountability attribute           private: what the records say about every flaring case
terrakeep accountability notices --out DIR   private: one plain-text draft per published, attributable case
        (the owner checks each operator against a third source, then sends the notice by hand)
terrakeep accountability record FILE --reviewer H --second ID [--dry-run]
        72 h after sending:  evidence_added → attributed → notified     the operator is now public
        when a reply came:   replied                                    shown word for word
        30 days, no reply:   status_changed notified → no_response
```

**Who may append.** Only `record` appends, with the ledger's signing key. The deciding actor is
`reviewer:<handle>` (a neutral handle, never a name). `attributed` needs two distinct reviewers who are neither
the rule that opened the case nor its narrator: the owner's handle and a second identity (`reviewer:` or
`model:`) that checked the operator against a source other than the two files. Evidence records are written by
`system:accountability@1.0`. In production only the runner holds the key; a runner job for `record`, like the
one for corrections, is not built yet.

**What proof of sending is stored.** In the `notified` event: `sentAt` (when the notice left), `to.channel` (the
public address of the channel, such as a contact form), and `proof`: `noticeSha256` (the SHA-256 of the exact
text sent; `notices` writes it into `index.json`), `channelKind` (`web_form`, `email`, `post`, `regulator`,
`other`) and the channel's own `receipt` (a ticket number). The notice text itself stays private; its hash lets
the owner prove later what was sent. For an operator that cannot be reached: `unreachable` with at least two
`attempts` (channel and time each).

**Record file.**

```json
{ "version": 1,
  "notices": [ { "findingId": "…", "sentAt": "2026-12-28T09:00:00Z", "channelKind": "web_form",
                 "channel": "https://operator.example/contact", "noticeSha256": "…", "receipt": "ticket 4711" } ],
  "replies": [ { "findingId": "…", "receivedAt": "2027-01-04T10:00:00Z", "text": "…" } ] }
```

The whole file is planned first; one refusal and nothing is appended; applying it twice appends nothing new.

## Sending a notice

Sending is a manual action by the owner. No code in this repository sends mail, fills in a form or posts
anything, and none should be added without the owner's decision. Before sending:

1. Check the operator against a third source (the regulator's concession list, the company's own site).
2. Read the draft. Send it unchanged, or record the hash of what was actually sent.
3. Use the operator's public channel for such matters. Do not write to a person.

## The page and the data

`/flaring/` and `api/flaring/scoreboard.json`: per operator and per site, nights lit in the last 30 and 90 days
(of the nights a stored window covers), the strongest reading, the day the watch first saw it, the yearly
survey's volume, listed commitments with dates, attribution source and confidence, and the response (not yet
told, told on a date, replied, no reply after N days, could not be reached, closed). Sites of operators that
have pledged come first, most persistent first. Unattributed sites are listed with the reason.

`terrakeep watch export --accountability-preview` writes an owner preview that also names operators which have
not been told. It is marked "not published", carries `noindex`, is left out of the sitemap, and must not be
uploaded: it is a command-line flag only, and no stack setting produces it.

## Open before `on` could be used

- The owner's answers to the legal questions in the research document (section 7).
- A paragraph in TRUST.md on `sentAt` (TRUST.md describes the `places` record; it says nothing of notices to operators).
- A runner job that applies a record file in production.
- A second domain, and a second commitment list (OGDC), once this one has run.
