// Bundles src/main.js (three + rapier3d-compat + app) into one IIFE and inlines it into a single self-contained HTML.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = path.join(root, process.argv[2] || 'aureum.html');

const result = await build({
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  target: ['chrome100', 'safari15', 'firefox100'],
  write: false,
  legalComments: 'none',
  logOverride: { 'ignored-bare-import': 'silent' },
});
const js = result.outputFiles[0].text;
const tpl = await readFile(path.join(root, 'src/index.template.html'), 'utf8');
if (!tpl.includes('/*__BUNDLE__*/')) throw new Error('template placeholder missing');
// protect against </script> sequences inside the bundle
const safe = js.replace(/<\/script/gi, '<\\/script');
const html = tpl.replace('/*__BUNDLE__*/', () => safe);
await writeFile(outFile, html, 'utf8');
console.log(`built ${path.basename(outFile)} — bundle ${(js.length / 1048576).toFixed(2)} MB, html ${(html.length / 1048576).toFixed(2)} MB`);