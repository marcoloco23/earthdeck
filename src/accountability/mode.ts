// The switch of the flaring record (docs/accountability.md): EARTHDECK_ACCOUNTABILITY, stack parameter
// `Accountability`.
//
//   off     nothing of the record is exported (the default, and what any other value means);
//   places  /flaring/ by country and site, with governments' own public pledges. No company is named or
//           ranked anywhere, and nothing may write a party into the ledger;
//   on      /flaring/ per operator, naming only operators the signed ledger names (told first).

export type AccountabilityMode = "off" | "places" | "on";

export function accountabilityMode(value: string | undefined = process.env.EARTHDECK_ACCOUNTABILITY): AccountabilityMode {
  return value === "on" || value === "places" ? value : "off";
}

/** Written into an owner preview of the record (`--accountability-preview`). The runner refuses to upload a directory that holds it. */
export const PREVIEW_MARKER = "OWNER-PREVIEW-DO-NOT-PUBLISH";
