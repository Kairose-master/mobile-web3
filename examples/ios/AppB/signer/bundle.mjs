// Usage: node bundle.mjs <output.js> <licenses.txt>
// Bundles entry.ts with the repository's esbuild and collects the license of every bundled package.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const [outfile, licenseFile] = process.argv.slice(2).map((path) => resolve(path));
if (!outfile || !licenseFile) throw new Error("Usage: node bundle.mjs <output.js> <licenses.txt>");

// esbuild is a dependency of tsx, so pnpm does not link it at the root.
const { build } = createRequire(realpathSync(join(root, "node_modules/tsx/package.json")))("esbuild");
const { metafile } = await build({
  absWorkingDir: root,
  entryPoints: [join(here, "entry.ts")],
  outfile,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "safari17",
  minify: true,
  legalComments: "inline",
  metafile: true,
  logLevel: "warning",
});

const packages = new Map();
for (const [input, { bytesInOutput }] of Object.entries(Object.values(metafile.outputs)[0].inputs)) {
  const match = bytesInOutput > 0 && input.match(/^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//);
  if (match) packages.set(match[2], resolve(root, match[1]));
}

const sections = [...packages].sort(([a], [b]) => a.localeCompare(b)).map(([name, dir]) => {
  const { version, license } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  if (license !== "MIT") throw new Error(`${name} is licensed ${license}; review it before bundling`);
  const file = ["LICENSE", "LICENSE.md", "license"].map((f) => join(dir, f)).find(existsSync);
  if (!file) throw new Error(`${name} has no license file`);
  return `${name} ${version} (${license})\n\n${readFileSync(file, "utf8").trim()}\n`;
});
const rule = `\n${"=".repeat(72)}\n\n`;
writeFileSync(licenseFile, `Open-source packages bundled in MW3 Wallet's signer.js\n${rule}${sections.join(rule)}`);
console.log(`Bundled: ${[...packages.keys()].sort().join(", ")}`);
