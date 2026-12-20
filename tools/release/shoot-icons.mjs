// R1 / R1.1: the home-screen icons, the favicon and the social card, rendered in-engine from the v3 game with every UI
// layer hidden, then cropped and scaled with ImageMagick.
//   node tools/release/shoot-icons.mjs [url=http://127.0.0.1:5191/?dbg=1] [outdir=public]
// (R1.1) The icon is a close camera behind the gunner's cart in the x99 corridor: the cart and the gunner large in the
// foreground, the gold arch with its x99 plate over them, blue bodies streaming through, the sky behind - bold shapes
// that still read at 60 px (the castle overview of R1 read as a blurry castle). The maskable icon is the same shot with
// a wider lens, so the subject sits inside the platform's circular safe zone (a circle of 80 % diameter) and the
// picture still fills the square. The social card: a later moment of a stage-1 run - the cart feeding an open gate and
// the blue flood in the courtyard, no squad in a lane - full-bleed on the left, the title on the right.
// (R1.2) Shot at a 480 px wide page (the game's stage is at most 480 px wide: a wider page has page-coloured strips at
// its sides) at 3x, edge to edge; every size is scaled straight from that frame and saved as 8-bit RGB PNG - no palette,
// no dithering, no alpha. The icon's gunner is a little larger and nearer the centre than in R1.1; the maskable shot
// looks lower, so the whole cart with the gunner and the x99 plate sit inside the 80 % circle. The card is encoded at
// JPEG 92 without chroma subsampling, and the screenshot panel fades into the sky over its last 90 px (its hard edge
// with a 10 px shadow read as a seam).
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
async function iconShot(name, fov, ty, px = -4.3, tx = -4.3) {
  const p = await page(480, 480, 3);
  await p.evaluate(() => {
    const d = window.__dbg, g = d.game;
    d.startStage(1, 1203, false);
    const s = g.ses.s;
    s.plug[0] = 0; s.plug[2] = 0;
    d.ff(9, 'nopop');
    s.cx = -4.3; s.tx = -4.3; g.ses.prevCx = -4.3; g.input.targetX = -4.3;
  });
  await p.mouse.move(240, 380); await p.mouse.down();
  await sleep(1500);
  await p.evaluate(([fov, ty, px, tx]) => { const sc = window.__dbg.game.scene; sc.basePos.set(px, 4.4, 13.5); sc.baseTgt.set(tx, ty, -1.2); sc.baseFov = fov; }, [fov, ty, px, tx]);
  await p.addStyleTag({ content: HIDE });
  await sleep(900);
  const f = join(raw, name + '.png');
  await p.screenshot({ path: f });
  await p.context().close();
  return f;
}
const icon = await iconShot('icon-src', 30, 1.2);
// (the maskable camera stands a little to the right and looks a little left: the cart stays centred and the parapet's
// blue rail in front of it runs at a slight slant instead of along one pixel row)
const mask = await iconShot('icon-maskable-src', 47, -1.0, -3.8, -4.9);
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

// every size straight from the 1440 px frame: Lanczos, 8-bit RGB (colour type 2), no palette, no dithering, no alpha
const png = (src, n, f) => magick(src, '-filter', 'Lanczos', '-resize', `${n}x${n}!`, '-background', SKY, '-alpha', 'remove', '-alpha', 'off', '-depth', '8', '-strip', '-define', 'png:color-type=2', 'PNG24:' + join(out, f));
png(icon, 512, 'icons/icon-512.png');
png(icon, 192, 'icons/icon-192.png');
png(icon, 180, 'icons/apple-touch-icon.png');
png(icon, 64, 'icons/favicon.png');
png(mask, 512, 'icons/icon-maskable-512.png');
// a check picture: the maskable icon with the safe-zone circle drawn on it (not shipped)
magick(join(out, 'icons/icon-maskable-512.png'), '-fill', 'none', '-stroke', '#FF00FF', '-strokewidth', '3', '-draw', 'circle 256,256 256,51', join(raw, 'icon-maskable-safezone.png'));
// social card 1200x630: the play frame full-bleed on the left, the title and a line on the right, composed in the
// browser (its own Japanese font; no font files needed)
const cardHtml = join(raw, 'card.html');
const src = fs.readFileSync(wide).toString('base64');
fs.writeFileSync(cardHtml, `<!doctype html><meta charset="utf-8"><body style="margin:0;width:1200px;height:630px;overflow:hidden;background:linear-gradient(#79B6E6,#CFE6F8);font-family:'Hiragino Maru Gothic ProN','Arial Rounded MT Bold',sans-serif">
<div style="position:absolute;left:0;top:0;width:660px;height:630px;overflow:hidden;-webkit-mask-image:linear-gradient(90deg,#000 0,#000 86%,transparent 100%);mask-image:linear-gradient(90deg,#000 0,#000 86%,transparent 100%)"><img src="data:image/png;base64,${src}" style="position:absolute;left:-10px;top:-150px;width:660px"></div>
<div style="position:absolute;left:680px;top:150px;width:500px;color:#fff;-webkit-text-stroke:10px #14234B;paint-order:stroke fill;font-weight:900;font-size:86px;line-height:1.1">ゲート<br>ラッシュ</div>
<div style="position:absolute;left:684px;top:380px;width:500px;color:#14234B;font-weight:900;font-size:36px;line-height:1.45">ゲートで なかまを ふやして<br>ゆきの おしろを おとそう!</div>
</body>`);
{
  const p = await (await b.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })).newPage();
  await p.goto('file://' + fs.realpathSync(cardHtml));
  await sleep(300);
  await p.screenshot({ path: join(raw, 'social-card.png') });
  await p.context().close();
  magick(join(raw, 'social-card.png'), '-alpha', 'off', '-strip', '-sampling-factor', '4:4:4', '-quality', '92', join(out, 'social-card.jpg'));
}
await b.close();
for (const f of ['icons/icon-512.png', 'icons/icon-192.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon.png', 'social-card.jpg']) {
  console.log(f, magick(join(out, f), '-format', '%wx%h %[channels] %[type] depth %z', 'info:').toString());
}
