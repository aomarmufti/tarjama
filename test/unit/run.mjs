// Bundles the TS unit tests with esbuild and runs them with node:test.
import * as esbuild from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
const files = fs.readdirSync('test/unit').filter((f) => f.endsWith('.test.ts'));
fs.rmSync('.test-build', { recursive: true, force: true });
await esbuild.build({ entryPoints: files.map((f) => `test/unit/${f}`), outdir: '.test-build', bundle: true, platform: 'node', format: 'esm', outExtension: { '.js': '.mjs' }, logLevel: 'error' });
const r = spawnSync(process.execPath, ['--test', ...fs.readdirSync('.test-build').map((f) => `.test-build/${f}`)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
