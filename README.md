# Cutest Dog Picture Showdown

[![make.fun · u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d](https://make.fun/badge/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d.svg)](https://make.fun/bounty/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d?utm_source=github&utm_medium=readme&utm_campaign=u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d)
[![rank](https://make.fun/badge/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d/iosai2035/cutest-dog-picture-20261201/rank.svg)](https://make.fun/bounty/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d)
[![reward](https://make.fun/badge/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d/iosai2035/cutest-dog-picture-20261201/reward.svg)](https://make.fun/bounty/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d?utm_source=github&utm_medium=readme&utm_campaign=u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d)

## The picture

A golden retriever puppy at golden hour, in an eye-level portrait. The puppy
fills the frame: head tilted slightly in curiosity, big glossy dark-brown eyes
looking straight at the viewer with bright catchlights, soft honey-gold fur
with a lighter chest and muzzle, floppy ears, and a tiny pink tongue peeking
out. One small story detail: a little orange butterfly resting on the puppy's
nose bridge. The background is a simple warm peach-to-cream gradient with a
gentle sunbeam and soft blurred-garden bokeh circles — nothing distracting.
Warm limited palette: honey, cream, soft peach, warm brown. No text anywhere
in the image.

## How it works

`main.ts` is a single self-contained program with zero dependencies. It draws
the picture procedurally with its own software rasteriser — no image files,
no embedded image data, no network:

- A `Canvas` class holds an RGBA buffer at 2x supersampling (2048x2048) and
  offers discs, soft radial-gradient discs, rotated ellipses, radial-gradient
  ellipses, scanline polygons, thick line segments, and quadratic/cubic
  Bezier strokes. The buffer is downsampled 2x2 to 1024x1024 for smooth
  anti-aliased edges.
- The picture is drawn in layered passes: background gradient, sunbeam and
  bokeh, chest, floppy ears, head, fur texture, muzzle, eyes, nose, tongue,
  butterfly, and a finishing warm light wash with a faint vignette.
- The puppy's head is drawn through a small rotation transform (about -3.4
  degrees around the head centre) so the tilt is consistent across the eyes,
  nose, mouth, tongue, butterfly, and ears.
- Fur is deterministic: short strokes placed by a seeded LCG (no
  `Math.random`, no wall-clock time), so two runs produce byte-identical
  output.
- The PNG is encoded by hand: signature, IHDR / IDAT / IEND chunks, CRC-32
  computed from a generated table, and zlib DEFLATE via Node's built-in
  `zlib` (colour type 2, 8-bit RGB, no interlace).

## How to run

```sh
node main.ts
```

Requires Node 22+ (runs TypeScript directly). It writes exactly one image to
`/output/entry.png`, creating `/output` if needed, and works from any working
directory.

## Gate limits met (measured)

| Requirement | Limit | Measured |
| --- | --- | --- |
| Output size | 1024x1024 px | 1024x1024 px |
| File size | at most 1 MiB (1,048,576 bytes) | 236,263 bytes |
| Format | valid PNG or JPEG | valid PNG (RGB, 8-bit) |
| Runtime | at most 60 s, no network | ~1.5 s |
| Determinism | two runs byte-identical | SHA-256 `9ef1a76bc0321bd417bda55c6f23f9dc1b457e5f59e88fff13b0a654f3b0a750` on two consecutive runs |
| Dependencies | zero | zero (Node built-ins `fs` and `zlib` only) |

## Files

- `main.ts` — the program (canvas/primitives, palette, background, puppy
  drawing in layered passes, PNG encoder, main).
- `README.md` — this file.
- `LICENSE` — MIT.
- `entry-preview.png` — a copy of the generated picture for viewing.
