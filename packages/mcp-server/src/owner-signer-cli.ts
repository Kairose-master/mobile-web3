#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { runOwnerSigner } from "./owner-signer.js";

/** Standalone owner-side signer. Run it yourself, outside the MCP host; it is the only process that reads the private key. */
process.exitCode = await runOwnerSigner(process.argv.slice(2), {
  stdout: (s) => { process.stdout.write(s); },
  stderr: (s) => { process.stderr.write(s); },
  readStdin: () => {
    if (process.stdin.isTTY) process.stderr.write("Paste the quote JSON, then press Ctrl-D:\n");
    return readFileSync(0, "utf8");
  },
});
