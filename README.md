# mesh-to-plush-pattern

Zero-dependency TypeScript engine that converts a 3D triangle mesh into flat, sewable **plush toy pattern pieces** with numbered mating seams, match marks (notches), fur/pile direction arrows, and measured edge-length accuracy (< 1% seam gap).

Try it live in your browser from any photo, child's drawing, or original character (includes 4 free downloadable PDF + Cricut SVG sample patterns, no account required):

- **English:** [Almighty Plush Pattern Maker](https://almighty.you/plush-pattern-maker)
- **日本語:** [ぬいぐるみ型紙作成 (推しぬい・ペット)](https://almighty.you/ja/plush-pattern-maker)
- **한국어:** [솜인형·봉제인형 도안 만들기](https://almighty.you/ko/plush-pattern-maker)
- **繁體中文:** [棉花娃・玩偶版型製作](https://almighty.you/zh-tw/plush-pattern-maker)

## How the 4-stage pipeline works

1. **Voxel Surface Nets softening (`surface-nets.ts`):** Converts an arbitrary 3D mesh into a watertight, stuffed-cloth silhouette suitable for sewing, removing thin spikes and self-intersections.
2. **Bilateral symmetry mirroring (`plush-pattern.ts`):** Detects left/right symmetry so mirrored halves share one set of pattern pieces (`x2`), halving cut count and creating one clean center closing seam.
3. **Stretch-bounded patch merging:** Seeds normal-aligned patches and greedily merges neighbors only while real measured 2D root-mean-square stretch stays inside fabric tolerance (`few`: 12% for minky/fleece, `colours`: 9.5% for multi-color seams).
4. **ARAP rigid flattening (Liu et al. 2008):** Flattens every patch with iterative local-global As-Rigid-As-Possible optimization, then smooths shared seam polylines and verifies that mating seam edges match in length (typically < 1% discrepancy).

## Quick start

```ts
import { buildPlushPattern } from "./src";

const pattern = buildPlushPattern(positionsFloat32, indicesUint32, {
  level: "few", // "few" (12% stretch) or "colours" (9.5% stretch)
  colourAt: (x, y, z) => [210, 145, 95],
});

console.log({
  pieces: pattern.pieces.length,
  mirrored: pattern.mirrored,
  maxSeamGapPct: (pattern.seamGap * 100).toFixed(2),
  rmsStretchPct: (pattern.stretch * 100).toFixed(2),
});
```

## Related browser tools from Almighty

- [Character Turnaround Sheet (Front, Side, Back) + Rigged 3D](https://almighty.you/character-turnaround-sheet)
- [3D Chibi Maker](https://almighty.you/chibi-maker)
- [Free 3D Format Converters & Auto-Rigger](https://almighty.you/tools)

## License

MIT
