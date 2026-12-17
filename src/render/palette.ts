// GDD 13 art bible: one colour per meaning, per-stage palettes (13.2). Pure data, no Three.js.
// All colours are sRGB hex; the renderer runs with colour management OFF so hex == pixels on screen.

export const PAL = {
  navy: '#14234B', // universal outline / numeral plate / pupils
  // blue = mine
  blue: '#2F7DFF', blueHi: '#8FC1FF', blueSh: '#1B3E9E',
  // red = horde
  red: '#E5352B', redHi: '#FF8A7A', redSh: '#8E1A22', redOutline: '#4A0F14',
  horn: '#FFE0A0', hornSh: '#C9A46A',
  // white bits (scarf, mittens, eyes)
  white: '#FFFFFF', whiteSh: '#C3D2EE',
  scarfStripe: '#FF5A5A',
  // gold = jackpot / knights / FEVER
  gold: '#FFC93C', goldHi: '#FFF1B0', goldSh: '#C98A1C',
  // green-gold = hot multiplier
  hot0: '#9BE564', hot1: '#FFD84A',
  // purple-black spiked = trap / divide
  trap: '#3B1A55', trapGlow: '#7A3BC2',
  // snow
  snow: '#F4FAFF', snowSh: '#BBD2EE',
  steel: '#E3ECF8', steelSh: '#8EA2C8',
  // lane clock tiers
  safe: '#46C46A', warn: '#FFB020', danger: '#E5352B',
  rail: '#8FA3C8',
  // cannon
  barrel: '#2A4FA8', barrelSh: '#14234B', barrelRing: '#8FC1FF',
  stoneA: '#B4C1DD', stoneB: '#95A5C9', stoneSh: '#6A7AA3',
  cheek: '#FF9AAE',
} as const;

export interface StageLook {
  id: 1 | 2 | 3 | 4 | 5;
  name: string;
  skyTop: string; skyBottom: string;
  floorA: string; floorB: string; curb: string; accent: string; fog: string;
  red: string; gateFrame: string; wall: string; dir: string;
  /** checker strength of floor B over floor A (GDD says ~0.15 alpha; tuned by eye) */
  checker: number;
  /** ground beside the arena and the hills on the backdrop */
  sideA: string; sideB: string;
  hillNear: string; hillFar: string; hillSnow: string;
  /** fort band (bottom 25 %) snow bricks */
  brickA: string; brickB: string; mortar: string;
  /** render-only horde density: one drawn red body per hordeQ units (director override 2) */
  hordeQ: number;
  /** distance haze cap (dark stages keep it low so red stays red) */
  fogMax: number;
}

