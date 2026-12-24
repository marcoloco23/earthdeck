# Flaring accountability: who operates a lit flare, what they pledged, who already tracks it

**Date**: 2026-12-24 · **Status**: research for `src/accountability/` (built behind a switch that is off) ·
**Rules the code enforces**: [docs/accountability.md](../accountability.md)

Every source below was opened on 2026-12-24 unless a row says otherwise. `UNCONFIRMED` marks what could not be
read from the publisher itself. "Agent-read" means a page was read through a fetch tool that summarises: check
the wording on the page before quoting it in public.

## 1. Summary

- **The join exists and is open.** The World Bank's flare-level file names an operator and a field for 91% of
  27,364 flare sites (96% of the 2025 volume). OGIM v3.1 republishes those names under CC BY 4.0. Both use the
  flare ids of the catalogue the watch already mirrors, so a case's site is found by id and by distance.
- **It is one snapshot and it goes stale.** In a hand-check of 26 sites, 19 agreed with a second source, 4 named
  a parent or a contractor instead of the operating company, and 3 were out of date (a sale in December 2024, a
  handover in October 2026). The two files are not independent of each other: comparing them catches a newer
  edition, not an error they share.
- **So a record alone never names anyone in public.** The code proposes; two reviewers check the proposal
  against a third source; the operator is told first; only then is the name appended to the ledger.
- **Commitments**: the World Bank's "Zero Routine Flaring by 2030" list (60 companies, 37 governments) is the
  one list that is public, name by name, and about flaring. It is voluntary and covers routine flaring only,
  which a heat sensor cannot tell from safety flaring. A lit flare is therefore context beside a pledge, never
  a broken pledge.
- **Others already name operators and score pledges once a year.** What nobody combines: nightly per-site
  persistence, a second independent check per case, a signed public log, and a public record of who was told
  and what they answered.

## 2. Who operates a flare site: sources

