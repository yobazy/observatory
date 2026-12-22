#!/usr/bin/env node
// Bundles the lead rules for `observatory serve` (src/headless/leads.ts) into
// one file, dist-leads/leads.mjs, which src-tauri/build.rs puts in the binary.
// The same sources as the app's, with Tauri and React's hooks swapped for
// src/headless/'s. Part of `npm run build`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const headless = (f) => join(root, 'src/headless', f);

export async function buildLeads() {
  const bundle = await rolldown({
    input: headless('leads.ts'),
    platform: 'node',
    logLevel: 'warn',
    resolve: { alias: { react: headless('react.mjs'), 'real-react': join(root, 'node_modules/react/index.js') } },
    plugins: [{ name: 'tauri', resolveId: (id) => (id.startsWith('@tauri-apps/') ? headless('tauri.ts') : null) }],
    moduleTypes: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.woff2': 'empty' },
    transform: { define: { 'import.meta.env.DEV': 'false', 'import.meta.env.MODE': '"leads"', 'process.env.NODE_ENV': '"production"' } },
  });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false, minify: true });
  return output[0].code;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const code = await buildLeads();
  mkdirSync(join(root, 'dist-leads'), { recursive: true });
  writeFileSync(join(root, 'dist-leads/leads.mjs'), code);
  console.log(`dist-leads/leads.mjs  ${(code.length / 1024).toFixed(0)} kB`);
}
