#!/usr/bin/env node
// Bundles what `observatory serve` runs of the app's own rules into a file
// each, which src-tauri/build.rs puts in the binary: the lead rules
// (src/headless/leads.ts, dist-leads/leads.mjs) and the count on the iPhone
// app's icon (src/headless/icon.ts, dist-leads/icon.mjs).
// The same sources as the app's, with Tauri and React's hooks swapped for
// src/headless/'s. Part of `npm run build`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const headless = (f) => join(root, 'src/headless', f);

async function build(entry) {
  const bundle = await rolldown({
    input: headless(entry),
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

export const buildLeads = () => build('main.ts');
export const buildIcon = () => build('icon.ts');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(join(root, 'dist-leads'), { recursive: true });
  for (const [name, make] of [['leads.mjs', buildLeads], ['icon.mjs', buildIcon]]) {
    const code = await make();
    writeFileSync(join(root, 'dist-leads', name), code);
    console.log(`dist-leads/${name}  ${(code.length / 1024).toFixed(0)} kB`);
  }
}
