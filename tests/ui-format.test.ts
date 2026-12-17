// Pure UI formatting rules (GDD 3.5 number format, GDD 8 lose texts).
import { describe, expect, it } from 'vitest';
import { formatInt, formatNum, formatScore, formatTime, hexToRgba, leftText, loseReason, shownInt } from '../src/ui/format';
import { HAT_INFO, PICK_INFO, STAGE_INFO, stageInfo } from '../src/ui/data';

describe('number formats', () => {
  it('lane pills: < 1000 as is, >= 1000 "1.2k", >= 10000 "1.2万", max 4 chars', () => {
    const cases: [number, string][] = [
      [0, '0'], [0.3, '1'], [-5, '0'], [87, '87'], [999, '999'], [999.2, '1.0k'], [1000, '1.0k'], [1234, '1.2k'],
      [1299, '1.2k'], [9999, '9.9k'], [10000, '1.0万'], [12345, '1.2万'], [99999, '9.9万'], [123456, '12万'], [NaN, '0'],
    ];
    for (const [v, s] of cases) expect(formatNum(v)).toBe(s);
    for (let v = 0; v < 120000; v += 137) expect(formatNum(v).length).toBeLessThanOrEqual(4);
  });
  it('HORDE total ticks exactly with separators below 10000', () => {
    expect(formatInt(2376)).toBe('2,376');
    expect(formatInt(999.4)).toBe('1,000');
    expect(formatInt(87)).toBe('87');
    expect(formatInt(12345)).toBe('1.2万');
    expect(shownInt(0.0000001)).toBe(0);
  });
  it('score and time', () => {
    expect(formatScore(12345.6)).toBe('12,346');
    expect(formatTime(51.9)).toBe('0:51');
    expect(formatTime(75)).toBe('1:15');
    expect(formatTime(null)).toBe('-:--');
  });
  it('colours', () => {
    expect(hexToRgba('#E8F7FF', 0.55)).toBe('rgba(232,247,255,0.55)');
    expect(hexToRgba('#fff', 1)).toBe('rgba(255,255,255,1)');
    expect(hexToRgba('bogus', 0.5)).toBe('rgba(255,255,255,0.5)');
  });
});

describe('lose texts (GDD 8)', () => {
  it('reason line', () => {
    expect(loseReason([2])).toBe('3ばんが とっぱされた');
    expect(loseReason([1, 3])).toBe('2ばんと 4ばんが とっぱされた');
    expect(loseReason([0, 1, 3])).toBe('1・2・4ばんが とっぱされた');
    expect(loseReason([0, 1, 2, 3])).toBe('ぜんぶ とっぱされた');
    expect(loseReason([0, 3])).toBe('1ばんと 4ばんが とっぱされた');
    expect(loseReason([])).toBe('とりでが とっぱされた');
    expect(loseReason([1], true)).toBe('じかんぎれ');
  });
  it('remaining percentage', () => {
    expect(leftText(12.4)).toBe('あと 12%');
    expect(leftText(0.3)).toBe('あと 1%');
    expect(leftText(0)).toBe('あと 0%');
  });
});

describe('static data', () => {
  it('stage names and palettes (GDD 4, 13.2)', () => {
    expect(STAGE_INFO.map((s) => s.name)).toEqual(['まきば', 'もりのみち', 'こおりのどうくつ', 'オーロラのよる', 'あかいとりで']);
    expect(stageInfo(3).fog).toBe('#1B5E7A');
    expect(stageInfo(9).id).toBe(5);
    expect(HAT_INFO).toHaveLength(5);
    expect(Object.keys(PICK_INFO)).toEqual(['rapid', 'thick', 'frost']);
    expect(PICK_INFO.rapid.name).toBe('れんしゃ');
    expect(PICK_INFO.thick.name).toBe('あついとりで');
    expect(PICK_INFO.frost.name).toBe('こおりのこころ');
  });
});
