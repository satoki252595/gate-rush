# public/audio

Runtime audio assets for the game. The engine (`src/audio/index.ts`) starts downloading these at boot, decodes them on a
suspended AudioContext, and starts the music on the first tap.

| File | What it is |
|---|---|
| `manifest.json` | One entry per music track (`tracks.normal`, `tracks.pinch`) and one per sample layer (`sfx.*`), each with its credits |
| `bgm-normal.m4a` | Track 1, normal play: "Adventures in Adventureland", Kevin MacLeod, CC BY 4.0. 72 bars at 136 BPM, 127.06 s loop |
| `bgm-pinch.m4a` | Track 2, pinch and FEVER: "Run Amok", Kevin MacLeod, CC BY 4.0. 28 bars at 148 BPM, 45.41 s loop |
| `sfx/*.m4a` | Short mono sample layers under the synthesised SFX (crowd cheer, boom, thud, snow crunch, win/lose jingles) |

The full credits, with the licence statement quoted from each source page, are in `/CREDITS.md`. In game, the pause
menu shows `audio.credits()`, which is built from this manifest.

## Music file format (why the files look longer than the loop)

Each BGM file is a **periodic extension** of its loop: `[last 1 s of the loop] + [the loop] + [first 1 s of the loop]`.
`loopStart` and `loopEnd` (seconds on the file timeline) mark the single seamless period in the middle. The engine
plays the file with `AudioBufferSourceNode.loop = true` and `loopStart` / `loopEnd` set from the manifest. Some
decoders trim the AAC encoder delay (priming) and some do not. Either way, the window still holds exactly one period,
so the seam stays seamless. Chromium and WebKit both trim it; we measured a decoder offset of 0 samples in both.

Track fields:

| Field | Meaning |
|---|---|
| `file` | file name, relative to this folder |
| `loopStart`, `loopEnd` | the loop window, in seconds; it must be a whole number of bars |
| `startAt` | where playback starts the first time, inside the window (`normal` starts on its main theme) |
| `bpm`, `beatOffset`, `beatsPerBar` | the beat grid: beats fall at `beatOffset + k * 60 / bpm` (file time). The engine starts crossfades and the FEVER stinger on the next beat |
| `key` | the track's tonic. Tonal in-play SFX (gate chimes, jackpot arpeggios, chords) are transposed to it so they don't clash |
| `gainDb` | per-track trim on top of the master mix (`pinch` is +1.2 dB so the two tracks match after the shared compressor) |
| `lufs`, `truePeak`, `lra`, `fileDuration`, `sampleRate`, `bars` | measured by the build script; the tests and `debug()` use them |
| `title`, `author`, `url`, `licence`, `licenceUrl` | credits (licence must be CC0 or CC BY) |

## Swapping a track

**Quick swap.** Drop a new `.m4a` (or `.mp3`) here and edit that track's manifest entry: `file`, `loopStart`, `loopEnd`,
`startAt`, `bpm`, `beatOffset`, `key`, the credits, and `gainDb` if the level differs. The loop window needs at least
0.5 s of audio before and after it, and that audio should continue the loop seamlessly. Run
`npx vitest run tests/audio.test.ts`, which checks the window, the bar count, the size and the credits, and add the
new credit to `/CREDITS.md`.

**Recommended swap**, which cuts the bars, fixes the seam and the loudness, and writes the manifest for you (needs
ffmpeg):

1. Put the source file in its own empty folder under `.scratch/gamebot-qa/v2/audio/src/` (or set `AUDIO_SRC_DIR`).
2. `node tools/audio/analyze.mjs <file> <bpm>` prints the fitted BPM, the first beat, a per-bar energy table and the
   best loop windows. Add `--ssm a,b` to print a bar self-similarity map that shows where the piece repeats itself.
   `node tools/audio/keyinfo.mjs <file>` estimates the key, which goes into the `key` field.
   `node tools/audio/fetch-licence.mjs <track page url>` renders the source page and prints its licence lines, so
   you can quote them in `/CREDITS.md`.
3. Edit `tools/audio/music.config.json`: `src`, `bpm`, `firstBeat`, `loopStartBeat`, `loopBeats` (whole bars),
   `startOffsetBeats`, `key`, `bitrate`, `gainDb`, credits.
4. `node tools/audio/build-music.mjs [config] [trackId]` does the following:
   - refines the period to the sample by cross-correlation;
   - folds the music after the loop end into the loop start, so the restart keeps its reverb tail;
   - normalises to -16 LUFS, with true peak at or below -1 dBTP;
   - writes the periodic extension and encodes it as AAC;
   - decodes the result again and reports loudness, the decoder offset and the seam step;
   - updates `manifest.json`.
5. `node tools/audio/render-proof.mjs` renders 60 s of each track through the real master chain in headless Chromium
   and WebKit, plus a game-like minute and a seam / crossfade click check, and measures everything with ffmpeg. The
   WAVs and logs go to `.scratch/gamebot-qa/v2/audio/`. The music should measure -17 to -15 LUFS. If it doesn't, adjust
   `gainDb`.

To change the SFX sample layers, edit `tools/audio/sfx.config.json`, then run `node tools/audio/build-sfx.mjs`.

Rules: use only CC0 or CC BY sources, and verify the licence on the source page. No WAV masters go in git (keep them in
`.scratch/gamebot-qa/v2/audio/src/`). Keep each BGM file at roughly 1-2 MB and the whole `sfx/` folder under 600 KB.
