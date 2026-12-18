// R1: the home-screen icons, the favicon and the social card, drawn from the v3 picture (the castle and its three
// gates, rendered in-engine). Renders the world with every UI layer hidden, then crops and scales with ImageMagick.
//   node tools/release/shoot-icons.mjs [url=http://127.0.0.1:5191/?dbg=1] [outdir=public]
// Writes: icons/icon-512.png, icons/icon-192.png, icons/icon-maskable-512.png (subject inside the 80% safe zone),
// icons/apple-touch-icon.png (180, opaque), icons/favicon.png (64), social-card.jpg (1200x630) and the raw frames
// under .scratch/icons/.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';

const url = process.argv[2] || 'http://127.0.0.1:5191/?dbg=1';
const out = process.argv[3] || 'public';
const raw = '.scratch/icons';
fs.mkdirSync(raw, { recursive: true });
fs.mkdirSync(join(out, 'icons'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const magick = (...a) => execFileSync('magick', a, { stdio: ['ignore', 'pipe', 'pipe'] });
const SKY = '#79B6E6';

const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
async function frame(name, W, H, dpr, setup) {
  const p = await (await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: dpr })).newPage();
  await p.goto(url); await p.evaluate(() => localStorage.clear()); await p.goto(url);
  await p.waitForFunction(() => window.__dbg && window.__dbg.ready);
  await setup(p);
  await p.addStyleTag({ content: '#hud,#gauge,#hint,#tip,#labels,#bslot,#fx,.screen,#ghost,#target,#fchip,#rotate{display:none!important}' });
  await sleep(1200);
  const f = join(raw, name + '.png');
  await p.screenshot({ path: f });
  await p.context().close();
  return f;
}
// the icon: stage 1, before the first touch (the castle, the red horde, the three gates, the cart and the crew)
const tall = await frame('icon-src', 390, 560, 4, async (p) => { await p.evaluate(() => window.__dbg.startStage(1, 1203, true)); await sleep(800); });
// the social card: a wider window of the same stage after a few seconds of play (bodies on the field)
const wide = await frame('card-src', 480, 640, 3, async (p) => { await p.evaluate(() => { window.__dbg.startStage(1, 1203, false); window.__dbg.ff(14, 'plan'); }); await sleep(600); });

// icon crop: the castle top to just under the gate plates, square, from the 4x frame (390x560 -> 1560x2240)
magick(tall, '-crop', '1240x1240+160+120', '+repage', join(raw, 'icon-square.png'));
magick(join(raw, 'icon-square.png'), '-resize', '512x512', join(out, 'icons/icon-512.png'));
magick(join(raw, 'icon-square.png'), '-resize', '192x192', join(out, 'icons/icon-192.png'));
magick(join(raw, 'icon-square.png'), '-resize', '180x180', '-background', SKY, '-alpha', 'remove', '-alpha', 'off', join(out, 'icons/apple-touch-icon.png'));
magick(join(raw, 'icon-square.png'), '-resize', '64x64', join(out, 'icons/favicon.png'));
// maskable: the picture at 80% inside a sky-coloured square (the platform's mask may cut anything outside the centre 80%)
magick(join(raw, 'icon-square.png'), '-resize', '410x410', '-background', SKY, '-gravity', 'center', '-extent', '512x512', join(out, 'icons/icon-maskable-512.png'));
// social card 1200x630: the play frame on the left, the title and a line on the right, composed in the browser (its
// own Japanese font; no font files needed)
const cardHtml = join(raw, 'card.html');
const src = fs.readFileSync(wide).toString('base64');
fs.writeFileSync(cardHtml, `<!doctype html><meta charset="utf-8"><body style="margin:0;width:1200px;height:630px;overflow:hidden;background:linear-gradient(#79B6E6,#CFE6F8);font-family:'Hiragino Maru Gothic ProN','Arial Rounded MT Bold',sans-serif">
<img src="data:image/png;base64,${src}" style="position:absolute;left:40px;top:-60px;width:560px">
<div style="position:absolute;left:630px;top:150px;width:540px;color:#fff;-webkit-text-stroke:10px #14234B;paint-order:stroke fill;font-weight:900;font-size:86px;line-height:1.1">ゲート<br>ラッシュ</div>
<div style="position:absolute;left:634px;top:380px;width:530px;color:#14234B;font-weight:900;font-size:36px;line-height:1.45">ゲートで なかまを ふやして<br>ゆきの おしろを おとそう!</div>
</body>`);
{
  const p = await (await b.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })).newPage();
  await p.goto('file://' + fs.realpathSync(cardHtml));
  await sleep(300);
  await p.screenshot({ path: join(out, 'social-card.jpg'), type: 'jpeg', quality: 86 });
  await p.context().close();
}
await b.close();
// small files: the icons as 256-colour PNGs (no metadata), the card as a JPEG
for (const f of ['icons/icon-512.png', 'icons/icon-192.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon.png']) {
  magick(join(out, f), '-strip', '-dither', 'FloydSteinberg', '-colors', '256', 'PNG8:' + join(out, f));
}
for (const f of ['icons/icon-512.png', 'icons/icon-192.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon.png', 'social-card.jpg']) {
  console.log(f, magick(join(out, f), '-format', '%wx%h %[channels]', 'info:').toString());
}
