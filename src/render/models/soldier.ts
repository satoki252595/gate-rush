// Low-poly soldier geometries (GDD 13.1). Units are SIM/display units at scale 1, origin = between the feet.
// Blue soldiers face -Z (they run up-field, away from the camera); red ones face +Z (towards the fort).
// The camera looks down 64 deg, so what reads is the TOP of each unit: blue = blue head with a white knit-cap
// brim ring + pom-pom (helmet tier: steel dome + spike; knight: gold crown), red = red head with two cream
// horns. Faces sit high on the head (looking up at the camera). C8: blue soldiers glance BACK at the player
// (face toward +Z) so the two big eyes read from the camera; they still travel up-field.
import * as THREE from 'three';
import { PAL } from '../palette';
import { hull, merge, onSphere, paint, paintBy, triCount, xf, type Col } from '../geom';

export type SoldierKind = 'blue' | 'helmet' | 'gold' | 'red';

/** Anything the instanced crowd can draw: a painted toon geometry and its outline hull. */
export interface InstModel {
  geo: THREE.BufferGeometry;
  hull: THREE.BufferGeometry;
  tris: number;
  hullTris: number;
  /** footprint width (blob shadow radius = 0.6 x width) */
  width: number;
}

export interface SoldierModel extends InstModel { kind: SoldierKind }

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function lathe(pts: [number, number][], seg: number): THREE.BufferGeometry {
  return new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
}

/** eye = white disc + pupil disc, placed on a head sphere along `dir` */
function eye(head: THREE.Vector3, r: number, dir: THREE.Vector3, size: number, look: THREE.Vector3): THREE.BufferGeometry[] {
  const w = paint(new THREE.CircleGeometry(size, 8), PAL.white, '#DCE6F7');
  onSphere(w, head, r, dir, 0.01);
  const pdir = dir.clone().addScaledVector(look, 0.12).normalize();
  const p = paint(new THREE.CircleGeometry(size * 0.6, 7), PAL.navy, PAL.navy);
  onSphere(p, head, r, pdir, 0.022);
  return [w, p];
}

