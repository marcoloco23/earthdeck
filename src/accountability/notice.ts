// Notice drafts: the plain text an operator would be sent about a case, before it is named. A draft is a
// file in a private folder. Nothing in this repository sends it: the owner reads it, decides, and sends it by
// hand through the operator's own public channel (docs/accountability.md, "Sending a notice").
//
// A draft states only what the case's signed evidence and the cited records state: measured nights, the
// strongest reading, the survey's volume, the record that names the operator, the listed commitments. It
// never says why gas was burned, and it never addresses or names a person.

import { createHash } from "node:crypto";
import { NOTICE_PRIVATE_HOURS, NOTICE_PUBLIC_DAYS, type Finding } from "../ledger/schema.js";
import { SITE } from "../site.config.js";
import type { Attribution } from "./attribute.js";
import { ZRF, type Commitment } from "./commitments.js";
import { OGIM, WORLD_BANK } from "./operators.js";
import { siteRecord } from "./site.js";

export interface NoticeDraft {
  findingId: string;
  operator: string;
  text: string;
  /** SHA-256 of `text`: what a `notified` entry's proof carries when the draft is sent unchanged. */
  sha256: string;
}

const wrap = (s: string, width = 78): string =>
  s
    .split("\n")
    .map((line) => {
      const out: string[] = [];
      let cur = "";
      for (const w of line.split(" ")) {
        if (cur && cur.length + 1 + w.length > width) {
          out.push(cur);
          cur = w;
        } else cur = cur ? `${cur} ${w}` : w;
      }
      return [...out, cur].join("\n");
    })
    .join("\n");

export function noticeDraft(f: Finding, a: Attribution, commitments: readonly Commitment[], baseUrl: string = SITE.baseUrl): NoticeDraft {
  if (a.confidence !== "record" || !a.operator || !a.asset) throw new Error("a notice is drafted only for an attribution of confidence \"record\"");
  const s = siteRecord(f);
  if (!s?.perSite || !s.nights) throw new Error("a notice is drafted only for a case about one flare source with stored detections");
  const url = `${baseUrl.replace(/\/+$/, "")}/watch/case/${f.findingId}/`;
  const own = commitments.filter((c) => c.by === "operator");
  const n = s.nights;
  const lines = [
    `To: the operator of the flare listed as ${a.asset.name ?? a.asset.id} (${a.asset.country}), as named in a public record: ${a.operator}`,
    `From: ${SITE.name} (${baseUrl}), a public watch on open satellite data`,
    `Subject: Night-time heat recorded at a listed gas flare; your right of reply before you are named`,
    "",
    "What was measured",
    `- Place: ${f.aoi?.name ?? f.title}, ${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}.`,
    `- NASA's VIIRS sensors recorded night-time heat at this spot on ${n.d30.lit} of the ${n.d30.checked} nights checked in the 30 days to ${n.asOf}${n.d90.checked > n.d30.checked ? `, and on ${n.d90.lit} of the ${n.d90.checked} nights checked in the 90 days to that date` : ""}.`,
    ...(s.strongest ? [`- Strongest single reading: ${s.strongest.mw} MW${s.strongest.night ? ` on the night of ${s.strongest.night}` : ""}.`] : []),
    ...(s.survey ? [`- The Earth Observation Group's yearly flare survey lists a flare here with ${s.survey.bcm} billion cubic metres flared in ${s.survey.year}.`] : []),
    `- The case, its evidence and its signed record: ${url}`,
    "",
    "Why this reaches you",
    `- ${OGIM.title} (${OGIM.publisher}, ${OGIM.published}, ${OGIM.page}) lists flare ${a.asset.id}, ${a.distanceKm} km from the measured source, with the operator "${a.operator}".`,
    `- The World Bank's flare file of ${WORLD_BANK.published} (${WORLD_BANK.page}) names the same operator for that flare.`,
    "- These records name an operator, not owners, and can be out of date. If you do not operate this site, say so and it is corrected.",
    ...(own.length
      ? ["", "A public commitment listed under your name", ...own.map((c) => `- ${c.endorser} is listed as an endorser of "${c.title}" (${c.url}, read ${c.retrieved})${c.since ? `, endorsed ${c.since}` : ""}.`), `- That initiative ${ZRF.limits.replace(/^It /, "").replace(/[“”]/g, '"')}`]
      : []),
    "",
    "What this notice does not say",
    "- The satellites measure heat. They cannot tell routine flaring from safety or emergency flaring, and this notice does not say that any flaring was unlawful or that a commitment was broken.",
    "",
    "What happens next",
    `- The case is already public without your name. No earlier than ${NOTICE_PRIVATE_HOURS} hours after this notice was sent, the record above and the date of this notice are added to the case and to ${baseUrl.replace(/\/+$/, "")}/flaring/.`,
    `- Your reply is published word for word beside the case. Reply through the form on the case page (${url}), choosing "operator". Please do not include personal names or contact details: the reply is public.`,
    `- If no reply has arrived ${NOTICE_PUBLIC_DAYS} days after this notice, the case says so.`,
    "- A wrong record, a wrong place or a wrong number is corrected in the same public log; nothing is deleted.",
  ];
  const text = `${wrap(lines.join("\n"))}\n`;
  return { findingId: f.findingId, operator: a.operator, text, sha256: createHash("sha256").update(text).digest("hex") };
}
