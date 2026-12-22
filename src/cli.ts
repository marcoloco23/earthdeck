#!/usr/bin/env node
import { runMcp } from "./index.js";
import { startDashboard } from "./dashboard/server.js";
import { dashboardPort } from "./config.js";

const fail = (err: unknown): void => {
  process.stderr.write((err instanceof Error ? (err.stack ?? err.message) : String(err)) + "\n");
  process.exit(1);
};

function main(): void {
  const cmd = process.argv[2];

  if (cmd === "dashboard") {
    // Optional explicit port: `earthdeck dashboard 5005`
    const portArg = process.argv[3];
    const port = portArg ? Number.parseInt(portArg, 10) : dashboardPort();
    startDashboard(Number.isFinite(port) ? port : dashboardPort());
    return;
  }

  if (cmd === "demo") {
    // Lazy import so the plain MCP path stays lean.
    void import("./demo.js").then((m) => m.runDemo()).catch(fail);
    return;
  }

  if (cmd === "watch" && process.argv[3] === "export") {
    void import("./watch/export.js").then((m) => m.runExportCli(process.argv.slice(4))).catch(fail);
    return;
  }

  if (cmd === "watch") {
    void import("./watch/run.js").then((m) => m.runWatch(process.argv.slice(3))).catch(fail);
    return;
  }

  if (cmd === "discover") {
    void import("./watch/discover.js").then((m) => m.runDiscoverCli(process.argv.slice(3))).catch(fail);
    return;
  }

  if (cmd === "analyst") {
    void import("./analyst/cli.js").then((m) => m.runAnalystCli(process.argv.slice(3))).catch(fail);
    return;
  }

  if (cmd === "corrections") {
    void import("./corrections/cli.js").then((m) => m.runCorrectionsCli(process.argv.slice(3))).catch(fail);
    return;
  }

  if (cmd === "recheck") {
    void import("./recheck/cli.js").then((m) => m.runRecheckCli(process.argv.slice(3))).catch(fail);
    return;
  }

  if (cmd === "reproduce") {
    void import("./reproduce/cli.js").then((m) => m.runReproduceCli(process.argv.slice(3))).catch(fail);
    return;
  }

  if (cmd === "ledger") {
    void import("./ledger/cli.js").then((m) => m.runLedgerCli(process.argv.slice(3))).catch(fail);
    return;
  }

  if (cmd === "backtest") {
    void import("./backtest/cli.js").then((m) => m.runBacktestCli(process.argv.slice(3))).catch(fail);
    return;
  }

  if (cmd === "doctor") {
    void import("./doctor.js").then((m) => m.runDoctor()).catch(fail);
    return;
  }

  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    process.stdout.write(
      [
        "earthdeck — the Earth-system data layer: MCP server + live dashboard",
        "",
        "Usage:",
        "  earthdeck              start the MCP server on stdio (for Claude Code/Desktop)",
        "  earthdeck demo         ★ zero-key demo: dashboard + live planet data, one command",
        "  earthdeck doctor       check your setup (env keys + data-source reachability)",
        "  earthdeck dashboard    start the dashboard server (default :5005)",
        "  earthdeck dashboard <port>",
        "  earthdeck watch --once    sweep the watchlists once, write findings to the ledger",
        "  earthdeck watch --once --dry-run [--watchlist <file|dir>] [--max N] [--rules a,b]",
        "  earthdeck watch --once [--shard i/n] [--time-budget SEC]  one shard, stop before the budget",
        "  earthdeck discover --out watchlists/generated [--max-per-list N] [--only a,b]  generate watchlists from data",
        "  earthdeck analyst --once  narrate + review (two models) + publish confirmed findings",
        "  earthdeck analyst --once --dry-run [--max N] [--model-narrator id] [--model-reviewer id]",
        "  earthdeck watch export --out <dir> [--base-url URL]  write the public static site",
        "  earthdeck corrections apply <file.json> --reviewer <handle> [--dry-run]  retract / supersede / expire / renarrate, signed",
        "  earthdeck recheck --published [--confirmed] [--status s] [--rule x] [--dry-run]  re-run today's confirmation on old cases (reports only)",
        "  earthdeck reproduce <case.json|url|id>  re-fetch what a case's evidence cites and compare",
        "  earthdeck backtest --all | --event <file.json>  replay the rules over documented past events (backtest/)",
        "  earthdeck ledger verify   re-derive the findings ledger and check its checkpoint",
        "  earthdeck ledger verify --remote <base-url>  the same check on a published site, as a stranger",
        "  earthdeck ledger show [id] list findings (or one finding with its events)",
        "  earthdeck ledger seed     write demo findings into an EMPTY ledger (for the Watch tab)",
        "",
        "Env (all optional): CDSE_CLIENT_ID, CDSE_CLIENT_SECRET, FIRMS_MAP_KEY,",
        "                    EARTHDECK_DASHBOARD_URL, EARTHDECK_DASHBOARD_PORT, EARTHDECK_STAC_URL,",
        "                    EARTHDECK_LEDGER_DIR (data/ledger), EARTHDECK_LEDGER_KEY (base64 Ed25519 seed),",
        "                    ANTHROPIC_API_KEY (earthdeck analyst's reviewer; or EARTHDECK_REVIEW_PROVIDER =",
        "                    gemini | openrouter | groq with GEMINI_API_KEY / OPENROUTER_API_KEY / GROQ_API_KEY)",
        "",
      ].join("\n"),
    );
    return;
  }

  void runMcp().catch(fail);
}

main();
