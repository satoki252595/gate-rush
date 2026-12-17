# Credits

Third-party audio used by Gate Rush: Snow Line (ゆきのとりで). Every item is CC0 or CC BY. The licence was checked on
the source page on 2026-12-17, and the statement found there is quoted below. The game shows the CC BY items (title,
author, licence) on the pause menu through `audio.credits()`, which reads `public/audio/manifest.json`, with a button that opens the full list as an in-game sheet (`src/ui/credits.ts`, generated from the manifest:
sources, licence links, changes made). The standalone page `public/credits.html` carries the same text.
Keep `public/credits.html` in step with this file when a track or sample changes (`tests/credits.test.ts` checks the
sheet against it).

## Music

| Use | Title | Author | Source | Licence |
|---|---|---|---|---|
| BGM 1, normal play (`public/audio/bgm-normal.m4a`) | "Adventures in Adventureland" | Kevin MacLeod (incompetech.com) | https://incompetech.com/music/royalty-free/index.html?isrc=USUAN2100029 | CC BY 4.0, https://creativecommons.org/licenses/by/4.0/ |
| BGM 2, pinch / FEVER (`public/audio/bgm-pinch.m4a`) | "Run Amok" | Kevin MacLeod (incompetech.com) | https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400024 | CC BY 4.0, https://creativecommons.org/licenses/by/4.0/ |

Licence statement on both track pages (Attribution Code box):

> "Adventures in Adventureland" Kevin MacLeod (incompetech.com)
> Licensed under Creative Commons: By Attribution 4.0 License
> http://creativecommons.org/licenses/by/4.0/

> "Run Amok" Kevin MacLeod (incompetech.com)
> Licensed under Creative Commons: By Attribution 4.0 License
> http://creativecommons.org/licenses/by/4.0/

Changes made (CC BY 4.0 asks us to say so):
- "Adventures in Adventureland": a 72-bar excerpt (bars 57-128 of the original, 127.06 s at 136 BPM) made into a
  seamless loop. The first beat of the loop is a crossfade from the music after the loop end, loudness is normalised
  to -16 LUFS, and the file is encoded as AAC.
- "Run Amok": a 28-bar excerpt (bars 26-53, 45.41 s at 148 BPM) made into a seamless loop in the same way. It is
  normalised to -16 LUFS, with about 1.6 dB of transparent peak limiting so the true peak stays at or below -1 dBTP,
  and encoded as AAC.

## Sound effects

Most sound effects are synthesised in code (`src/audio/sfx.ts`) and are original to this project. Under some of them
we layer the samples below, each cut, mixed to mono, faded, peak-normalised and encoded as AAC by
`tools/audio/build-sfx.mjs`.

| Sample (`public/audio/sfx/`) | Used in | Title / file | Author | Source | Licence |
|---|---|---|---|---|---|
| `cheer.m4a` | jackpot crowd roar, giant_stomp, win_sting | "Free Crowd Cheering Sounds" (04 - Strong cheering - II - Short, 3.6 s excerpt) | Gregor Quendel | https://opengameart.org/content/free-crowd-cheering-sounds | CC BY 4.0, https://creativecommons.org/licenses/by/4.0/ |
| `boom.m4a` | snow_break, giant_stomp, jackpot_x999 | "Sci-Fi Sounds" (lowFrequency_explosion_001) | Kenney (kenney.nl) | https://kenney.nl/assets/sci-fi-sounds | CC0 1.0, https://creativecommons.org/publicdomain/zero/1.0/ |
| `thud.m4a` | snow_break, breach | "Impact Sounds" (impactSoft_heavy_000) | Kenney (kenney.nl) | https://kenney.nl/assets/impact-sounds | CC0 1.0 |
| `snow1.m4a`, `snow2.m4a`, `snow3.m4a` | snow_hit, snow_crack, snow_break | "Impact Sounds" (footstep_snow_000 / 002 / 004) | Kenney (kenney.nl) | https://kenney.nl/assets/impact-sounds | CC0 1.0 |
| `jingle_win.m4a` | win_sting (played 2 semitones down) | "Music Jingles" (jingles_PIZZI10) | Kenney (kenney.nl) | https://kenney.nl/assets/music-jingles | CC0 1.0 |
| `jingle_lose.m4a` | lose_sting | "Music Jingles" (jingles_PIZZI07) | Kenney (kenney.nl) | https://kenney.nl/assets/music-jingles | CC0 1.0 |

Licence statements found:
- OpenGameArt page for "Free Crowd Cheering Sounds": `Author: Gregor Quendel`, `License(s): CC-BY 4.0`.
- The Kenney pack pages ("Impact Sounds", "Sci-Fi Sounds", "Music Jingles") say `CC0 License`, linked to
  creativecommons.org/publicdomain/zero/1.0/, and "Download this package ... for free, CC0 licensed!". The
  `License.txt` in each zip says: "License: (Creative Commons Zero, CC0) http://creativecommons.org/publicdomain/zero/1.0/
  ... Support us by crediting Kenney or www.kenney.nl (this is not mandatory)". "Music Jingles" says "License (Creative
  Commons Zero, CC0) ... Credit (Kenney or www.kenney.nl) would be nice but is not mandatory." We credit Kenney anyway.

## Visual art

All visual art is original and was made for this project. The 3D models, textures, effects and screens are built in
code (`src/render/`, `src/ui/`). The title diorama (`public/art/title-diorama.jpg`), the win and lose emblems
(`public/art/emblem-win.jpg`, `public/art/emblem-lose.jpg`) and the app icons (`public/icons/`) are rendered
in-engine from the same models by `dev/art.ts` + `dev/art.shoot.mjs` (reproducible). No third-party images or fonts are
shipped and no AI-generated pictures are used. The v1 key art, emblems and icons were removed.