| Source | Coverage | Operator field | Licence | Freshness | Verdict |
| --- | --- | --- | --- | --- | --- |
| **OGIM v3.1**, layer `Natural_Gas_Flaring_Detections` (Environmental Defense Fund / MethaneSAT). https://doi.org/10.5281/zenodo.24505991, file `OGIM_v3.1.gpkg` (3,794,464,768 bytes, SHA-256 `c782abe3…0538d6`, Zenodo MD5 `478d2f29…d679b`) | 27,364 flare points, world | `OPERATOR` filled for 24,844 (90.8%); `FAC_NAME` = field; no owners or shares | **CC BY 4.0** (Zenodo record metadata) | Published 2026-11-24; the flare layer's `SRC_DATE` is 2026-09-14 | **Chosen: the record a case cites.** Redistribution of a subset with credit is allowed |
| **World Bank GFMR**, "Flare Volume Estimates by Individual Flare Location 2012–2025". https://www.worldbank.org/en/programs/gasflaringreduction/global-flaring-data (xlsx, 47,115,914 bytes, SHA-256 `8b6052d2…c40354`) | 27,396 rows a year × 14 years; 27,364 ids | `Operator`, `Field name`, `Field type`, `Location`; 24,874 rows named in 2025 | **No licence on the file.** Site terms: "informational and non-commercial purposes only, unless otherwise stated", attribution required, no derivative work without consent for materials without their own terms. The Tracker report: "may be reproduced, in whole or in part, for noncommercial purposes as long as full attribution to this work is given". The Data Catalog entry (0037743, CC BY 4.0) holds only the 2017–2021 files, which have no operator column | Workbook modified 2026-09-12 | **Chosen as the cross-check; linked and hashed, not republished.** Origin of OGIM's names |
| EOG VIIRS Nightfire catalogue (already mirrored by the flare rule) | 27,229 upstream sites | none | CC BY-NC 4.0 for the current release (agent-read) | 2026-10 | Identity of the site, not of the operator |
| GEM Global Oil and Gas Extraction Tracker | 95 countries, ~7,000 fields; one point per field, exact or approximate | operator and ownership (column names UNCONFIRMED) | CC BY 4.0, but the download is behind a form (name, e-mail, organisation) | March 2026 | Not used: no account is created, and a field-level point cannot be matched to a flare within 1 km. Useful later for owners |
| Climate TRACE ownership | country + basin + type for production; refineries by asset | `source_operator` empty in 2,158 of 2,281 production rows | CC BY 4.0 | v5.14 (2026-12-22) | Unsuitable for fields; usable for refinery parents |
| OpenStreetMap | 347,662 wells, 13.7% with `operator` (19,465 of them YPF); 12,002 `man_made=flare`, none with an operator in taginfo's combinations | sparse | ODbL: a stored extract is a derivative database and must stay ODbL | live | Too sparse; not used |
| Norway Sodir FactMaps, UK NSTA, US BSEE platforms, New Mexico OCD wells | national | yes, with coordinates; NSTA also equity shares | NLOD / NSTA Open User Licence (wording UNCONFIRMED) / US public domain (BSEE's own statement UNCONFIRMED) / none stated | live | Official overrides for a later version; none of today's cases lies there |
| Nigeria: gasflaretracker.ng (NOSDRA) | flares in Nigeria | "Presumed operating company"; block data dated 2011 | none stated; companies "indicative and not empirical" | stale | Link only |
| Nigeria NUPRC concession list (PDF, 1 Apr 2026) | concessions, operator and equity | yes, no geometry | UNCONFIRMED | 2026 | Best hand-check for Nigerian rows; the PDF answered 404 to automated fetches |
| Iraq, Iran, Russia, Venezuela, Algeria, Libya | — | no open national registry with operators and coordinates found (not searched country by country) | — | — | — |
| SkyTruth flaring maps | world, annual | none | CC BY-SA 4.0 | — | Adds nothing here |
| OGCI, OGMP 2.0 | members | aggregates and company factsheets only; no public asset-level flaring per operator found | — | — | — |

**Measured on the files** (2025 rows of the World Bank file): 20,321 sites with a volume above zero, 18,849 of
them with an operator (93%), covering 160.4 of 166.6 bcm (96%). By country (active sites / with operator / bcm):
Russia 2,212 / 2,049 / 30.2; Iran 512 / 490 / 29.9; Iraq 269 / 253 / 24.2; Venezuela 200 / 195 / 13.5; Mexico
265 / 253 / 9.7; Libya 191 / 179 / 9.7; Algeria 388 / 346 / 8.9; Nigeria 259 / 248 / 6.6; USA 9,336 / 9,196 /
5.0. OGIM's operator equals the World Bank's for 99.8% of flares (case and spacing ignored).

**How wrong it tends to be**

- The operator column is the same in every year of the file: one snapshot applied to 2012–2025. It never says
  who ran a site in an earlier year.
- The World Bank says so itself: "the flare data has been combined with metadata, obtained from several sources
  … changes may have taken place since the last update. If you believe a flaring field is misidentified, please
  contact us." Where the metadata comes from is not stated (UNCONFIRMED; the Tracker report cites Rystad for
  country context).
- Parent, subsidiary and contractor names are mixed: "NISOC" for its production companies, "Basra Energy
  Company" for the Rumaila Operating Organisation, "NNPC Limited" for NNPC Eighteen Operating Limited.
- Refineries and other downstream sites are mostly absent: 15 of 132 cases have no listed flare within 5 km
  (Paraíso/Dos Bocas, Paraguaná, Minatitlán among them).
- No owners, no shares, no parent column in either file.

**How a point is matched** (`src/accountability/attribute.ts`): a listed flare within 1 km (the flare rule's own
matching distance) is the site; its id is checked against the catalogue id in the case's evidence (no mismatch
in 132 cases). `record` = that flare names an operator in OGIM and the World Bank's file names the same one for
the same id. `likely` = no flare within 1 km, but every listed flare within 5 km names one and the same
operator, or the second file could not be compared. `unknown` = everything else: nothing within 5 km, no
operator on the record, two operators in range, or the files disagree. Only `record` is ever proposed for a
notice.