export const LOOKS: Record<1 | 2 | 3 | 4 | 5, StageLook> = {
  1: {
    id: 1, name: 'Meadow',
    skyTop: '#8FD3FF', skyBottom: '#E8F7FF',
    floorA: '#F3FAFF', floorB: '#D8EBC8', curb: '#FFFFFF', accent: '#FFE066', fog: '#E8F7FF',
    red: '#E5352B', gateFrame: '#E9F3FF', wall: '#F4FAFF', dir: '#FFF6E0',
    checker: 0.55,
    sideA: '#A8DC7E', sideB: '#8FCF68',
    hillNear: '#8ED46A', hillFar: '#BFE6A6', hillSnow: '#FFFFFF',
    brickA: '#D3DEF6', brickB: '#C0CDEE', mortar: '#8C9FD0',
    hordeQ: 2.5, fogMax: 0.45,
  },
  2: {
    id: 2, name: 'Pine Forest',
    skyTop: '#FF9A5C', skyBottom: '#FFD7A8',
    floorA: '#E8EEF8', floorB: '#CFD9E8', curb: '#F5F8FF', accent: '#FF8A2B', fog: '#FFC9A0',
    red: '#E5352B', gateFrame: '#E9F3FF', wall: '#F4FAFF', dir: '#FFB070',
    checker: 0.5,
    sideA: '#DCE4F0', sideB: '#C7D2E4',
    hillNear: '#2F5A4A', hillFar: '#5E7E78', hillSnow: '#F5F8FF',
    brickA: '#EAF0FA', brickB: '#D6DFEE', mortar: '#9FAFCF',
    hordeQ: 4, fogMax: 0.3,
  },
  3: {
    id: 3, name: 'Ice Cave',
    skyTop: '#0F2A44', skyBottom: '#1B5E7A',
    floorA: '#D6F2F5', floorB: '#B5E3EA', curb: '#E8FFFF', accent: '#3EE6D8', fog: '#1B5E7A',
    red: '#E5352B', gateFrame: '#D6F8FF', wall: '#E6FBFF', dir: '#9FE8FF',
    checker: 0.5,
    sideA: '#9FD8E2', sideB: '#86C8D6',
    hillNear: '#2D7C8E', hillFar: '#1F5A70', hillSnow: '#D6F8FF',
    brickA: '#E2F8FB', brickB: '#C8EEF3', mortar: '#7FB7C6',
    hordeQ: 5.5, fogMax: 0.22,
  },
  4: {
    id: 4, name: 'Aurora Night',
    skyTop: '#0B1033', skyBottom: '#243B7A',
    floorA: '#CFE0FF', floorB: '#B3C8F0', curb: '#EAF1FF', accent: '#5CFFB0', fog: '#243B7A',
    red: '#E5352B', gateFrame: '#D8E6FF', wall: '#EAF2FF', dir: '#A0C0FF',
    checker: 0.5,
    sideA: '#A9BEE8', sideB: '#93AADB',
    hillNear: '#1C2A5C', hillFar: '#2C3F7E', hillSnow: '#D8E6FF',
    brickA: '#DCE7FF', brickB: '#C4D3F3', mortar: '#8197C8',
    hordeQ: 5.5, fogMax: 0.25,
  },
  5: {
    id: 5, name: 'Red Fortress',
    skyTop: '#2B0B0B', skyBottom: '#7A1E10',
    floorA: '#D9C7C0', floorB: '#BFA9A3', curb: '#F2E4DE', accent: '#FF5A1F', fog: '#7A1E10',
    red: '#FF2D3C', gateFrame: '#F0DCD2', wall: '#F0E6E0', dir: '#FF8A50',
    checker: 0.5,
    sideA: '#4E2E2A', sideB: '#3C221E',
    hillNear: '#3A1410', hillFar: '#5A1E14', hillSnow: '#F0DCD2',
    brickA: '#EADBD5', brickB: '#D7C5BE', mortar: '#A4887E',
    hordeQ: 6, fogMax: 0.25,
  },
};

/** Sim layout constants the renderer needs (mirrors GDD 3.1; the sim owns the truth). */
export const ARENA = {
  laneW: 3, lanes: 4, xMin: -6, xMax: 6,
  RIM: 16.5, BREACH: 2.0, SPRINT: 6.0, GATE_Z: 3.8, MUZZLE_Z: 1.2,
  /** where the painted backdrop card stands (sim z): the waiting horde is drawn up to here */
  BACKDROP_Z: 24.0,
  /** sim z of the up-field edge of the fort parapet */
  FORT_Z: -2.5,
} as const;

export const laneCentre = (i: number) => -4.5 + 3 * i;

/** Grandstand: beyond the rim the ground rises so the waiting army stacks up and reads taller (render-only). */
export const STAND_SLOPE = 0.42;
export function groundY(simZ: number): number {
  const d = simZ - ARENA.RIM;
  return d <= 0 ? 0 : d < 1 ? 0.5 * STAND_SLOPE * d * d : STAND_SLOPE * (d - 0.5);
}
/** GLSL twin of groundY (expects a float sim z). */
export const GROUND_GLSL = `
float groundY(float sz) { float d = sz - 16.5; return d <= 0.0 ? 0.0 : (d < 1.0 ? 0.5 * ${STAND_SLOPE.toFixed(3)} * d * d : ${STAND_SLOPE.toFixed(3)} * (d - 0.5)); }`;
