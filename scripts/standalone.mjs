// Bundle the same offline client, including fonts and skinned models, for file:// play.
import { build } from 'vite';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

process.env.VITE_SERVER_URL = '';
const { output } = await build({
  build: {
    write: false,
    assetsInlineLimit: 1024 * 1024,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const entry = output.find(asset => asset.type === 'chunk' && asset.isEntry);
const css = output.find(asset => asset.fileName.endsWith('.css'));
const dir = 'public/models/heroes';
const { heroes } = JSON.parse(await readFile(dir + '/manifest.json', 'utf8'));
const models = {};
for (const id of heroes) {
  models[id] = 'data:model/gltf-binary;base64,' + await readFile(dir + '/' + id + '.glb', 'base64');
}
const icon = await readFile('public/favicon.png', 'base64');
const html = (await readFile('index.html', 'utf8'))
  .replace(/\s*<link rel="(manifest|apple-touch-icon)"[^>]*>/g, '')
  .replace('./favicon.png', 'data:image/png;base64,' + icon)
  .replace('</head>', () => '<style>' + css.source + '</style></head>')
  .replace('<script type="module" src="/src/main.ts"></script>', () =>
    '<script type="application/json" id="hero-assets">' + JSON.stringify(models) + '</script>' +
    '<script type="module">' + entry.code.replace(/<\/script/gi, '<\\/script') + '</script>');
await mkdir('dist', { recursive: true });
await writeFile('dist/Riftball.html', html);
console.log('dist/Riftball.html', heroes.length, 'heroes');
