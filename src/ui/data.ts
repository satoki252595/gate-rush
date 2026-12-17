// Static UI data: stage names / palettes (GDD 4 + 13.2), hats (5.11), Snowpack picks (5.10).
import { STAGES } from '../sim/stages.js';

export type StageId = 1 | 2 | 3 | 4 | 5;
export type PickId = 'rapid' | 'thick' | 'frost';
export type SoundState = 'on' | 'muted' | 'off';

/** par (s) is read from the sim stage table (the star-3 time), never typed in here */
export interface StageInfo {
  id: StageId; name: string; en: string; par: number;
  skyTop: string; skyBot: string; floorA: string; floorB: string; accent: string; fog: string;
}

export const STAGE_INFO: readonly StageInfo[] = [
  { id: 1, name: 'まきば', en: 'Meadow', par: STAGES[1 as 1].par, skyTop: '#8FD3FF', skyBot: '#E8F7FF', floorA: '#F3FAFF', floorB: '#D8EBC8', accent: '#FFE066', fog: '#E8F7FF' },
  { id: 2, name: 'もりのみち', en: 'Pine Forest', par: STAGES[2 as 1].par, skyTop: '#FF9A5C', skyBot: '#FFD7A8', floorA: '#E8EEF8', floorB: '#CFD9E8', accent: '#FF8A2B', fog: '#FFC9A0' },
  { id: 3, name: 'こおりのどうくつ', en: 'Ice Cave', par: STAGES[3 as 1].par, skyTop: '#0F2A44', skyBot: '#1B5E7A', floorA: '#D6F2F5', floorB: '#B5E3EA', accent: '#3EE6D8', fog: '#1B5E7A' },
  { id: 4, name: 'オーロラのよる', en: 'Aurora Night', par: STAGES[4 as 1].par, skyTop: '#0B1033', skyBot: '#243B7A', floorA: '#CFE0FF', floorB: '#B3C8F0', accent: '#5CFFB0', fog: '#243B7A' },
  { id: 5, name: 'あかいとりで', en: 'Red Fortress', par: STAGES[5 as 1].par, skyTop: '#2B0B0B', skyBot: '#7A1E10', floorA: '#D9C7C0', floorB: '#BFA9A3', accent: '#FF5A1F', fog: '#7A1E10' },
];

export function stageInfo(id: number): StageInfo {
  return STAGE_INFO[Math.min(5, Math.max(1, Math.round(id))) - 1];
}

export interface HatInfo { key: string; name: string }
/** Hat index 0..4 = the hat unlocked by a 3-star clear of stage index+1; -1 = no hat. */
export const HAT_INFO: readonly HatInfo[] = [
  { key: 'leaf', name: 'はっぱ' },
  { key: 'pine', name: 'まつぼっくり' },
  { key: 'crown', name: 'こおりのかんむり' },
  { key: 'ribbon', name: 'オーロラリボン' },
  { key: 'helm', name: 'ほのおのかぶと' },
];

// v2 r1 (sim.js): the three shipped picks have NO enemy-mass cost any more, so no card may say 「あいて ちょっと つよく」.
// `caveat` = the red downside line under the effect; empty / absent = the pick has no downside (all three now).
// rapid +0.5 shot/s (8 -> 8.5); thick +3 hearts (5 -> 8) and RAGE starts 4 s later; frost: every FEVER lasts 11 s instead of 7 s.
export const PICK_INFO: Readonly<Record<PickId, { name: string; effect: string; caveat?: string }>> = {
  rapid: { name: 'れんしゃ', effect: 'はやく うつ', caveat: '' },
  thick: { name: 'あついとりで', effect: 'ハート+3 いかり おそく', caveat: '' },
  frost: { name: 'こおりのこころ', effect: 'FEVER ながい', caveat: '' },
};

export const PICK_CAVEAT = 'あいて ちょっと つよく';