## 3. Results on the production ledger (read-only copy, 2026-12-24)

132 flaring cases (rules `flaring` and `flaring_stopped`, every status):

| Set | record | likely | unknown |
| --- | --- | --- | --- |
| All 132 | 104 | 7 | 21 |
| `flaring` (85) | 64 | 7 | 14 |
| `flaring@2.0`, one source per case (19) | 14 | 2 | 3 |
| … of those published (6) | 3 | 1 | 2 |
| `flaring@1.0`, a whole watch box per case (66) | 50 | 5 | 11 |
| `flaring_stopped` (47) | 40 | 0 | 7 |
| Published and standing, all rules (40) | 30 | 4 | 6 |

Why 21 are unknown: no listed flare within 5 km (15), the listed flare names no operator (3), different
operators within 5 km (2), a neighbour without an operator (1). The 7 `likely` are sites 1–5 km from the nearest
listed flare whose neighbours all name one operator.

Rule 1.0 cases describe the steadiest source of a whole watch box (up to 18 clusters). Their point can be
matched, but the case is not about one operator's site, so the scoreboard lists them without an operator.

### Hand-check: 26 attributions against a second public source

Second sources do not derive from the World Bank file or OGIM. Pages were read through a fetch tool
(agent-read); Wood Mackenzie pages are public summaries; "OT" is Offshore Technology (GlobalData field profiles).

