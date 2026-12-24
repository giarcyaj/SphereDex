// Recompile the app's existing Rewards SVG into the installable Sphere icons.
// Run with Node, playwright-core and Chrome when the artwork, tiers or web manifest change:
//   node tools/render_sphere_icons.cjs
// Optional CHROME_PATH selects a locally installed Chromium binary.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const web = path.join(root, 'docs/app');
const android = path.join(root, 'app/src/main/res');
const ios = path.join(root, 'ios/SphereDex/SphereDex/Assets.xcassets');
const source = fs.readFileSync(path.join(root, 'src/paldeck.html'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(web, 'manifest.webmanifest'), 'utf8'));

// Only evaluate the palette and the pure vector renderer, never the rest of the app.
const app = vm.createContext({ _sphereSeq: 0 });
for (const re of [/var SPHERE_TIERS\s*=\s*\[[^\]]+\];/, /var SPHERE_ICON_KEYS\s*=\s*\[[^\]]+\];/,
  /function dailySphereRewards\(\)[\s\S]*?\n  \}/, /function sphereSVG\([^)]+\)[\s\S]*?\n  \}/]) {
  const match = source.match(re);
  if (!match) throw new Error('Missing Sphere source: ' + re);
  vm.runInContext(match[0], app);
}
const tiers = app.SPHERE_TIERS.concat(app.dailySphereRewards());
if (tiers.length !== app.SPHERE_ICON_KEYS.length) throw new Error('One icon per Sphere is required');

function write(dir, name, value) {
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, name), value);
}

// Chromium rasterises the SVG at each target resolution. Apple requires an opaque RGB icon.
async function raster(page, svg, px, mode = 'square') {
  const url = await page.evaluate(async ({svg, px, mode}) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext('2d', {alpha: mode === 'round' || mode === 'foreground'});
    if (mode !== 'foreground') {
      ctx.fillStyle = '#101725';
      if (mode === 'round') {
        ctx.beginPath();
        ctx.arc(px / 2, px / 2, px / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(0, 0, px, px);
      }
    }
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await image.decode();
    // Keep both tips inside the launcher safe area (66 of 108dp on Android, 80% on the web).
    const side = px * (mode === 'foreground' ? 0.63 : mode === 'maskable' ? 0.83 : 0.94);
    const offset = (px - side) / 2;
    ctx.drawImage(image, offset, offset, side, side);
    if (mode === 'apple') {
      // Canvas.toDataURL always adds an alpha channel, even on opaque canvases.
      document.body.style.margin = '0';
      canvas.style.display = 'block';
      document.body.replaceChildren(canvas);
      return null;
    }
    return canvas.toDataURL('image/png');
  }, {svg, px, mode});
  if (mode === 'apple') return page.screenshot({clip: {x: 0, y: 0, width: px, height: px}});
  return Buffer.from(url.split(',')[1], 'base64');
}

async function render(page, tier, index) {
  const key = app.SPHERE_ICON_KEYS[index];
  // A solid undercoat keeps the translucent highlight bright over the navy launcher.
  // Reuse the same S twice, with a dark keyline as in the small SphereDex header mark.
  const svg = app.sphereSVG(tier.c, 'launcher')
    .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
    .replace('</defs>', '</defs><circle cx="50" cy="50" r="33" fill="' + tier.c + '"/>')
    .replace(/<path d="M50 34 [^>]+\/>/, s => s
      .replace(/stroke="[^"]+"/, 'stroke="#101725" stroke-opacity="0.46"')
      .replace('stroke-width="4.5"', 'stroke-width="6.5"') + s);
  const webIcons = path.join(web, 'icons');
  const sizes = [[512, '', 'square'], [192, '-192', 'square'], [512, '-maskable', 'maskable']];
  for (const [size, suffix, mode] of sizes) {
    write(webIcons, key + suffix + '.png', await raster(page, svg, size, mode));
  }
  // Like the base manifest, inherit identity from start_url. Explicit relative IDs resolve
  // against the site's origin, which would incorrectly change /app/ into /.
  const themed = {...manifest, scope: '../', start_url: '../', theme_color: tier.c,
    icons: sizes.map(([size, suffix, mode]) => ({
      src: key + suffix + '.png', sizes: size + 'x' + size, type: 'image/png',
      purpose: mode === 'maskable' ? mode : 'any'
    }))};
  write(webIcons, key + '.webmanifest', JSON.stringify(themed, null, 2) + '\n');

  const appIcon = 'Sphere' + key[0].toUpperCase() + key.slice(1);
  const catalog = path.join(ios, appIcon + '.appiconset');
  const apple = await raster(page, svg, 1024, 'apple');
  if (apple[25] !== 2) throw new Error('Apple app icons must use RGB without alpha');
  write(catalog, 'appicon-1024.png', apple);
  write(catalog, 'Contents.json', fs.readFileSync(path.join(ios, 'AppIcon.appiconset/Contents.json')));

  const icon = 'ic_launcher_' + key;
  for (const [density, scale] of Object.entries({mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4})) {
    const dir = path.join(android, 'mipmap-' + density);
    write(dir, icon + '.png', await raster(page, svg, scale * 48));
    write(dir, icon + '_round.png', await raster(page, svg, scale * 48, 'round'));
    write(dir, icon + '_foreground.png', await raster(page, svg, scale * 108, 'foreground'));
  }
  const dir = path.join(android, 'mipmap-anydpi-v26');
  const adaptive = fs.readFileSync(path.join(dir, 'ic_launcher.xml'), 'utf8')
    .replace('ic_launcher_foreground', icon + '_foreground');
  write(dir, icon + '.xml', adaptive);
  write(dir, icon + '_round.xml', adaptive);
  console.log(appIcon, tier.c);
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {channel: 'chrome'});
  try {
    const page = await browser.newPage({viewport: {width: 1024, height: 1024}});
    for (const [idx, tier] of tiers.entries()) await render(page, tier, idx);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
