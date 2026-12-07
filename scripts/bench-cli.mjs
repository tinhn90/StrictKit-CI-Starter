#!/usr/bin/env node
// Benchmark for `strictlykit validate` as used in CI (cold start, many files,
// large files). Not part of CI gating. Usage:
//   node scripts/bench-cli.mjs [--runs N] [--bin path] [--only name,...] [--json]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i === -1 ? fallback : args[i + 1];
};
const runs = Number(opt("--runs", "15"));
const bin = path.resolve(
  opt("--bin", path.join(root, "packages/cli/bin/strictlykit.js")),
);
const only = opt("--only", "")?.split(",").filter(Boolean) ?? [];
const fixtures = path.join(os.tmpdir(), "strictlykit-bench-v1");

function small(i) {
  return `{"id":${i},"name":"item-${i}","tags":["a","b"],"ok":true,"n":null}\n`;
}

function ensureFixtures() {
  const stamp = path.join(fixtures, ".done");
  if (fs.existsSync(stamp)) return;
  fs.rmSync(fixtures, { recursive: true, force: true });
  fs.mkdirSync(fixtures, { recursive: true });
  fs.writeFileSync(path.join(fixtures, "one.json"), small(0));
  for (const [dir, count] of [
    ["files1k", 1000],
    ["files10k", 10000],
  ]) {
    for (let d = 0; d < count / 100; d++) {
      const sub = path.join(fixtures, dir, `d${d}`);
      fs.mkdirSync(sub, { recursive: true });
      for (let f = 0; f < 100; f++) {
        fs.writeFileSync(path.join(sub, `f${f}.json`), small(d * 100 + f));
      }
    }
  }
  // ~9 MB valid JSON (stays under the 10 MiB default maxInputSize).
  const rows = [];
  let size = 2;
  for (let i = 0; size < 9 * 1024 * 1024; i++) {
    const row = `{"id":${i},"name":"row \\u00e9 ${i}","v":[1.5,-2e3,true,false,null],"o":{"k":"${"x".repeat(40)}"}}`;
    rows.push(row);
    size += row.length + 1;
  }
  const large = `[${rows.join(",")}]`;
  fs.mkdirSync(path.join(fixtures, "large"), { recursive: true });
  for (let i = 0; i < 3; i++) {
    fs.writeFileSync(path.join(fixtures, "large", `big${i}.json`), large);
  }
  fs.writeFileSync(stamp, "");
}

const scenarios = [
  { name: "help (node+module load)", argv: ["--help"] },
  { name: "1 small file", argv: ["validate", "one.json"] },
  { name: "1k small files (glob)", argv: ["validate", "files1k/**/*.json"] },
  { name: "10k small files (glob)", argv: ["validate", "files10k/**/*.json"] },
  {
    name: "10k small files --format github",
    argv: ["validate", "--format", "github", "files10k/**/*.json"],
  },
  { name: "3 x 9MB files", argv: ["validate", "large/*.json"] },
];

function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
  return { median: q(0.5), p95: q(0.95), min: s[0] };
}

ensureFixtures();
const results = [];
for (const sc of scenarios) {
  if (only.length > 0 && !only.some((o) => sc.name.includes(o))) continue;
  const samples = [];
  let code;
  for (let i = 0; i < runs + 1; i++) {
    const t = process.hrtime.bigint();
    const r = spawnSync(process.execPath, [bin, ...sc.argv], {
      cwd: fixtures,
      maxBuffer: 1 << 30,
      encoding: "buffer",
    });
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    code = r.status;
    if (i > 0) samples.push(ms); // first run is warm-up (page cache)
  }
  const st = stats(samples);
  results.push({ scenario: sc.name, exit: code, ...st });
  if (!args.includes("--json")) {
    console.log(
      `${sc.name.padEnd(34)} exit=${code} median=${st.median.toFixed(1)}ms p95=${st.p95.toFixed(1)}ms min=${st.min.toFixed(1)}ms`,
    );
  }
}
if (args.includes("--json")) console.log(JSON.stringify(results, null, 2));