| # | Site (field per the file) | Our attribution | Second source | Agree? |
| --- | --- | --- | --- | --- |
| 1 | Kuyumbinskoye, Russia | Krasnoyarskneftegaz | AK&M, 9 Jul 2025, https://www.akm.ru/press/slavneft_krasnoyarskneftegaz_dobyl_10_millionnuyu_tonnu_nefti/ : Slavneft-Krasnoyarskneftegaz develops the field | Yes (short form of the name) |
| 2 | Srednebotuobinskoye, Russia | Taas-Yuryakh | TASS, 9 Jul 2021, https://tass.com/economy/1312317 | Yes |
| 3 | Majnoon, Iraq | Basra Oil Company | The National, 17 Dec 2026, https://www.thenationalnews.com/business/energy/2026/12/17/why-iraqs-crazy-oilfield-keeps-changing-hands/ : state-run since 2018; ExxonMobil signed a term sheet on 16 Dec 2026 | Yes (may change) |
| 4 | Ghawar, Saudi Arabia | Saudi Aramco | OT, 11 Dec 2020, https://www.offshore-technology.com/projects/ghawar-oil-field/ | Yes |
| 5 | Khabbaz, Iraq | North Oil Company | Shafaq, 15 Oct 2026, https://shafaq.com/en/Economy/BP-partnership-takes-over-Kirkuk-s-four-oilfields : operations passed to a joint operating body with BP | **No, since 15 Oct 2026** |
| 6 | Marun, Iran | NISOC | Trend, 15 May 2025, https://www.trend.az/iran/4044023.html : Maroun Oil and Gas Production Company, under NISOC | Yes (parent named) |
| 7 | Agbada, Nigeria | Heirs Energies | Heirs Energies, https://heirsenergies.com/operations/ : sole operator of OML 17 | Yes (block level) |
| 8 | Qatargas 1–4, Qatar | QatarEnergy LNG | QatarEnergy LNG, https://www.qatarenergylng.qa/About-Us | Yes |
| 9 | Cawthorne Channel, Nigeria | NNPC Limited | NNPC, 6 Mar 2023, https://www.nnpcgroup.com/insights/appointment-of-replacement-operator-for-oil-mining-lease-18-in-place-of-eroton-exploration-and-production-limited : NNPC Eighteen Operating Limited | Partly (parent named) |
| 10 | Odidi, Nigeria | NEPL | NNPC, https://nnpcgroup.com/nnpc-e-and-p-limited-nepl ; OT (6 Nov 2024) names Neconde for OML 42 | Partly (sources conflict) |
| 11 | Zeloi, Iran | NISOC | SHANA, 7 Mar 2021, https://en.shana.ir/news/314398/Shana | Yes |
| 12 | Unam, offshore Nigeria | ExxonMobil | ThisDay, 13 Dec 2024, https://www.thisdaylive.com/2024/12/13/seplat-energy-completes-acquisition-of-mobil-nigeria-set-to-double-production/ : Seplat completed the purchase of the operating company | **No, Seplat since 12 Dec 2024** |
| 13 | Ahia, Nigeria | Renaissance Africa Energy | Wood Mackenzie, 20 Jul 2026, https://woodmac.com/reports/upstream-oil-and-gas-oml-21-assa-north-12384126 ; https://renaissanceafrica.com/about | Yes |
| 14 | Rumaila, Iraq | Basra Energy Company | bp, 10 Apr 2026, https://www.bp.com/en-AU/about-us/what-we-do/bp-worldwide/bp-in-iraq : the Rumaila Operating Organisation operates; BECL is the lead contractor | Partly |
| 15 | Cheshmeh Khosh, Iran | ICOFC | ICOFC, https://en.icofc.ir/Briefhistory : its subsidiary West Oil and Gas Production Company | Partly (parent named) |
| 16 | Gharraf, Iraq | Petronas Carigali | Shafaq, 12 Nov 2026, https://shafaq.com/en/Economy/Iraq-s-Gharraf-oilfield-produces-100-000-boed-shipments-suspended | Yes |
| 17 | Halfaya, Iraq | PetroChina | OT, 6 Nov 2024, https://www.offshore-technology.com/marketdata/oil-gas-field-profile-halfaya-heavy-oil-field-iraq/ | Yes |
| 18 | Bai Hassan, Iraq | North Oil Company | Iraq Business News, 19 Oct 2026, https://www.iraq-businessnews.com/2026/10/19/bp-takes-over-kirkuk-oil-and-gas-operations/ | **No, since 15 Oct 2026** |
| 19 | Cactus, Mexico | Pemex | OT, 19 May 2022, https://www.offshore-technology.com/marketdata/cactus-conventional-oil-field-mexico/ | Yes |
| 20 | Shaikan, Iraq (Kurdistan) | Gulf Keystone Petroleum | Gulf Keystone, https://www.gulfkeystone.com/operations/ | Yes (merger pending, UNCONFIRMED) |
| 21 | Sarir C, Libya | Agoco | OT, 6 Nov 2024, https://www.offshore-technology.com/marketdata/oil-gas-field-profile-sarir-field-complex-conventional-oil-field-libya/ | Yes |
| 22 | Yurubcheno-Tokhomskoye, Russia | Vostsibneftegaz | Wood Mackenzie, 17 Dec 2026, https://www.woodmac.com/reports/upstream-oil-and-gas-yurubcheno-tokhomskoye-8837383/ | Yes |
| 23 | Kayo, Republic of Congo | Wing Wah | EcoMatin, 9 Nov 2026, https://ecomatin.net/congo-letat-reprend-le-permis-petrolier-banga-kayo-au-chinois-wing-wah : licence moved to SNPC, Wing Wah stays operator | Yes |
| 24 | Lombo East, Angola | Etu Energias | Wood Mackenzie, 9 Sep 2026, https://www.woodmac.com/reports/upstream-oil-and-gas-block-205-557866 | Yes (block level) |
| 25 | Yaraktinskoye, Russia | Irkutsk Oil Company | World Finance, c. 2020, https://www.worldfinance.com/markets/in-two-decades-of-operations-irkutsk-oil-has-transformed-east-siberias-gas-industry | Yes |
| 26 | Nahr Umr, Iraq (`likely`, 3.3 km) | Basra Oil Company | Halliburton, 20 Jul 2026, https://www.halliburton.com/en/about-us/press-release/basra-oil-company-awards-halliburton-contract-to-advance-oil-and-gas-development-in-southern-iraq | Yes |