export function buildSoldier(kind: SoldierKind): SoldierModel {
  const red = kind === 'red';
  const parts: THREE.BufferGeometry[] = [];
  const shell: THREE.BufferGeometry[] = []; // parts that get an outline
  const fz = 1; // face direction along Z: both sides look toward the camera / fort

  const bodyCol: [Col, Col, number] =
    red ? [PAL.red, PAL.redSh, 0] : kind === 'gold' ? [PAL.gold, PAL.goldSh, 0.35] : [PAL.blue, PAL.blueSh, 0];

  // ---- body: chunky gumdrop (0.85 wide)
  const body = lathe([[0, 0], [0.36, 0.02], [0.425, 0.26], [0.37, 0.62], [0.2, 0.84], [0, 0.9]], red ? 6 : 7);
  if (kind === 'gold') paintBy(body, (p) => (Math.abs(p.y - 0.4) < 0.09 ? ['#E09A1E', '#9A6512', 0.15] : [PAL.gold, PAL.goldSh, 0.35]));
  else paint(body, bodyCol[0], bodyCol[1], bodyCol[2]);
  parts.push(body); shell.push(body);

  // ---- head (blue 0.8, red 0.7)
  const hr = red ? 0.35 : 0.4;
  const hc = V(0, red ? 1.1 : 1.18, 0);
  const head = xf(new THREE.SphereGeometry(hr, 8, red ? 5 : 6), { p: [hc.x, hc.y, hc.z] });
  if (red) paint(head, PAL.red, PAL.redSh);
  else paint(head, PAL.blue, PAL.blueSh);
  parts.push(head); shell.push(head);

  // ---- eyes (0.18 u), high on the face
  for (const s of [-1, 1]) {
    // blue: the face is tipped up ~48 deg so the two big eyes read from the 64 deg camera (cap sits behind)
    const dir = red ? V((s * 0.15) / hr, 0.5, fz).normalize() : V(s * 0.3, 0.78, 0.55).normalize();
    parts.push(...eye(hc, hr, dir, red ? 0.105 : 0.14, V(-s * 0.15, red ? -0.12 : -0.1, red ? 0 : 0.1)));
  }

  // ---- mittens (round, no arms)
  const mitCol: [Col, Col] = red ? ['#C22A22', '#7A141B'] : [PAL.white, PAL.whiteSh];
  for (const s of [-1, 1]) {
    const m = xf(new THREE.SphereGeometry(red ? 0.13 : 0.125, 5, 3), { p: [s * 0.47, 0.42, fz * 0.06] });
    paint(m, mitCol[0], mitCol[1]);
    parts.push(m); shell.push(m);
  }

  if (red) {
    // tiny horns (#FFE0A0), angled outwards: the top-down signature of the horde
    for (const s of [-1, 1]) {
      const h = new THREE.ConeGeometry(0.115, 0.34, 5, 1, true);
      xf(h, { p: [0, 0.135, 0] });
      xf(h, { r: [0.2, 0, -s * 0.55], p: [hc.x + s * 0.17, hc.y + 0.23, hc.z + 0.03] });
      paint(h, PAL.horn, PAL.hornSh);
      parts.push(h); shell.push(h);
    }
    // angry slanted brows (inner end low)
    for (const s of [-1, 1]) {
      const b = new THREE.PlaneGeometry(0.22, 0.08);
      const dir = V((s * 0.15) / hr, 0.9, 0.55).normalize();
      onSphere(b, hc, hr, dir, 0.03, s * 0.45);
      paint(b, PAL.redOutline, PAL.redOutline);
      parts.push(b);
    }
    // small fangs (flat triangles under the eyes)
    for (const s of [-1, 1]) {
      const f = new THREE.BufferGeometry();
      f.setAttribute('position', new THREE.Float32BufferAttribute([-0.05, 0, 0, 0.05, 0, 0, 0, -0.11, 0], 3));
      f.setIndex([0, 2, 1]);
      f.computeVertexNormals();
      onSphere(f, hc, hr, V(s * 0.1, -0.02, 1).normalize(), 0.012);
      paint(f, PAL.white, '#D9E2F2');
      parts.push(f);
    }
  } else {
    // scarf tail hanging down the back (the camera sees blue backs): white with a #FF5A5A stripe
    const tail = new THREE.PlaneGeometry(0.15, 0.36, 1, 2);
    xf(tail, { r: [0.3, 0.3, 0], p: [0.14, 0.7, -fz * 0.33] });
    paintBy(tail, (p) => (p.y < 0.6 ? [PAL.scarfStripe, '#B8324A'] : [PAL.white, PAL.whiteSh]));
    parts.push(tail);
    // scarf collar (front half visible under the chin on turned bodies)
    const col = new THREE.TorusGeometry(0.27, 0.07, 3, 8);
    xf(col, { r: [Math.PI / 2, 0, 0], p: [0, 0.83, 0] });
    paintBy(col, (p) => (Math.abs(Math.sin(Math.atan2(p.z, p.x) * 2.5)) > 0.8 ? [PAL.scarfStripe, '#B8324A'] : [PAL.white, PAL.whiteSh]));
    parts.push(col);

    if (kind === 'blue') {
      // knit cap worn pushed back: a white folded brim arc over the back half of the head + a pom-pom, so the
      // tipped-up face (two big eyes) stays free
      const brim = new THREE.TorusGeometry(hr * 0.84, 0.07, 3, 9, Math.PI);
      xf(brim, { r: [-Math.PI / 2, 0, 0], p: [hc.x, hc.y + hr * 0.5, hc.z] });
      paint(brim, PAL.white, PAL.whiteSh);
      parts.push(brim); shell.push(brim);
      const pom = xf(new THREE.SphereGeometry(0.13, 5, 3), { p: [0, hc.y + hr * 0.82, -hr * 0.52] });
      paint(pom, PAL.white, PAL.whiteSh);
      parts.push(pom); shell.push(pom);
    } else if (kind === 'helmet') {
      // steel helmet (w >= 5) with a little gold spike
      const hm = new THREE.SphereGeometry(hr + 0.05, 9, 4, Math.PI, Math.PI, 0, Math.PI * 0.5);
      xf(hm, { p: [hc.x, hc.y + 0.02, hc.z] });
      paint(hm, PAL.steel, PAL.steelSh);
      parts.push(hm); shell.push(hm);
      const sp = new THREE.ConeGeometry(0.075, 0.2, 5, 1, true);
      xf(sp, { p: [0, hc.y + hr * 0.95 + 0.1, -hr * 0.3] });
      paint(sp, PAL.gold, PAL.goldSh, 0.3);
      parts.push(sp); shell.push(sp);
    } else if (kind === 'gold') {
      // crown (w >= 50)
      const cr = new THREE.CylinderGeometry(0.23, 0.21, 0.14, 8, 1, true);
      xf(cr, { p: [0, hc.y + hr - 0.1, -0.13] });
      paint(cr, PAL.gold, PAL.goldSh, 0.45);
      parts.push(cr); shell.push(cr);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.3;
        const c = new THREE.ConeGeometry(0.065, 0.16, 4, 1, true);
        xf(c, { p: [Math.cos(a) * 0.2, hc.y + hr + 0.04, Math.sin(a) * 0.2 - 0.13] });
        paint(c, PAL.gold, PAL.goldSh, 0.45);
        parts.push(c); shell.push(c);
      }
    }
  }

  const geo = merge(parts);
  const hl = hull(shell);
  geo.computeBoundingSphere();
  return { kind, geo, hull: hl, tris: triCount(geo), hullTris: triCount(hl), width: 0.85 };
}

