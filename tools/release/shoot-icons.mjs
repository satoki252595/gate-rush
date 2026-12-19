// R1 / R1.1: the home-screen icons, the favicon and the social card, rendered in-engine from the v3 game with every UI
// layer hidden, then cropped and scaled with ImageMagick.
//   node tools/release/shoot-icons.mjs [url=http://127.0.0.1:5191/?dbg=1] [outdir=public]
// (R1.1) The icon is a close camera behind the gunner's cart in the x99 corridor: the cart and the gunner large in the
// foreground, the gold arch with its x99 plate over them, blue bodies streaming through, the sky behind - bold shapes
// that still read at 60 px (the castle overview of R1 read as a blurry castle). The maskable icon is the same shot with
// a wider lens, so the subject sits inside the platform's circular safe zone (a circle of 80 % diameter) and the
// picture still fills the square. The social card: a later moment of a stage-1 run - the cart feeding an open gate and
// the blue flood in the courtyard, no squad in a lane - full-bleed on the left, the title on the right.
// Writes: icons/icon-512.png, icons/icon-192.png, icons/icon-maskable-512.png, icons/apple-touch-icon.png (180,
// opaque), icons/favicon.png (64), social-card.jpg (1200x630) and the raw frames under .scratch/icons/.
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
const HIDE = '#hud,#gauge,#hint,#tip,#labels,#bslot,#fx,.screen,#ghost,#target,#fchip,#rotate{display:none!important}';

const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
async function page(W, H, dpr) {
  const p = await (await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: dpr })).newPage();
  await p.goto(url); await p.evaluate(() => localStorage.clear()); await p.goto(url);
  await p.waitForFunction(() => window.__dbg && window.__dbg.ready);
  return p;
}
/** the icon shot: stage 1, both snows open, 9 s played without a FEVER pop, then the cart in the x99 corridor firing
 *  for 1.5 s (bodies streaming through its gate); the camera low behind the cart, looking at that gate */
async function iconShot(name, fov, ty) {
  const p = await page(512, 512, 2);
  await p.evaluate(() => {
    const d = window.__dbg, g = d.game;
    d.startStage(1, 1203, false);
    const s = g.ses.s;
    s.plug[0] = 0; s.plug[2] = 0;
    d.ff(9, 'nopop');
    s.cx = -4.3; s.tx = -4.3; g.ses.prevCx = -4.3; g.input.targetX = -4.3;
  });
  await p.mouse.move(256, 400); await p.mouse.down();
  await sleep(1500);
  await p.evaluate(([fov, ty]) => { const sc = window.__dbg.game.scene; sc.basePos.set(-4.3, 4.4, 13.5); sc.baseTgt.set(-4.3, ty, -1.2); sc.baseFov = fov; }, [fov, ty]);
  await p.addStyleTag({ content: HIDE });
  await sleep(900);
  const f = join(raw, name + '.png');
  await p.screenshot({ path: f });
  await p.context().close();
  return f;
}
const icon = await iconShot('icon-src', 32, 2.05);
const mask = await iconShot('icon-maskable-src', 47, 1.95);
// the social card's frame: stage 1 played by the plan (it pops FEVER) to a winning moment - the blue army past the
// gates and ahead of the red horde, the cart in an open gate's corridor, no squad standing or announced, no FEVER
let wide;
{
  const p = await page(480, 640, 3);
  await p.evaluate(() => { window.__dbg.startStage(1, 1203, false); window.__dbg.ff(36, 'plan'); });
  for (let k = 0; k < 120; k++) {
    const ok = await p.evaluate(() => { const v = window.__dbg.state().sim; const c = v.cannon.corridor; return v.blue > v.red.total * 0.6 && c >= 0 && v.corridors[c].plug === 0 && v.corridors.every((x) => !x.squad) && !v.fever.active; });
    if (ok) break;
    await p.evaluate(() => window.__dbg.ff(0.5, 'plan'));
  }
  await p.mouse.move(240, 500); await p.mouse.down();
  await sleep(1200);
  await p.addStyleTag({ content: HIDE });
  await sleep(600);
  wide = join(raw, 'card-src.png');
  await p.screenshot({ path: wide });
  await p.context().close();
}

const sq = join(raw, 'icon-square.png'), msq = join(raw, 'icon-maskable-square.png');
magick(icon, '-resize', '1024x1024', sq);
magick(mask, '-resize', '1024x1024', msq);
magick(sq, '-resize', '512x512', join(out, 'icons/icon-512.png'));
magick(sq, '-resize', '192x192', join(out, 'icons/icon-192.png'));
magick(sq, '-resize', '180x180', '-background', SKY, '-alpha', 'remove', '-alpha', 'off', join(out, 'icons/apple-touch-icon.png'));
magick(sq, '-resize', '64x64', join(out, 'icons/favicon.png'));
magick(msq, '-resize', '512x512', join(out, 'icons/icon-maskable-512.png'));
// a check picture: the maskable icon with the safe-zone circle drawn on it (not shipped)
magick(join(out, 'icons/icon-maskable-512.png'), '-fill', 'none', '-stroke', '#FF00FF', '-strokewidth', '3', '-draw', 'circle 256,256 256,51', join(raw, 'icon-maskable-safezone.png'));
// social card 1200x630: the play frame full-bleed on the left, the title and a line on the right, composed in the
// browser (its own Japanese font; no font files needed)
const cardHtml = join(raw, 'card.html');
const src = fs.readFileSync(wide).toString('base64');
fs.writeFileSync(cardHtml, `<!doctype html><meta charset="utf-8"><body style="margin:0;width:1200px;height:630px;overflow:hidden;background:linear-gradient(#79B6E6,#CFE6F8);font-family:'Hiragino Maru Gothic ProN','Arial Rounded MT Bold',sans-serif">
<div style="position:absolute;left:0;top:0;width:640px;height:630px;overflow:hidden"><img src="data:image/png;base64,${src}" style="position:absolute;left:-10px;top:-150px;width:660px"></div>
<div style="position:absolute;left:640px;top:0;width:10px;height:630px;background:linear-gradient(90deg,rgba(20,35,75,.25),rgba(20,35,75,0))"></div>
<div style="position:absolute;left:680px;top:150px;width:500px;color:#fff;-webkit-text-stroke:10px #14234B;paint-order:stroke fill;font-weight:900;font-size:86px;line-height:1.1">ゲート<br>ラッシュ</div>
<div style="position:absolute;left:684px;top:380px;width:500px;color:#14234B;font-weight:900;font-size:36px;line-height:1.45">ゲートで なかまを ふやして<br>ゆきの おしろを おとそう!</div>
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