**19 agree, 4 partly, 3 wrong.** The three errors are all changes of operator that the snapshot of September
2026 missed or predates: Unam was sold with its operating company two years ago and the file still says
ExxonMobil; the Kirkuk fields changed hands five weeks after the file was made. One of the wrong rows (Unam) is
a confirmed rule 2.0 case and would have carried ExxonMobil's pledge. What follows for the code: `record` is a
proposal, the two attribution reviewers the ledger already demands must check a third source before a notice
goes out, and the notice itself asks the operator to say if the record is wrong.

## 4. Commitments

| List | What is promised | Who, how published | Terms | Use |
| --- | --- | --- | --- | --- |
| **Zero Routine Flaring by 2030** (World Bank). Endorsers: https://www.worldbank.org/en/programs/zero-routine-flaring-by-2030/endorsers (page SHA-256 `44a205ea…bc787c`); text: `…/initiative-text` | Endorsers "agree to cooperate to eliminate routine flaring no later than 2030"; companies for the oil fields they operate, with yearly reporting | 60 oil companies, 37 governments, 15 institutions, as plain names. **No endorsement date per endorser**; the programme page states five (Saudi Aramco 2019-11-06, Qatar Petroleum 2021-03-17, Pioneer 2021-09-09, Neptune 2021-10-21, Petronas 2021-11-04). Not on the list: Iran, Algeria (Sonatrach is), CNPC/PetroChina, Basra Oil Company, Rosneft | It "pertains to routine flaring and not to flaring for safety reasons or non-routine flaring"; "The Initiative is not legally binding"; "voluntary and does not include any enforcement measures or penalties". Site terms: non-commercial, with attribution | **Chosen.** Names quoted with URL, date and page hash (`src/accountability/commitments.ts`) |
| OGMP 2.0 (UNEP) https://ogmpartnership.org/our-member-companies | Methane *reporting* at asset level, not a flaring pledge | ~150–170 companies with join year | UNEP terms (agent-read) | Not used in v1: not a promise about flaring |
| Oil & Gas Decarbonization Charter (COP28) https://www.ogdc.org | "Zero routine flaring by 2030 — Implement actions to eliminate routine flaring across operations under signatories' control" | 55 signatories, published as logos only (names inferred from file names) | none stated | Next list to add, once the names are published as text |
| OGCI https://www.ogci.com | 12 members support the Zero Routine Flaring aims (agent-read) | members list | — | Covered by the first list |
| National rules | EU Regulation 2024/1787 Art. 15 (routine flaring prohibited); Nigeria: end routine flaring by 2030 (regulator, press, UNCONFIRMED), PIA 2021 s. 104–108; Iraq "end gas flaring by 2029" (press, UNCONFIRMED); Iran end of 2028 (Shana, UNCONFIRMED); Russia Decree 710 of 2025 (UNCONFIRMED); New Mexico 98% capture by end of 2026; Texas Rule 32 | laws and statements | — | Not in v1: each needs its primary text read by someone who can read it; a law is not a "commitment" and "illegal" is a word this site does not use |

Matching is narrow on purpose (`operatorCommitments`): an operator carries a company's pledge only when the
record names that company, as whole words. A joint venture whose record names no endorser carries none, whoever
owns it. Subsidiaries under another name are not guessed. On today's cases that attaches a pledge to Saudi
Aramco, QatarEnergy LNG, NNPC Limited, Occidental and (wrongly, see row 12) ExxonMobil; and a government's
pledge to sites in Russia, Iraq, Mexico, Nigeria, Saudi Arabia and the USA.

## 5. Who already does this

