#!/usr/bin/env node
/**
 * node src/cli.ts toy.glb [--height 30] [--allowance 7] [--pieces colours|few] [--paper a4|letter] [--front z|-z|x|-x] [--up y|z] [--colour d2915f] [--out folder]
 * Writes <toy>.pdf (real-size sheets), <toy>.svg (for a cutting machine), <toy>-sewing.txt (what to buy, and what to sew first)
 * and <toy>-seams.jpg (the finished toy with its seams drawn on).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { deflateSync } from "node:zlib";
import { makeGrow, middleSeams, openingSeam, openModel, PAPERS, PIECE_LEVELS, plushPattern, plushPdf, plushSvg, seamPicture, sewingOrder, shopping, type Front, type Paper, type PieceLevel } from "./index.ts";

const { values: say, positionals: [file] } = parseArgs({
  allowPositionals: true,
  options: {
    height: { type: "string", default: "30" }, allowance: { type: "string", default: "7" }, pieces: { type: "string", default: "colours" }, paper: { type: "string", default: "a4" },
    front: { type: "string", default: "z" }, up: { type: "string" }, colour: { type: "string" }, out: { type: "string", default: "." },
  },
});
const tall = Number(say.height), allowance = Number(say.allowance);
if (!file || !(tall >= 10 && tall <= 100) || !(allowance >= 0 && allowance <= 20) || !(say.pieces! in PIECE_LEVELS) || !(say.paper! in PAPERS) || !["z", "-z", "x", "-x"].includes(say.front!)) {
  console.error("Usage: node src/cli.ts toy.glb [--height 30] [--allowance 7] [--pieces colours|few] [--paper a4|letter] [--front z|-z|x|-x] [--up y|z] [--colour d2915f] [--out folder]\nThe height is in centimetres, from 10 to 100. The seam allowance is in millimetres, from 0 to 20.");
  process.exit(1);
}
const name = basename(file).replace(/\.[^.]+$/, ""), ink = say.colour ? parseInt(say.colour.replace("#", ""), 16) : null;
const model = await openModel(readFileSync(file), file, { front: say.front as Front, up: say.up as "y" | "z" | undefined, colour: ink === null ? undefined : [(ink >> 16) & 255, (ink >> 8) & 255, ink & 255] });
const pattern = plushPattern(model.points, model.triangles, say.pieces as PieceLevel, model.colourAt), grow = await makeGrow();
const print = { height: tall * 10, allowance, paper: say.paper as Paper };
const pdf = await plushPdf(pattern, print, grow, [], name, async (b) => new Uint8Array(deflateSync(b)));
const { cloths, stuffing } = shopping(pattern, print, grow), opening = openingSeam(pattern), middle = middleSeams(pattern), times = pattern.mirrored ? " (cut each one twice, once mirrored)" : "";
const hex = (c: number[]) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

mkdirSync(say.out!, { recursive: true });
writeFileSync(join(say.out!, `${name}.pdf`), pdf.bytes);
writeFileSync(join(say.out!, `${name}.svg`), plushSvg(pattern, print, grow));
writeFileSync(join(say.out!, `${name}-seams.jpg`), await seamPicture(pattern));
writeFileSync(join(say.out!, `${name}-sewing.txt`), [
  `${name}, ${tall} cm tall: ${pattern.pieces.length} pattern pieces${times}`, "",
  "WHAT YOU NEED", ...cloths.map((c) => `- Cloth close to ${hex(c.colour)}, ${c.long} x ${c.wide} cm, for ${c.letters.join(", ")}`), `- Fibre filling, about ${stuffing} g`, "- Cloth with some stretch, such as minky, fleece or short fur. Woven cotton does not stretch and will wrinkle.", "",
  `SEWING ORDER${pattern.mirrored ? " (do this once for each half)" : ""}`, "Start with piece A.", ...sewingOrder(pattern, print.height).map((s, i) => `${i + 1}. Sew ${s.add} to ${s.to.join(", ")} along seam ${s.seams.join(", ")}`),
  ...(middle.length ? ["", `Then join the two halves along seam ${middle.join(", ")}.`] : []), ...(opening === null ? [] : [`Leave about 5 cm of seam ${opening} open, turn the toy right side out, fill it and close the gap by hand.`]), "",
].join("\n"));
console.log(`${name}: ${pattern.pieces.length} pattern pieces${times}, ${pattern.seams} seams, on ${pdf.pages} sheets of ${PAPERS[print.paper].label}, ${tall} cm tall.`);
console.log(`Edges that are sewn together differ by at most ${(pattern.seamGap * 100).toFixed(2)}% in length. The cloth has to stretch about ${(pattern.stretch * 100).toFixed(0)}%.`);
if (!pattern.mirrored) console.log("The left and right half do not match, so every piece is cut once. If the toy is symmetric, it may be facing another way: try --front x.");
