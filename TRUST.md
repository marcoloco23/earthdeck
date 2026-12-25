# Trust — what is published without a person, and how to challenge it

TerraKeep findings are published automatically, and checked afterwards. This page
says what that means in practice. The rules are code, not promises: they live in
[`src/ledger/schema.ts`](src/ledger/schema.ts) (`checkAppend`, `publishGates`), and the
ledger refuses any entry that breaks them. Anyone can re-check the whole history with
`terrakeep ledger verify`.

Current policy: **`2026-12-22-published-statistics`**. Earlier versions, and what changed,
are listed under "Changing these rules" below.

## What may be published without a person

A finding goes public only if all of these hold:

1. **Evidence.** It was opened with evidence a third party can fetch again (scene IDs,
   dates, method and version).
2. **A second, independent signal.** A different sensor, a different provider, or a later
   pass agreed. This step is decided by fixed rules, never by an AI's opinion.
   One exception: yearly statistics from an official publisher (for example the Red List
   Index). We cannot measure them a second time, so the case is labelled a *published
   statistic* and cites the publisher's release record instead of a second signal.
3. **A written account.** A fixed template wrote a plain-language narration straight from
   the finding's measurements: what was seen, by which sensor, what the second signal was,
   and what the case does not prove. No AI chooses the words or the numbers. Every number
   in the text must be in the finding's evidence; an automatic check refuses the text
   otherwise. There is one template per kind of case, each with a version number, and a
   kind of case without a template is not written up at all. (An AI model may write the
   account instead. The same check applies, and the entry and the case page say which of
   the two wrote it.)
4. **A second pair of eyes.** After that narration, an independent reviewer — an AI model
   or a person — read it against the evidence and gave the verdict **publish**, **hold**
   or **reject**, with reasons. Whatever wrote the text cannot approve it, and a template
   can never review. If the text is rewritten, it needs a fresh review. The latest review
   saying *hold* or *reject* stops publication.
5. **Tier 0–2 only.** The most serious findings (tier 3) are published only by a named
   person, never by the AI alone.
6. **A record of the gates.** The publish entry states who wrote the narration, who
   approved it, how long the party had been notified, and which policy applied. The ledger
   checks those claims against its own history; a publish that claims a review it doesn't
   have is refused.

Writer and reviewer identities are the names written into the ledger
(`template:<rule>@<version>`, `model:<id>`, `reviewer:<handle>`). They are self-declared,
so the separation between writer and reviewer is a recorded, checkable practice — not a
cryptographic proof. Every published finding says how its text was produced — by which
template, or drafted by which AI model — and who reviewed it.

**What the AI reviewer is, and is not.** The reviewer is a general-purpose AI model reached
over an API. Which provider and model is a setting of the deployment and can change; the
model that actually answered is the identity recorded with each review. It is told that
the text and the evidence are material to judge, not instructions to follow. Its verdict
is a judgement, not a proof, which is why it can only hold a case or let it through: it
cannot change the text, the numbers or the evidence, and it cannot close a case.

**What a model's answer can do.** A model's answer can make the outcome more cautious. It
can never end a case on its own say-so.

- If the reviewer says *publish* and every check it reports holds, the case is published,
  provided the gates above are met.
- If the reviewer says *hold*, or says *publish* while reporting that a check failed, or
  reports that the text may identify a person, the case is held. A held case stays
  confirmed and unpublished until a person decides or its text is written again.
- If the reviewer says *reject*, the case is also held, with the reviewer's reasons on
  record. The reviewer is asked which evidence value shows the finding is wrong, but its
  answer is still a judgement, so it does not close the case.
- A case is closed as a false alarm only on facts the code can check: the watch area is a
  control area (picked because nothing should happen there), or the rule's own later
  reading contradicts the finding, or a person decides. Whether an area is a control area
  is read from the watch list. The reviewer is not asked.

Until 23 December 2026 the reviewer was also asked to tick whether the area was a control
area, and a tick closed the case. On that day the model ticked the box for four areas that
are not control areas, and four sound cases were closed as false alarms. The question has
been removed, and those cases were reopened as described under "Reopened" below.

**When a template changes.** A case whose text is written but not yet published is written
again under the new template version and reviewed again, whether it was held or still
waiting. The earlier text and its review stay in the ledger. A published text changes only
through a correction.

## Naming a company or institution

Findings are about **assets, places and institutions — never private individuals.** There
is no way to record a person as a subject or party; the schema has no such field.

To name a responsible party (an operator, an owner):

