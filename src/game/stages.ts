import type { StageDef } from "./types";

export const STAGES: StageDef[] = [
  {
    id: 1,
    name: "スノーブレイク",
    enemyGauge: 420,
    enemyRate: 2.4,
    eliteRate: 0,
    gates: [
      { id: "c20", x: 0, z: 0.5, mult: 20, initial: true, hp: 120 },
      { id: "l99", x: -7, z: -2, mult: 99, initial: false, hp: 100 },
      { id: "r999", x: 7, z: -6, mult: 999, initial: false, hp: 160 },
    ],
    snowClusters: [
      { x: -7, z: 3.2, w: 4, hp: 26 },
      { x: -7, z: 1.0, w: 4, hp: 30 },
      { x: 7, z: 3.4, w: 4, hp: 30 },
      { x: 7, z: 1.2, w: 4, hp: 34 },
      { x: 7, z: -1.2, w: 4, hp: 40 },
      { x: 7, z: -3.6, w: 4, hp: 46 },
    ],
  },
  {
    id: 2,
    name: "ムービングゲート渓谷",
    enemyGauge: 340,
    enemyRate: 3.0,
    eliteRate: 0,
    gates: [
      { id: "c8", x: -2.5, z: 0.5, mult: 8, initial: true, hp: 120, moving: true, range: 2.5, speed: 0.9 },
      { id: "c25", x: 2.5, z: 0.5, mult: 25, initial: true, hp: 120, moving: true, range: 2.5, speed: 0.7 },
      { id: "l60", x: -7, z: -2, mult: 60, initial: false, hp: 100 },
      { id: "r300", x: 7, z: -5, mult: 300, initial: false, hp: 150 },
    ],
    snowClusters: [
      { x: -7, z: 3.0, w: 4, hp: 28 }, { x: -7, z: 0.8, w: 4, hp: 32 },
      { x: 7, z: 3.2, w: 4, hp: 32 }, { x: 7, z: 0.8, w: 4, hp: 38 }, { x: 7, z: -2.4, w: 4, hp: 44 },
    ],
  },
  {
    id: 3,
    name: "巨兵の砦",
    enemyGauge: 420,
    enemyRate: 3.4,
    eliteRate: 0.06,
    gates: [
      { id: "c20", x: 0, z: 0.5, mult: 50, initial: true, hp: 140 },
      { id: "l50", x: -7, z: -2, mult: 50, initial: false, hp: 110 },
      { id: "r500", x: 7, z: -5, mult: 500, initial: false, hp: 160 },
    ],
    snowClusters: [
      { x: -7, z: 3.0, w: 4, hp: 44 }, { x: -7, z: 0.8, w: 4, hp: 50 },
      { x: 7, z: 3.2, w: 4, hp: 48 }, { x: 7, z: 0.8, w: 4, hp: 54 }, { x: 7, z: -2.4, w: 4, hp: 60 },
    ],
  },
  {
    id: 4,
    name: "ツインラビリンス",
    enemyGauge: 520,
    enemyRate: 3.8,
    eliteRate: 0.05,
    gates: [
      { id: "c20", x: 0, z: 0.5, mult: 20, initial: true, hp: 120 },
      { id: "mid99", x: 0, z: -5, mult: 99, initial: false, hp: 120 },
      { id: "r50", x: 7, z: -8, mult: 50, initial: true, hp: 130 },
    ],
    snowClusters: [
      { x: -3, z: 3.0, w: 5, hp: 30 }, { x: 3, z: 3.0, w: 5, hp: 30 },
      { x: 0, z: 0.4, w: 5, hp: 44 }, { x: 0, z: -2.0, w: 5, hp: 44 },
      { x: 7, z: 3.2, w: 4, hp: 36 }, { x: 7, z: -1.0, w: 4, hp: 36 },
    ],
  },
  {
    id: 5,
    name: "レッドエンペラー決戦",
    enemyGauge: 700,
    enemyRate: 5.0,
    eliteRate: 0.08,
    boss: true,
    gates: [
      { id: "c25", x: -1.5, z: 0.5, mult: 25, initial: true, hp: 150 },
      { id: "c99", x: 1.5, z: 0.5, mult: 99, initial: true, hp: 150 },
      { id: "r999", x: 7, z: -6, mult: 999, initial: false, hp: 200 },
    ],
    snowClusters: [
      { x: 7, z: 3.2, w: 4, hp: 52 }, { x: 7, z: 0.8, w: 4, hp: 58 }, { x: 7, z: -2.6, w: 4, hp: 66 },
      { x: -7, z: 3.0, w: 4, hp: 40 }, { x: -7, z: 0.8, w: 4, hp: 44 },
    ],
  },
];

export function getStage(id: number): StageDef {
  return STAGES.find((s) => s.id === id) ?? STAGES[0];
}
