#!/usr/bin/env node
// Single-file esbuild bundle of dist/bin.js: one module to load at startup
// instead of resolving the cli, validator-json and core module graphs.
import "../dist/strictlykit.bundle.js";
