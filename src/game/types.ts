export interface GateDef {
  id: string;
  x: number;
  z: number;
  mult: number;
  initial: boolean;
  hp: number;
  moving?: boolean;
  range?: number;
  speed?: number;
}

export interface StageDef {
  id: number;
  name: string;
  enemyGauge: number;
  enemyRate: number;
  eliteRate: number;
  gates: GateDef[];
  snowClusters: { x: number; z: number; w: number; hp: number }[];
  boss?: boolean;
}

export interface UnitSnapshot {
  x: number; z: number; power: number; elite: boolean; giant: boolean;
}

export type GamePhase = "paused" | "playing" | "won" | "lost";
export type GateState = "running" | "digging" | "locked" | "destroyed";

export interface GameEvent {
  kind: "gate_open" | "gate_through" | "gate_destroyed" | "fever_on" | "fever_off" | "giant_ready" | "won" | "lost" | "breach";
  gateId?: string;
  amount?: number;
  x?: number;
  z?: number;
}
