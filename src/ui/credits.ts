// The in-game credits sheet (pause menu 「クレジット・ライセンス」). Same content as public/credits.html: every audio
// item (title, author, source link, licence + link) is generated from public/audio/manifest.json, which is bundled at
// build time, so the sheet is complete even when the audio files failed to load and cannot drift from the audio that
// ships. The prose (what was changed, art, software) is the same text as credits.html; tests/credits.test.ts checks
// the two stay in step.

interface Item { title?: string; author?: string; url?: string; licence?: string; licenceUrl?: string }
export interface CreditsManifest { tracks?: Record<string, Item>; sfx?: Record<string, Item> }

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const link = (url: string, text = url): string => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>`;

/** what each music track is used for (ja / en), keyed by manifest track id */
const TRACK_USE: Record<string, [string, string]> = {
  normal: ['ふだんの BGM', 'normal play BGM'],
  pinch: ['ピンチ / FEVER の BGM', 'pinch / FEVER BGM'],
};

export const MUSIC_CHANGES_JA = 'どちらの曲も 一部を きりだして ループに し、おとの おおきさを そろえて (ラウドネス正規化) AAC に しています。';
export const MUSIC_CHANGES_EN = 'Both tracks were changed: each is an excerpt made into a seamless loop and loudness-normalised (to about -16 LUFS), then encoded as AAC. "Adventures in Adventureland": bars 57-128 of the original (127.06 s at 136 BPM). "Run Amok": bars 26-53 (45.41 s at 148 BPM), with about 1.6 dB of transparent peak limiting.';
export const SFX_INTRO_JA = 'ほとんどの こうかおんは この ゲームの ために プログラムで つくった オリジナルです。いくつかの おとには 下の そざいを かさねています (きりだし・モノラル化・フェード・ピーク正規化・AAC 変換)。';
export const SFX_INTRO_EN = 'Most sound effects are synthesised in code and are original to this project. Some are layered with the samples below, each cut, mixed to mono, faded, peak-normalised and encoded as AAC.';
export const ART_JA = 'この ゲームの え・3D モデル・テクスチャ・アイコンは すべて この ゲームの ために つくった オリジナルで、ゲームエンジンの なかで えがいています。';
export const ART_EN = 'All art (models, textures, the home-screen icons and the social card) is original, made and rendered in-engine for this project.';
export const SOFTWARE_EN = 'three.js (MIT License), Copyright © 2010-2024 three.js authors.';
export const THREE_LICENCE_URL = 'https://github.com/mrdoob/three.js/blob/dev/LICENSE';
export const CC0_NOTE = '(クレジットは ひつようありませんが、かんしゃを こめて きさいします / not required; credited with thanks)';

function licenceLine(i: Item): string {
  const lic = i.licence ?? '';
  const l = i.licenceUrl ? link(i.licenceUrl, lic) : esc(lic);
  return /^CC0/i.test(lic) ? `License: ${l} ${esc(CC0_NOTE)}` : `Licensed under Creative Commons: ${l}`;
}

/** one pack of samples: "Impact Sounds (footstep_snow_000)" ... grouped by pack name, source and licence */
function sfxGroups(sfx: Record<string, Item>): { pack: string; samples: string[]; it: Item }[] {
  const g = new Map<string, { pack: string; samples: string[]; it: Item }>();
  for (const it of Object.values(sfx)) {
    const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(it.title ?? '');
    const pack = m ? m[1] : it.title ?? '';
    const key = `${pack}|${it.author}|${it.url}|${it.licence}`;
    const e = g.get(key) ?? { pack, samples: [], it };
    if (m && !e.samples.includes(m[2])) e.samples.push(m[2]);
    g.set(key, e);
  }
  return [...g.values()];
}

/** the sheet body (everything below the header), HTML */
export function creditsSheetHtml(m: CreditsManifest): string {
  const music = Object.entries(m.tracks ?? {}).map(([id, t]) => {
    const use = TRACK_USE[id];
    return `<div class="gr-cs-item"><p><b>"${esc(t.title ?? id)}"</b></p><p>${esc(t.author ?? '')}</p>`
      + (t.url ? `<p>Source: ${link(t.url)}</p>` : '')
      + `<p>${licenceLine(t)}</p>`
      + (use ? `<p>つかいみち: ${esc(use[0])} / <span class="gr-cs-en">Use: ${esc(use[1])}</span></p>` : '')
      + '</div>';
  }).join('');
  const sfx = sfxGroups(m.sfx ?? {}).map(({ pack, samples, it }) =>
    `<div class="gr-cs-item"><p><b>"${esc(pack)}"</b>${samples.length ? ` (${esc(samples.join(' / '))})` : ''}</p><p>${esc(it.author ?? '')}</p>`
    + (it.url ? `<p>Source: ${link(it.url)}</p>` : '') + `<p>${licenceLine(it)}</p></div>`).join('');
  return `<h3>おんがく / Music</h3>${music}`
    + `<h4>へんこうした ところ / Changes made</h4><p>${esc(MUSIC_CHANGES_JA)}</p><p class="gr-cs-en">${esc(MUSIC_CHANGES_EN)}</p>`
    + `<h3>こうかおん / Sound effects</h3><p>${esc(SFX_INTRO_JA)}</p><p class="gr-cs-en">${esc(SFX_INTRO_EN)}</p>${sfx}`
    + `<h3>え / Art</h3><p>${esc(ART_JA)}</p><p class="gr-cs-en">${esc(ART_EN)}</p>`
    + `<h3>ソフトウェア / Software</h3><p class="gr-cs-en">three.js (${link(THREE_LICENCE_URL, 'MIT License')}), Copyright © 2010-2024 three.js authors.</p>`;
}