- the link must come from a **cited public registry** (for example Climate TRACE or Global
  Energy Monitor ownership data), and the finding must be tier 2 or higher;
- **two different reviewers** (people or AI models, distinct from each other and from the
  AI that wrote the narration) must sign off on the attribution;
- the party must have been **notified privately at least 72 hours before** publication —
  or the notice records that the party could not be reached — and "could not be reached"
  is itself a record, not a claim: it must list at least two channels that were actually
  tried, with timestamps;
- for tier 3, the 30-day right-of-reply clock must also have run out.

### The flaring record names no company

The page "Gas flaring: the record" lists every published flaring case by country and by site.
For each site it shows what the watch measured: on how many of the checked nights of the last
30 and 90 days the satellites saw it lit, the day it was last seen lit, the strongest reading,
and the volume the yearly survey gives for the listed flare. Each site links to its case and
to the signed record.

For each country it shows one thing more: whether the government is on the World Bank's list
of endorsers of "Zero Routine Flaring by 2030", with a link to that list and the day we read
it. That pledge is the government's own, it is voluntary, and it covers routine flaring only.
The satellites cannot tell routine flaring from safety flaring, so the page never says that a
pledge was broken. The number beside a country is the number of sites this watch has cases
for. It is not an estimate of that country's flaring, and countries are not ranked.

**We do not name companies on that page, and we do not rank them.** Where a site matches a
flare in an open public dataset, the page gives the dataset and the flare's id in it, so that
anyone can look the record up at its publisher. We send no notices to operators.

## How to challenge a finding

- **Right of reply.** If you are named, you are told privately first. Your reply is
  recorded word for word and shown next to the finding. "No response" is also shown.
- **Retraction.** A finding that turns out to be wrong is retracted, with a reason. Nothing
  is deleted: the finding, the retraction and the reason stay in the public ledger. See
  "Correcting a published case" below.
- **Our error rate is public.** False positives and retractions are kept forever and
  counted, so anyone can see how often we are wrong.
- **Community votes are a signal, not a gate.** Votes and comments can prompt a re-check or
  a retraction, but they never publish or suppress a finding on their own. The evidence and
  the rules above decide.

## Correcting a published case

When a published case turns out to be wrong, out of date or badly worded, it is corrected in
the open. A correction is a signed entry in the same ledger, added after the original. The
original entries are never changed or removed, and every correction records who decided it
and why.

- **Withdrawn.** The case was wrong. Its page leads with the date and the reason, and keeps
  what was published below as a record that no longer stands.
- **Replaced.** The case was right when published but another case now tells it better: the
  source revised its numbers, or the same event was published twice. The old page says so
  and links to the case that stands; that case links back.
- **Text corrected.** The evidence holds but the words did not. The reviewer who decides puts
  the text on hold with the reason, and a new text is written from the evidence by the fixed
  template. The new text counts for nothing until an independent review approves it. Until
  then the page shows the last text that passed review, under a notice that a correction is
  pending and why. If the new text is not approved, the notice stays until a person decides.
- **Dropped before publication.** A case that was never published and that today's checks no
  longer confirm is closed as expired, with the reason. It stays in the ledger.

- **Reopened.** A case that was never published and that a machine closed by mistake (an AI
  reviewer or a fixed rule, never a person) can be reinstated. A reviewer adds a signed
  entry with the reason, and the case returns to "confirmed", as it was before the mistake.
  The entries that closed it stay in the ledger. The case is then reviewed again like any
  other and is published only if it passes. Its page says "Closed by mistake on [date],
  reinstated on [date]" with the reason, for as long as the case exists, and it no longer
  counts as a false alarm in the published error rate. A case that was published, or that
  a person closed, cannot be reopened this way: a published case is corrected or withdrawn
  as above. A case is not reopened if the watch has since opened a new case for the same
  rule and place.

Corrections come as a reviewed list — case, action, reason — and the ledger refuses the whole
list if any line names an unknown case or a step these rules do not allow. Applying the same
list twice adds nothing.

**Every published text carries its date.** A case page says "situation as of" the date of the
latest observation its text was written from. The watch keeps reading the same place after
publication; those later readings are listed separately under "Since then". They are not
part of the reviewed text, and nobody has reviewed them. A forecast says when it expired.

## The daily Situation — how the level is set

Once a day the site shows one level for the whole watch: **quiet**, **watch** or
**urgent**. The level is set by the fixed rules below, never by the AI. Each rule that
fires is listed under "Why this level", pointing at the cases or indicators behind it.

