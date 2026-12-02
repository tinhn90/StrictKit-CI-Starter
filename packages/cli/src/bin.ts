#!/usr/bin/env node
import { runCli } from "./cli.js";

const code = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  stdout: process.stdout,
  stderr: process.stderr,
});
// exitCode (not exit()) lets async stdout pipes (macOS) drain before exit.
process.exitCode = code;
