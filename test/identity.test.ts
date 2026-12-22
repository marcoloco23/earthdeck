// The product's name in one place, and the old name where changing it would break something:
// the command alias, the environment variables, and what the signed ledger already says.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dashboardPort, SERVER_NAME, SERVER_VERSION, USER_AGENT } from "../src/config.js";
import { KEY_NAME, ORIGIN } from "../src/ledger/checkpoint.js";
import { FINDING_EVENT_SCHEMA_ID } from "../src/ledger/jsonschema.js";
import { PREDICATE_TYPE } from "../src/ledger/schema.js";
import { buildServer } from "../src/index.js";
import { RULES } from "../src/watch/rules/index.js";

test("package, MCP server and User-Agent carry the same name and version; the old command still works", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.equal(pkg.name, "terrakeep");
  assert.equal(SERVER_NAME, pkg.name);
  assert.equal(SERVER_VERSION, pkg.version);
  assert.ok(USER_AGENT.startsWith(`${pkg.name}/${pkg.version} (+https://vitalearth.io`));
  assert.equal(pkg.bin.earthdeck, pkg.bin.terrakeep);
  assert.doesNotMatch(JSON.stringify([pkg.author, pkg.homepage]), /@|marc|sperzel/i);
});

test("the signed ledger's ids and the EARTHDECK_* variables keep the old name", (t) => {
  assert.equal(KEY_NAME, "earthdeck");
  assert.equal(ORIGIN, "earthdeck.dev/findings/v1");
  assert.equal(PREDICATE_TYPE, "https://earthdeck.dev/finding-event/v1");
  assert.equal(FINDING_EVENT_SCHEMA_ID, "https://earthdeck.dev/schema/finding-event.v1.json");
  const before = process.env.EARTHDECK_DASHBOARD_PORT;
  t.after(() => (before === undefined ? delete process.env.EARTHDECK_DASHBOARD_PORT : (process.env.EARTHDECK_DASHBOARD_PORT = before)));
  process.env.EARTHDECK_DASHBOARD_PORT = "5999";
  assert.equal(dashboardPort(), 5999);
});

test("README and docs/rules.md name every rule at its current version, and every tool", () => {
  const readme = readFileSync("README.md", "utf8");
  const rules = readFileSync("docs/rules.md", "utf8");
  for (const r of RULES.values()) {
    assert.ok(readme.includes(`| \`${r.name}\` | ${r.version} |`), `README: ${r.name} ${r.version}`);
    assert.ok(rules.includes(`\n## ${r.name} ${r.version}\n`), `docs/rules.md: ${r.name} ${r.version}`);
  }
  const names = Object.keys((buildServer() as unknown as { _registeredTools: Record<string, unknown> })._registeredTools);
  assert.ok(readme.includes(`## The ${names.length} tools`), `README: tool count is ${names.length}`);
  for (const n of names) assert.ok(readme.includes(`\`${n}\``), `README: ${n}`);
});