| Who | What | Granularity | Free? |
| --- | --- | --- | --- |
| World Bank GFMR Global Gas Flaring Tracker | volumes per country and per flare, with operator and field; a dashboard of what endorsers report | yearly | yes |
| Capterio FlareIntel https://flareintel.com | per-facility map with "operators, field names" | free tier yearly; daily data paid | partly |
| PermianChain Flaring Leaderboard | 442 operators scored; endorsers against a line to 2030 | yearly | yes, non-commercial terms (link only) |
| SkyTruth flaring map | detections and yearly volumes, no operators | nightly detections | yes |
| CATF "Flaring Accountability" (2024), EIC "Burning Skies" | one-off reports naming companies, from World Bank locations and Rystad ownership | one-off | reports |
| EDF PermianMAP (historic) | per-operator methane and flaring in the Permian; "Operators and regulators have been notified" | campaign | ended |
| **EPA Methane Super Emitter Program** | names owner or operator, the date of its response, "Overdue Response" | per event, US methane only | yes; paused until 2027-01-22 (agent-read) |
| **UNEP IMEO MARS** | notifies governments and OGMP companies of methane plumes, publishes a `notified` flag and response rates (about 12% in 2025), no operator names | per plume | yes (agent-read) |
| Nigeria Gas Flare Tracker (NOSDRA) | per flare, "Presumed operating company" | Nigeria | yes |
| Climate TRACE | asset emissions and owners | yearly | yes, CC BY 4.0 |
| Flaring Monitor | US shale operators, FY2019–2020 (site unreachable; UNCONFIRMED) | — | — |

**What TerraKeep adds.** Not "the first to name operators" and not "the first to track pledges": both exist.
The safe claim is "the first we know of to combine": (1) nightly persistence per site from two satellites, (2) a
second, independent check before a case is published, (3) a signed, append-only public log anyone can verify,
(4) the operator told first and its answer, or its silence, recorded in that same log. Word a case as "persistent
night-time heat at a listed flare whose operator has pledged to end routine flaring by 2030", never as a breach.

## 6. Ground rules (enforced in code; details and tests in docs/accountability.md)

1. Only measured facts and public-record attributions, each with source, date and matching method.
2. Operator and owner as the record states; no owner is derived.
3. Confidence shown; anything ambiguous is "not attributed".
4. "Heat at a listed flare" never becomes "illegal", "routine flaring" or "broke its pledge".
5. Told first: no operator name in public before 72 hours after a notice, or two recorded attempts.
6. Right of reply and a fast correction path; a reply is shown word for word.
7. No natural persons, ever.

## 7. Open legal questions for the owner (this is not legal advice)

1. **Anonymous publisher naming companies.** Is it acceptable, and where, to publish factual statements about
   named companies without an imprint? German law (§ 5 DDG, § 18 MStV) asks for one on most sites; a notice sent
   to a company also needs a sender it can answer.
2. **Jurisdiction.** The cases name companies in Russia, Iraq, Iran, Nigeria, Saudi Arabia, Qatar, the USA.
   Which law governs a claim, and does hosting in the US (AWS us-east-1) or the owner's residence decide it?
3. **What a notice may say.** Is the draft ("a satellite measured heat on N of M nights at a flare a public
   record lists under your name; tell us if that is wrong") safe as written? Must it name a responsible sender?
4. **Stale records.** The hand-check found 3 of 26 operators out of date. Is "the record of date X names Y",
   with the source and a correction path, enough when the record is wrong?
5. **The World Bank file.** May names and field names from it be quoted per site on a public, non-commercial
   page? The code republishes OGIM (CC BY 4.0) and only links and hashes the World Bank file; asking GFMR for
   the licence would settle it.
6. **"Told first" as a promise.** TRUST.md promises 72 hours. Keep, shorten, or drop for records that are
   already public elsewhere?
7. **Trade names and logos.** Names only, no logos. Is the use of company names in a ranking a risk under
   unfair-competition law where the publisher is not a competitor?
8. **Sanctioned parties.** Several operators are sanctioned entities. Does sending them a notice count as a
   dealing under EU or US sanctions?

## 8. UNCONFIRMED

- Where the World Bank's operator and field metadata comes from, and the licence of the flare-level file.
- GEM GOGET column names; NSTA and BSEE licence wording; EOG's licence for older annual files.
- National flare-out dates for Nigeria, Iraq, Iran and Russia from their primary texts.
- Flaring Monitor's current state; OGDC signatory names (logos only).
- Hand-check rows 2, 4, 11, 19, 25 rest on pages from 2020–2022; row 20's merger; all quotes there are agent-read.
