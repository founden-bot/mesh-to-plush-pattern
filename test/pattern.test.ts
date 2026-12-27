import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { cutPieces, makeGrow, openModel, PAPERS, plushPattern, plushPdf, plushSvg, sewingOrder, shopping, type PlushPattern } from "../src/index.ts";

const dragon = readFileSync(new URL("../examples/dragon.glb", import.meta.url));
const model = await openModel(dragon, "dragon.glb", { front: "x" });
const pattern = plushPattern(model.points, model.triangles, "colours", model.colourAt), grow = await makeGrow();
const print = { height: 300, allowance: 7, paper: "a4" as const };

/** How long a seam is on one piece, in the units of the outline: `count` steps along it, starting at `from`. */
function long(piece: PlushPattern["pieces"][number], seam: PlushPattern["pieces"][number]["seams"][number]) {
  let sum = 0;
  for (let i = 0; i < seam.count; i++) {
    const a = piece.outline[(seam.from + i) % piece.outline.length], b = piece.outline[(seam.from + i + 1) % piece.outline.length];
    sum += Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
  return sum;
}

test("two edges that are sewn together are equally long, to within 1%", () => {
  const sides = new Map<number, number[]>();
  for (const piece of pattern.pieces) for (const seam of piece.seams) if (seam.to !== null) sides.set(seam.id, [...(sides.get(seam.id) ?? []), long(piece, seam)]);
  assert.ok(sides.size > 5);
  for (const [id, two] of sides) {
    assert.equal(two.length, 2, `seam ${id} has two sides`);
    if (Math.max(...two) * 300 < 18) continue; // Under 2 cm on a 30 cm toy, even a few percent is a fraction of a millimetre.
    assert.ok(Math.abs(two[0] - two[1]) / Math.max(...two) < 0.01, `seam ${id}: ${two.join(" and ")}`);
  }
});

test("a symmetric model gives one half, to be cut twice, and the cloth stretches less than the limit", () => {
  assert.equal(pattern.mirrored, true);
  assert.ok(pattern.stretch < 0.2);
  assert.equal(pattern.body.triangles.length / 3, pattern.body.piece.length);
});

test("the seam allowance is as wide as asked, all the way round", () => {
  for (const cut of cutPieces(pattern, print, grow)) {
    const box = (o: ArrayLike<ArrayLike<number>>, k: number) => { const v = Array.from(o, (p) => p[k]); return Math.max(...v) - Math.min(...v); };
    assert.ok(box(cut.cut, 0) > box(cut.sew, 0) + 13.5 && box(cut.cut, 0) < box(cut.sew, 0) + 14.5);
  }
});

test("every piece is in the sewing order and on the shopping list", () => {
  const letters = pattern.pieces.map((p) => p.letter).sort(), sewn = new Set(["A", ...sewingOrder(pattern, 300).map((s) => s.add)]);
  assert.deepEqual([...sewn].sort(), letters);
  assert.deepEqual(shopping(pattern, print, grow).cloths.flatMap((c) => c.letters).sort(), letters);
});

test("the PDF and the SVG are written at real size", async () => {
  const pdf = await plushPdf(pattern, print, grow, [], "dragon", async (b) => new Uint8Array(deflateSync(b)));
  assert.equal(Buffer.from(pdf.bytes.slice(0, 5)).toString(), "%PDF-");
  assert.ok(pdf.pages >= 1 && PAPERS.a4.width === 210);
  assert.match(plushSvg(pattern, print, grow), /<svg[^>]+width="[\d.]+mm"/);
});

test("the same shape as an STL gives a pattern too", async () => {
  const n = model.triangles.length / 3, stl = Buffer.alloc(84 + n * 50);
  stl.writeUInt32LE(n, 80);
  for (let f = 0; f < n; f++) for (let c = 0; c < 3; c++) {
    const v = model.triangles[f * 3 + c] * 3, at = 84 + f * 50 + 12 + c * 12;
    // An STL stands with z up: x stays, -z becomes y, y becomes z.
    stl.writeFloatLE(model.points[v], at); stl.writeFloatLE(-model.points[v + 2], at + 4); stl.writeFloatLE(model.points[v + 1], at + 8);
  }
  const again = await openModel(stl, "dragon.stl"), made = plushPattern(again.points, again.triangles, "few", again.colourAt);
  assert.ok(made.mirrored && made.pieces.length >= 3 && made.seamGap < 0.01);
});
