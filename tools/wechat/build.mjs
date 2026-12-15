import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { packModels } from './models/pack.mjs';
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const root = 'miniprogram';
packModels(root);
fs.mkdirSync(root + '/kernels', { recursive: true });
for (const variant of ['scalar', 'simd']) {
  const bytes = Buffer.from(
    fs.readFileSync('tools/wechat/models/runtime/' + variant + '.base64', 'utf8'),
    'base64',
  );
  const mod = new WebAssembly.Module(bytes);
  if (WebAssembly.Module.imports(mod).length) throw Error('Unexpected WASM dependency');
  fs.writeFileSync(root + '/kernels/' + variant + '.wasm', bytes);
}
await build({
  absWorkingDir: process.cwd(),
  entryPoints: [root + '/entry.js'],
  outfile: root + '/engine.js',
  bundle: true,
  platform: 'neutral',
  format: 'cjs',
  target: 'es2018',
  define: { 'crypto.randomUUID': 'logId' },
  banner: {
    js: `let serial=0;function logId(){return 'wx-'+Date.now().toString(36)+'-'+(++serial)+'-'+Math.random().toString(36).slice(2)}`,
  },
  legalComments: 'none',
  minify: true,
});
const shards = Object.fromEntries(
  fs
    .readdirSync('js/data')
    .filter((f) => f.endsWith('.json'))
    .map((f) => [f.slice(0, -5), JSON.parse(fs.readFileSync('js/data/' + f))]),
);
fs.writeFileSync(root + '/shards.js', 'module.exports=' + JSON.stringify(shards) + ';\n');
import sharp from 'sharp';
import { pixel, character } from '../../js/ui/pixels.js';
import { base } from '../../js/core/atlas-map.js';
const artDir = root + '/art';
fs.mkdirSync(artDir, { recursive: true });
const icon = (name, svg) =>
  sharp(
    Buffer.from(
      svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replaceAll('currentColor', '#1b2234'),
    ),
    { density: 288 },
  )
    .png()
    .toFile(artDir + '/' + name + '.png');
for (const [id] of base) {
  const svg = character(id, 0);
  if (svg) await icon(id, svg);
}
for (let i = 0; i < 12; i++) await icon('kit' + i, pixel(i));
const nav = fs.readFileSync('index.html', 'utf8').split('<nav class="tabbar"')[1].split('</nav>')[0];
for (const [, id, svg] of nav.matchAll(/data-page="(\w+)"[^>]*>\s*(<svg[\s\S]*?<\/svg>)/g))
  await icon('tab-' + id, svg);

if (process.env.WX_PREVIEW_DIR) {
  const dest = process.env.WX_PREVIEW_DIR;
  const appid = process.env.WX_APP_ID || process.env.WX_TEST_ID;
  if (!/^wx[a-f0-9]{16}$/.test(appid || '')) throw Error('Set WX_APP_ID for the local preview');
  fs.cpSync(root, dest, {
    recursive: true,
    filter: (s) =>
      !s.endsWith('entry.js') &&
      !s.endsWith('project.config.json') &&
      !s.endsWith('project.private.config.json'),
  });
  const cfg = JSON.parse(fs.readFileSync(root + '/project.config.json'));
  cfg.appid = appid;
  fs.writeFileSync(dest + '/project.config.json', JSON.stringify(cfg, null, 2));
}
