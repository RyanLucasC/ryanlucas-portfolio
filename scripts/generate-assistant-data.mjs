// Gera src/lib/resume-data.generated.mjs com os dois currículos como módulo JS.
// A Pages Function não importa JSON direto: o esbuild do build do Cloudflare Pages
// pode ser antigo e não aceitar `import ... with { type: 'json' }`.
import { readFileSync, writeFileSync } from 'node:fs';

const read = (file) => JSON.parse(readFileSync(new URL(`../src/data/${file}`, import.meta.url), 'utf8'));
const pt = read('resume.json');
const en = read('resume.en.json');

const out = new URL('../src/lib/resume-data.generated.mjs', import.meta.url);
writeFileSync(
  out,
  `// Arquivo gerado por scripts/generate-assistant-data.mjs. Não edite: mude src/data/*.json.\n` +
    `export const pt = ${JSON.stringify(pt)};\n` +
    `export const en = ${JSON.stringify(en)};\n`,
);
console.log('assistant data: src/lib/resume-data.generated.mjs');
