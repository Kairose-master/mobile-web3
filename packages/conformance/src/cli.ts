#!/usr/bin/env node
import { parseArgs } from "node:util";
import { runConformanceSuite, type ConformanceLevel, type ConformanceReport } from "./runner.js";
import { runSelfTest } from "./self-test.js";

const USAGE = `Usage:
  mobile-web3-conformance <url> [options]
  mobile-web3-conformance --self-test [--level 1|2] [--json]

Options:
  --level 1|2              Highest level to check (default: the level in the manifest, up to 2)
  --user <userId>          Funded test user (default: user-demo)
  --amount <minor units>   Points per conversion (default: 100 whole points)
  --header "Name: value"   Header to send with every request; repeatable
  --self-test              Check the built-in reference server
  --json                   Print the report as JSON
  --help                   Show this help

The suite runs real conversions signed with a public test key. Use a test environment.
Exit codes: 0 no check failed, 1 a check failed, 2 invalid usage.`;

class UsageError extends Error {}

function parseCli(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      // Some pnpm versions pass their own "--" separator through.
      args: argv.filter((arg) => arg !== "--"),
      allowPositionals: true,
      options: {
        level: { type: "string" },
        user: { type: "string" },
        amount: { type: "string" },
        header: { type: "string", multiple: true },
        "self-test": { type: "boolean" },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true as const };

  if (values.level !== undefined && values.level !== "1" && values.level !== "2") {
    throw new UsageError("--level must be 1 or 2");
  }
  const level = values.level === undefined ? undefined : (Number(values.level) as ConformanceLevel);
  const common = { help: false as const, json: values.json ?? false, ...(level && { level }) };

  if (values["self-test"]) {
    if (positionals.length > 0 || values.user || values.amount || values.header) {
      throw new UsageError("--self-test only accepts --level and --json");
    }
    return { ...common, selfTest: true as const };
  }

  const [baseUrl] = positionals;
  if (baseUrl === undefined || positionals.length > 1) throw new UsageError("Provide one partner URL or --self-test");
  if (!URL.canParse(baseUrl) || !/^https?:$/.test(new URL(baseUrl).protocol)) {
    throw new UsageError(`Not an HTTP URL: ${baseUrl}`);
  }
  if (values.amount !== undefined && !/^[1-9][0-9]{0,77}$/.test(values.amount)) {
    throw new UsageError("--amount must be a positive integer");
  }
  const headers = (values.header ?? []).map((header) => {
    const [, name, value] = /^([^\s:]+):\s*(.*)$/.exec(header) ?? [];
    if (name === undefined || value === undefined) throw new UsageError('--header must look like "Name: value"');
    return [name, value];
  });
  return {
    ...common,
    selfTest: false as const,
    baseUrl,
    headers: Object.fromEntries(headers) as Record<string, string>,
    ...(values.user !== undefined && { userId: values.user }),
    ...(values.amount !== undefined && { amountIn: values.amount }),
  };
}

function printReport(report: ConformanceReport): void {
  console.log(`Mobile-Web3 App2App v1 conformance, level ${report.level}`);
  console.log(`${report.partnerId ?? "Unknown partner"} at ${report.baseUrl}\n`);
  for (const { status, level, id, title, detail } of report.results) {
    const label = { passed: "PASS", failed: "FAIL", skipped: "SKIP" }[status];
    console.log(`${label}  L${level}  ${id}: ${title}`);
    if (detail) console.log(`          ${detail}`);
  }
  console.log(`\n${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped`);
}

async function main(argv: string[]): Promise<number> {
  const options = parseCli(argv);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const { help: _help, json, selfTest, ...rest } = options;
  const report = "baseUrl" in rest ? await runConformanceSuite(rest) : await runSelfTest(rest);
  if (json) console.log(JSON.stringify(report, null, 2));
  else printReport(report);
  return report.failed === 0 ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`${error.message}\n\n${USAGE}`);
    process.exitCode = 2;
  } else {
    console.error(error);
    process.exitCode = 1;
  }
}