/** Horde banner carried inside the red slab: dark pole + red pennant with a cream horn mark. */
export function buildBanner(): InstModel {
  const parts: THREE.BufferGeometry[] = [];
  const pole = xf(new THREE.CylinderGeometry(0.045, 0.05, 2.6, 5, 1, true), { p: [0, 1.3, 0] });
  parts.push(paint(pole, '#5A2A1E', '#2E140E'));
  const knob = xf(new THREE.ConeGeometry(0.1, 0.22, 5, 1), { p: [0, 2.7, 0] });
  parts.push(paint(knob, PAL.horn, PAL.hornSh));
  // pennant (faces the camera, leaning back a little), with a horn chevron
  const fg = new THREE.BufferGeometry();
  const L = 0.95, H = 0.62, segs = 4;
  const vtx: number[] = [], idx: number[] = [];
  for (let k = 0; k <= segs; k++) {
    const t = k / segs, hh = (H / 2) * (1 - t * 0.85);
    vtx.push(t * L, -hh, 0, t * L, hh, 0);
    if (k < segs) { const a = k * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  fg.setAttribute('position', new THREE.Float32BufferAttribute(vtx, 3));
  fg.setIndex(idx);
  fg.computeVertexNormals();
  paintBy(fg, (p) => (p.x > 0.2 && p.x < 0.42 ? [PAL.horn, PAL.hornSh] : ['#C8231C', '#6E1016']));
  xf(fg, { r: [-0.5, 0, 0], p: [0.04, 2.25, 0] });
  parts.push(fg);
  const geo = merge(parts);
  const hl = hull([pole, knob]);
  return { geo, hull: hl, tris: triCount(geo), hullTris: triCount(hl), width: 0.3 };
}

/** Stage 5 boss standard: a tall dark banner with golden horns and a spiked crest bar (L2 + L3 slabs). */
export function buildBossBanner(): InstModel {
  const parts: THREE.BufferGeometry[] = [];
  const shell: THREE.BufferGeometry[] = [];
  const pole = xf(new THREE.CylinderGeometry(0.07, 0.08, 3.5, 6, 1, true), { p: [0, 1.75, 0] });
  parts.push(paint(pole, '#3A1A12', '#1A0A06')); shell.push(pole);
  // crest bar with spikes
  const bar = xf(new THREE.CylinderGeometry(0.09, 0.09, 1.9, 6, 1), { r: [0, 0, Math.PI / 2], p: [0, 3.3, 0] });
  parts.push(paint(bar, '#2B0B0B', '#120404')); shell.push(bar);
  for (let i = -2; i <= 2; i++) {
    const sp = xf(new THREE.ConeGeometry(0.1, 0.42 - Math.abs(i) * 0.06, 4, 1, true), { p: [i * 0.42, 3.55 - Math.abs(i) * 0.03, 0] });
    parts.push(paint(sp, '#2B0B0B', '#120404')); shell.push(sp);
  }
  // golden horns
  for (const sgn of [-1, 1]) {
    const h = new THREE.ConeGeometry(0.13, 0.62, 6, 1, true);
    xf(h, { p: [0, 0.31, 0] });
    xf(h, { r: [0, 0, -sgn * 0.75], p: [sgn * 0.98, 3.3, 0] });
    parts.push(paint(h, PAL.gold, PAL.goldSh, 0.3)); shell.push(h);
  }
  // the standard itself: dark cloth with a red trim and a horn sigil, leaning back to face the camera
  const cloth = new THREE.PlaneGeometry(1.7, 1.5, 10, 9);
  paintBy(cloth, (p) => (Math.abs(p.x) > 0.7 || p.y < -0.62 ? [PAL.red, PAL.redSh] : Math.abs(p.x) < 0.18 && p.y > -0.3 && p.y < 0.45 ? [PAL.horn, PAL.hornSh] : ['#3A0D10', '#1C0507']));
  xf(cloth, { r: [-0.45, 0, 0], p: [0, 2.45, 0.08] });
  parts.push(cloth);
  const geo = merge(parts);
  const hl = hull(shell);
  return { geo, hull: hl, tris: triCount(geo), hullTris: triCount(hl), width: 1.2 };
}