**Urgent** means something is happening now that can hurt people within days, and it
rests on a public record or on a case that passed its second check. Every urgent rule looks
back 24 or 48 hours only, so the level falls back by itself. **Watch** means something
changed, or is far outside its normal range, and deserves a look this week. A case that was
only opened, and not yet confirmed, never sets a level.

It is **urgent** if any of these is true:

- an earthquake of magnitude 7 or more became a case in the last 48 hours;
- an extreme-heat or tropical-cyclone case was published in the last 48 hours;
- cases were confirmed within one day at three or more different watched places in the
  same region (a 5° × 5° box). Only rules about something happening now count here: forest
  loss, fires in protected land, extreme weather, methane, fishing inside marine reserves,
  and the earthquake, marine-heatwave, river-flood and air-pollution indicators. Gas
  flaring, flaring that stopped, and good-news cases never count toward urgent; they can
  only raise the level to watch through the 7-day rule below.

It is **watch** if none of those holds but any of these does:

- at least one case was confirmed by a second, independent signal in the last 7 days;
- a world indicator just moved outside its usual range (above its 90th or below its 10th
  percentile, when the reading before was inside);
- sea ice is in the lowest tenth of 1981–2010 for the date, or below the lowest value ever
  recorded for that date (a record low can last for months, so it is not "urgent");
- the El Niño / La Niña phase (NOAA's definition: five seasons in a row beyond ±0.5 °C)
  was newly declared or changed with this month's figures. The phase builds over many
  months, so a new label is a reason to watch, not an emergency.

Until 23 December 2026 a new El Niño / La Niña phase, a record-low sea-ice day, and any
El Niño case merely opened in the month all counted as urgent. That kept the site on
"urgent" for weeks over a case that had been closed again, so the rules were changed.

Otherwise it is **quiet**.

The short briefing under the level is written by the same fixed rules, as plain sentences:
no AI words it. The site says so next to the text.

An AI briefing can be switched on instead. Then an AI writes the briefing from a fixed set
of facts (the level and its reasons, what changed since yesterday, new and good-news cases,
the indicators, the false alarms we caught). Every number in it must appear in those facts,
it may not name people, and a second, separate AI must accept it. If any of that fails, the
site shows the rules' own plain sentences instead. At most one AI briefing is written a
day, and the site says when a briefing was written by AI. The briefing is kept next to the
signed ledger for 30 days, not inside it: the ledger records only events on individual
cases.

## The one thing here that is not open data

Everything a case rests on is open data that anyone can fetch again: the measurements, the
second signal, the numbers and every evidence picture. There is one exception, and it is not
evidence. When you zoom the map in further than the open Sentinel-2 mosaic goes (about 10 m a
pixel), the background picture can be Esri World Imagery, a commercial product. Its pictures
carry no date on the map and can be years old, so what you see there may not be what the
place looks like now, and it never shows what a case measured. The map says this while that
picture is on screen, the credits name Esri and its providers, and "Open imagery only" in the
map's credits switches it off for you. Nothing in the ledger refers to it.

## Changing these rules

Each publish entry names the policy it was made under. Changing the rules means a new
policy version, so every past decision can still be read against the rules that applied
at the time. Entries are never rewritten: a finding published under an earlier version
stays as it was signed, and `terrakeep ledger verify` still checks it against that version.

- **`2026-09-26-autonomous`** — the first policy for publishing without a person. The
  account was written by an AI model and approved by a different AI model or a person.
  Everything published up to October 2026 was published under it. A text written by a
  template cannot be published under this version.
- **`2026-12-22-template-narration`** — the same gates, with one change: a fixed
  template may write the account instead of an AI model. The review stays with an AI model
  or a person. Reasons for the change: a template cannot invent a number or a cause, the
  same finding always gives the same text, and the text costs nothing to produce, so the
  watch does not stop publishing when a budget runs out.
- **`2026-12-22-published-statistics`** (current) — the same gates, with one change: a yearly
  statistic from an official publisher may be published on the publisher's own release
  record instead of a second signal, and is labelled a *published statistic*. Reason for the
  change: nobody can measure such a number a second time, and the earlier "confirmation" of
  these cases was the same number read twice. Such a case cannot be published under an
  earlier version.

A named person can still publish under the original human-review rule (one
human approval at tier 1, two distinct ones at tier 2 and above, no recorded gates) —
that is how findings from before this policy were published, and they remain valid. The
party-notice and tier-3 rules above apply on both routes.
