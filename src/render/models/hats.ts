// Cannon hats (GDD 5.11): leaf (S1), pine cone (S2), ice crown (S3), aurora ribbon (S4), ember helm (S5).
// Each is one small toon mesh mounted on the crown of the snow ball, in front of the barrel (camera side).
import * as THREE from 'three';
import { PAL } from '../palette';
import { hull, merge, paint, paintBy, xf } from '../geom';

export const HAT_NAMES = ['leaf', 'pinecone', 'icecrown', 'aurora', 'ember'] as const;

export function buildHat(i: number): { geo: THREE.BufferGeometry; hull: THREE.BufferGeometry } {
  const parts: THREE.BufferGeometry[] = [];
  switch (i) {
    case 0: { // leaf sprig with a white blossom
      for (const [a, s] of [[0.5, 1], [-0.45, 0.85]] as const) {
        const lf = xf(new THREE.SphereGeometry(0.22, 8, 6), { s: [0.55 * s, 0.14, 1.25 * s], r: [0.5, a, 0.3], p: [Math.sin(a) * 0.16, 0.1, Math.cos(a) * 0.1] });
        parts.push(paintBy(lf, (p) => (Math.abs(p.x - Math.sin(a) * 0.16) < 0.02 ? ['#3E9A3A', '#2A6A28'] : ['#6CCB4F', '#3E8A2E'])));
      }
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        parts.push(paint(xf(new THREE.SphereGeometry(0.075, 6, 4), { p: [0.05 + Math.cos(a) * 0.08, 0.2, 0.08 + Math.sin(a) * 0.08] }), PAL.white, PAL.whiteSh));
      }
      parts.push(paint(xf(new THREE.SphereGeometry(0.05, 6, 4), { p: [0.05, 0.24, 0.08] }), PAL.gold, PAL.goldSh, 0.4));
      break;
    }
    case 1: { // pine cone, scale rings
      for (let k = 0; k < 5; k++) {
        const r = 0.2 * Math.sin(((k + 0.6) / 5.6) * Math.PI) + 0.04;
        parts.push(paint(xf(new THREE.CylinderGeometry(r * 0.8, r, 0.1, 8, 1), { p: [0, 0.06 + k * 0.085, 0], r: [0, k * 0.4, 0] }), k % 2 ? '#B07A44' : '#9A6334', '#5E3B1C'));
      }
      for (const a of [-0.5, 0.1, 0.7]) parts.push(paint(xf(new THREE.ConeGeometry(0.03, 0.34, 4, 1), { r: [0, 0, a], p: [Math.sin(a) * 0.14, 0.5, 0] }), '#3E8A4E', '#24563A'));
      break;
    }
    case 2: { // ice crown: ring of crystal prisms
      parts.push(paint(xf(new THREE.CylinderGeometry(0.3, 0.32, 0.1, 10, 1, true), { p: [0, 0.05, 0] }), '#BDF4FF', '#6CC4DA', 0.35));
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        const h = k % 2 ? 0.26 : 0.38;
        parts.push(paint(xf(new THREE.ConeGeometry(0.075, h, 4, 1), { p: [Math.cos(a) * 0.27, 0.1 + h / 2, Math.sin(a) * 0.27] }), '#DFFBFF', '#7FD6EA', 0.45));
      }
      break;
    }
    case 3: { // aurora ribbon bow (green / violet)
      for (const s of [-1, 1]) {
        const loop = xf(new THREE.TorusGeometry(0.13, 0.05, 5, 10), { s: [1.3, 1, 0.6], r: [0.3, 0, s * 0.35], p: [s * 0.16, 0.15, 0] });
        parts.push(paintBy(loop, (p) => (p.x * s > 0.2 ? ['#7A8CFF', '#4A56B8'] : ['#5CFFB0', '#2E9C7A'])));
        const tail = xf(new THREE.BoxGeometry(0.08, 0.3, 0.03), { r: [0.3, 0, s * 0.4], p: [s * 0.1, 0.0, 0.03] });
        parts.push(paint(tail, s > 0 ? '#7A8CFF' : '#5CFFB0', s > 0 ? '#4A56B8' : '#2E9C7A'));
      }
      parts.push(paint(xf(new THREE.SphereGeometry(0.07, 6, 5), { p: [0, 0.15, 0.02] }), '#FFFFFF', '#C9D6F0', 0.3));
      break;
    }
    default: { // ember helm: orange dome with a flame plume
      parts.push(paint(xf(new THREE.SphereGeometry(0.28, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), { p: [0, 0.02, 0] }), '#FF6A2B', '#A8321A', 0.2));
      parts.push(paint(xf(new THREE.TorusGeometry(0.28, 0.04, 4, 14), { r: [Math.PI / 2, 0, 0], p: [0, 0.03, 0] }), PAL.gold, PAL.goldSh, 0.3));
      for (const [x, h, c] of [[0, 0.42, '#FFD84A'], [-0.08, 0.3, '#FF8A2B'], [0.09, 0.32, '#FF8A2B']] as const) {
        parts.push(paint(xf(new THREE.ConeGeometry(0.08, h, 5, 1), { p: [x, 0.28 + h / 2, -0.02] }), c, '#C8451A', 0.55));
      }
    }
  }
  return { geo: merge(parts), hull: hull(parts) };
}
