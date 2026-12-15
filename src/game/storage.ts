export interface StageRecord {
  bestTime: number | null;
  bestRank: string | null;
  maxArmy: number;
  cleared: boolean;
}

export function loadRecord(stageId: number): StageRecord {
  try {
    const raw = localStorage.getItem(`gaterush_stage_${stageId}`);
    if (!raw) return { bestTime: null, bestRank: null, maxArmy: 0, cleared: false };
    const p = JSON.parse(raw) as Partial<StageRecord>;
    return { bestTime: p.bestTime ?? null, bestRank: p.bestRank ?? null, maxArmy: p.maxArmy ?? 0, cleared: p.cleared ?? false };
  } catch { return { bestTime: null, bestRank: null, maxArmy: 0, cleared: false }; }
}

export function saveRecord(stageId: number, time: number, rank: string, maxArmy: number): StageRecord {
  const prev = loadRecord(stageId);
  const rec: StageRecord = {
    bestTime: prev.bestTime === null || time < prev.bestTime ? time : prev.bestTime,
    bestRank: betterRank(prev.bestRank, rank),
    maxArmy: Math.max(prev.maxArmy, maxArmy),
    cleared: true,
  };
  localStorage.setItem(`gaterush_stage_${stageId}`, JSON.stringify(rec));
  return rec;
}

function order(r: string | null): number {
  if (r === "S") return 3;
  if (r === "A") return 2;
  if (r === "B") return 1;
  return 0;
}
export function betterRank(a: string | null, b: string): string {
  return order(b) > order(a) ? b : a ?? b;
}
