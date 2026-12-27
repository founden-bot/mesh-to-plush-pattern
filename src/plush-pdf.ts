/**
 * A soft toy's pattern on paper: the pieces at their real size on A4 or US Letter, with the sewing line, the cutting line, the
 * seam numbers and the match marks, as a PDF, and the same pieces in one SVG for a cutting machine. ISOMORPHIC, no dependencies.
 *
 * The first pages (what to buy, what to sew first) are pictures the browser draws, since a PDF's built-in letters are Latin only
 * and the pattern is sold in Japanese, Korean and Chinese too. The pieces themselves are lines, and carry letters and numbers alone.
 */

import { lab, type PlushPattern, type PlushPiece } from "./plush-pattern.ts";

export type Paper = "a4" | "letter";
export const PAPERS: Record<Paper, { width: number; height: number; label: string }> = { a4: { width: 210, height: 297, label: "A4" }, letter: { width: 215.9, height: 279.4, label: "US Letter" } };
const MARGIN = 10, HEAD = 7, GAP = 4, LAP = 10;

export interface PlushPrint {
  /** How tall the toy is, in millimetres. */
  height: number;
  /** The strip outside the sewing line, in millimetres. */
  allowance: number;
  paper: Paper;
}

type Point = [number, number];
/** An outline moved outwards (glb-tools' geometry library does it in the browser). */
export type Grow = (outline: Point[], by: number) => Point[];

export interface CutPiece {
  piece: PlushPiece;
  /** In millimetres, turned the way it takes the least paper, its cutting line's lowest corner at 0, 0. y goes up. */
  sew: Point[];
  cut: Point[];
  width: number;
  height: number;
  place: (x: number, y: number) => Point;
}

export function cutPieces(pattern: PlushPattern, print: PlushPrint, grow: Grow): CutPiece[] {
  const { width: pw, height: ph } = PAPERS[print.paper], room = [pw - MARGIN * 2, ph - MARGIN * 2 - HEAD];
  return pattern.pieces.map((piece) => {
    const base = piece.outline.map(([x, y]): Point => [x * print.height, y * print.height]), wide = grow(base, print.allowance);
    let best = { a: 0, score: Infinity };
    // The way the fur runs stays up and down where the piece fits like that: then all pieces lie the same way on the cloth.
    const upright = Math.atan2(piece.down[0], -piece.down[1]);
    for (let i = 0; i < 36; i++) {
      const a = upright * -1 + (i * Math.PI) / 36, [w, h] = extent(wide, a), fits = w <= room[0] && h <= room[1];
      const score = (fits ? 0 : 1e7) + w * h * (i === 0 ? 0.8 : 1);
      if (score < best.score) best = { a, score };
    }
    const c = Math.cos(best.a), s = Math.sin(best.a), turned = wide.map(([x, y]): Point => [x * c - y * s, x * s + y * c]);
    const lx = Math.min(...turned.map((p) => p[0])), ly = Math.min(...turned.map((p) => p[1]));
    const place = (x: number, y: number): Point => [(x * c - y * s) * print.height - lx, (x * s + y * c) * print.height - ly];
    const cut = turned.map(([x, y]): Point => [x - lx, y - ly]);
    return { piece, place, sew: piece.outline.map(([x, y]) => place(x, y)), cut, width: Math.max(...cut.map((p) => p[0])), height: Math.max(...cut.map((p) => p[1])) };
  });
}

function extent(points: Point[], a: number): [number, number] {
  const c = Math.cos(a), s = Math.sin(a);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of points) { const u = x * c - y * s, v = x * s + y * c; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
  return [x1 - x0, y1 - y0];
}

export interface Sheet { items: { cut: CutPiece; x: number; y: number; part?: string }[] }

/** What goes on which page: rows of pieces, tallest first, and a piece larger than a page over several, to be taped together. */
export function sheets(cuts: CutPiece[], paper: Paper): Sheet[] {
  const { width: pw, height: ph } = PAPERS[paper], w = pw - MARGIN * 2, h = ph - MARGIN * 2 - HEAD, out: Sheet[] = [];
  const rows: { sheet: Sheet; y: number; height: number; x: number }[] = [], used = new Map<Sheet, number>();
  for (const cut of [...cuts].sort((a, b) => b.height - a.height)) {
    if (cut.width > w || cut.height > h) {
      const nx = Math.max(1, Math.ceil((cut.width - LAP) / (w - LAP))), ny = Math.max(1, Math.ceil((cut.height - LAP) / (h - LAP)));
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push({ items: [{ cut, x: -i * (w - LAP), y: -j * (h - LAP), part: `${j * nx + i + 1}/${nx * ny}` }] });
      continue;
    }
    let row = rows.find((r) => r.x + cut.width <= w && cut.height <= r.height);
    if (!row) {
      let sheet = [...used.keys()].find((s) => used.get(s)! + cut.height <= h);
      if (!sheet) { sheet = { items: [] }; out.push(sheet); used.set(sheet, 0); }
      row = { sheet, y: used.get(sheet)!, height: cut.height, x: 0 };
      rows.push(row);
      used.set(sheet, row.y + cut.height + GAP);
    }
    row.sheet.items.push({ cut, x: row.x, y: row.y });
    row.x += cut.width + GAP;
  }
  return out;
}

const PT = 72 / 25.4;
const n2 = (v: number) => (Math.abs(v) < 0.005 ? "0" : v.toFixed(2));
const pathOf = (points: Point[], close = true) => points.map(([x, y], i) => `${n2(x * PT)} ${n2(y * PT)} ${i ? "l" : "m"}`).join("\n") + (close ? "\nh" : "");
const text = (x: number, y: number, size: number, words: string, centre = false) => `BT /F1 ${size} Tf ${n2((x - (centre ? words.length * size * 0.278 * 0.3528 : 0)) * PT)} ${n2(y * PT)} Td (${words.replace(/[\\()]/g, "\\$&")}) Tj ET`;

/** Each seam's marks, on the flat piece: where the mark is, and which way is out. */
function marksOf({ piece, place }: CutPiece) {
  const size = piece.outline.length, at = (i: number) => piece.outline[((i % size) + size) % size];
  return piece.seams.map((seam) => {
    const spot = (along: number) => {
      const i = Math.floor(along), f = along - i, a = at(seam.from + i), b = at(seam.from + i + 1), p = place(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f);
      const u = place(...at(seam.from + i - 1)), v = place(...at(seam.from + i + 2)), l = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1;
      // The outline runs counter-clockwise, so out is on its right.
      return { at: p, out: [(v[1] - u[1]) / l, -(v[0] - u[0]) / l] as Point };
    };
    return { seam, marks: seam.marks.map(spot), label: spot(seam.marks.length % 2 ? (seam.marks[seam.marks.length >> 1] + (seam.marks[(seam.marks.length >> 1) + 1] ?? seam.count)) / 2 : seam.count / 2) };
  });
}

/** Where the letter goes: the place inside the piece farthest from its edge. */
function heart({ sew, width, height }: CutPiece): { at: Point; room: number } {
  let best = { at: [width / 2, height / 2] as Point, room: 0 };
  for (let i = 1; i < 18; i++) for (let j = 1; j < 18; j++) {
    const x = (width * i) / 18, y = (height * j) / 18;
    let inside = false, near = Infinity;
    for (let a = 0, b = sew.length - 1; a < sew.length; b = a++) {
      const [ax, ay] = sew[a], [bx, by] = sew[b];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
      near = Math.min(near, (ax - x) ** 2 + (ay - y) ** 2);
    }
    if (inside && near > best.room ** 2) best = { at: [x, y], room: Math.sqrt(near) };
  }
  return best;
}

const PALE = 0.5;

function drawPiece(item: Sheet["items"][number], print: PlushPrint, mirrored: boolean): string {
  const { cut } = item, { piece } = cut, out: string[] = ["q", `1 0 0 1 ${n2(item.x * PT)} ${n2(item.y * PT)} cm`];
  // The model's own colours, pale: where the eyes and the markings go.
  const tone = (at: number) => [0, 1, 2].map((k) => ((piece.paint.colour[at + k] / 255) * (1 - PALE) + PALE).toFixed(2)).join(" ");
  let last = "";
  for (let i = 0; i < piece.paint.at.length; i += 6) {
    const c = tone(i / 2), p = [0, 2, 4].map((k) => cut.place(piece.paint.at[i + k], piece.paint.at[i + k + 1]));
    if (c !== last) out.push(`${c} rg ${c} RG 0.3 w`);
    last = c;
    out.push(p.map(([x, y], k) => `${n2(x * PT)} ${n2(y * PT)} ${k ? "l" : "m"}`).join(" ") + " b");
  }
  out.push("0 0 0 RG 0 0 0 rg 0.9 w 1 j", pathOf(cut.cut), "S", "[4 3] 0 d 0.6 w", pathOf(cut.sew), "S", "[] 0 d");
  for (const { seam, marks, label } of marksOf(cut)) {
    for (const { at, out: o } of marks) out.push(`0.9 w ${n2(at[0] * PT)} ${n2(at[1] * PT)} m ${n2((at[0] + o[0] * print.allowance) * PT)} ${n2((at[1] + o[1] * print.allowance) * PT)} l S`);
    const [x, y] = [label.at[0] - label.out[0] * 3.4, label.at[1] - label.out[1] * 3.4];
    out.push(seam.to === null ? "0.75 0.1 0.1 rg" : "0 0 0 rg", text(x, y - 1, 8, String(seam.id), true), "0 0 0 rg");
  }
  const { at, room } = heart(cut), big = Math.max(9, Math.min(34, room * 1.5));
  out.push(text(at[0], at[1] - big * 0.12, big, piece.letter, true));
  if (room > 9) {
    out.push(text(at[0], at[1] - big * 0.12 - 5, 8, mirrored ? "x2" : "x1", true));
    const [ox, oy] = cut.place(0, 0), [tx, ty] = cut.place(piece.down[0], piece.down[1]), l = Math.hypot(tx - ox, ty - oy) || 1, d: Point = [(tx - ox) / l, (ty - oy) / l], size = Math.min(16, room * 0.8), from: Point = [at[0] + room * 0.55, at[1] + size / 2 * -d[1]], to: Point = [from[0] + d[0] * size, from[1] + d[1] * size];
    out.push(`0.7 w ${n2(from[0] * PT)} ${n2(from[1] * PT)} m ${n2(to[0] * PT)} ${n2(to[1] * PT)} l S`, `${n2((to[0] - d[0] * 2.4 - d[1] * 1.4) * PT)} ${n2((to[1] - d[1] * 2.4 + d[0] * 1.4) * PT)} m ${n2(to[0] * PT)} ${n2(to[1] * PT)} l ${n2((to[0] - d[0] * 2.4 + d[1] * 1.4) * PT)} ${n2((to[1] - d[1] * 2.4 - d[0] * 1.4) * PT)} l S`);
  }
  out.push("Q");
  return out.join("\n");
}

/** A picture that fills a page: baseline JPEG. */
export interface PagePicture { jpeg: Uint8Array; width: number; height: number }

/** `squeeze`: zlib, for the pieces' drawings, which are then a fifth as large. */
export async function plushPdf(pattern: PlushPattern, print: PlushPrint, grow: Grow, front: PagePicture[], title: string, squeeze?: (bytes: Uint8Array) => Promise<Uint8Array>): Promise<{ bytes: Uint8Array; pages: number }> {
  const { width: pw, height: ph } = PAPERS[print.paper], pages = sheets(cutPieces(pattern, print, grow), print.paper), total = pages.length + front.length;
  const encoder = new TextEncoder(), chunks: Uint8Array[] = [], offsets: number[] = [];
  let size = 0;
  const put = (part: string | Uint8Array) => { const b = typeof part === "string" ? encoder.encode(part) : part; chunks.push(b); size += b.length; };
  const object = (id: number, head: string, stream?: Uint8Array) => { offsets[id] = size; put(`${id} 0 obj\n${stream ? head.replace("<<", `<< /Length ${stream.length}`) : head}\n`); if (stream) { put("stream\n"); put(stream); put("\nendstream\n"); } put("endobj\n"); };
  put("%PDF-1.4\n%âãÏÓ\n");
  const first = 5, kids = Array.from({ length: total }, (_, i) => `${first + i * 3} 0 R`), box = `/MediaBox [0 0 ${n2(pw * PT)} ${n2(ph * PT)}]`;
  object(1, "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>");
  object(2, `<< /Type /Pages /Count ${total} /Kids [${kids.join(" ")}] >>`);
  object(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  object(4, `<< /Title <FEFF${[...title].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("")}> /Creator (Almighty, almighty.you) >>`);
  for (let i = 0; i < total; i++) {
    const id = first + i * 3, picture = front[i];
    if (picture) {
      object(id, `<< /Type /Page /Parent 2 0 R ${box} /Contents ${id + 1} 0 R /Resources << /XObject << /I ${id + 2} 0 R >> >> >>`);
      object(id + 1, "<< >>", encoder.encode(`q ${n2(pw * PT)} 0 0 ${n2(ph * PT)} 0 0 cm /I Do Q`));
      object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${picture.width} /Height ${picture.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode >>`, picture.jpeg);
      continue;
    }
    const sheet = pages[i - front.length], w = pw - MARGIN * 2, h = ph - MARGIN * 2 - HEAD, part = sheet.items[0]?.part;
    const lines = [
      "0.45 g", text(MARGIN, ph - MARGIN - 3, 8, `${i + 1} / ${total}${part ? `   ${sheet.items[0].cut.piece.letter} ${part}` : ""}`), text(pw - MARGIN - 36, ph - MARGIN - 3, 8, "100%   20 mm"),
      `0 0 0 RG 0.8 w ${n2((pw - MARGIN - 20) * PT)} ${n2((ph - MARGIN - 5) * PT)} m ${n2((pw - MARGIN) * PT)} ${n2((ph - MARGIN - 5) * PT)} l S`,
      "0 g q", `${n2(MARGIN * PT)} ${n2(MARGIN * PT)} ${n2(w * PT)} ${n2(h * PT)} re W n`, `1 0 0 1 ${n2(MARGIN * PT)} ${n2(MARGIN * PT)} cm`,
      ...sheet.items.map((item) => drawPiece(item, print, pattern.mirrored)), "Q",
      // Where two pages of one piece are laid over each other.
      ...(part ? [`0.6 G [2 2] 0 d 0.5 w ${n2(MARGIN * PT)} ${n2(MARGIN * PT)} ${n2(w * PT)} ${n2(h * PT)} re S`, `${n2((MARGIN + LAP) * PT)} ${n2((MARGIN + LAP) * PT)} ${n2((w - LAP * 2) * PT)} ${n2((h - LAP * 2) * PT)} re S [] 0 d`] : []),
    ];
    object(id, `<< /Type /Page /Parent 2 0 R ${box} /Contents ${id + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    const drawn = encoder.encode(lines.join("\n"));
    if (squeeze) object(id + 1, "<< /Filter /FlateDecode >>", await squeeze(drawn));
    else object(id + 1, "<< >>", drawn);
    object(id + 2, "<< >>");
  }
  const last = first + total * 3, table = size;
  put(`xref\n0 ${last}\n0000000000 65535 f \n${Array.from({ length: last - 1 }, (_, i) => `${String(offsets[i + 1]).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${last} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  return { bytes, pages: total };
}

/** Every piece in one drawing, in millimetres: black cutting lines a cutting machine follows, blue sewing lines, letters and seam numbers. */
export function plushSvg(pattern: PlushPattern, print: PlushPrint, grow: Grow, { paint = false, ink = true, width: wide = 600 }: { paint?: boolean; ink?: boolean; width?: number } = {}): string {
  const cuts = cutPieces(pattern, print, grow).sort((a, b) => b.height - a.height), across = Math.max(wide, ...cuts.map((c) => c.width));
  let x = 0, y = 0, row = 0;
  const parts: string[] = [];
  for (const cut of cuts) {
    if (x > 0 && x + cut.width > across) { x = 0; y += row + GAP * 2; row = 0; }
    const to = ([px, py]: Point): Point => [px + x, cut.height - py + y], d = (points: Point[]) => `M${points.map((p) => to(p).map((v) => v.toFixed(2)).join(",")).join("L")}Z`;
    let inner = "";
    if (paint) {
      const byTone = new Map<string, string>();
      for (let i = 0; i < cut.piece.paint.at.length; i += 6) {
        const c = `rgb(${[0, 1, 2].map((k) => (cut.piece.paint.colour[i / 2 + k] & 0xf0) + 8).join(",")})`, p = [0, 2, 4].map((k) => to(cut.place(cut.piece.paint.at[i + k], cut.piece.paint.at[i + k + 1])).map((v) => v.toFixed(1)).join(","));
        byTone.set(c, `${byTone.get(c) ?? ""}M${p.join("L")}Z`);
      }
      for (const [c, path] of byTone) inner += `<path d="${path}" fill="${c}" stroke="${c}" stroke-width=".4"/>`;
    }
    const { at } = heart(cut), letter = to(at);
    inner += `<path d="${d(cut.cut)}" fill="none" stroke="#000" stroke-width="${ink ? 0.4 : 0.8}"/><path d="${d(cut.sew)}" fill="none" stroke="${paint ? "#000" : "#06c"}" stroke-width="${ink ? 0.3 : 0.6}" stroke-dasharray="2 1.6"/>`;
    for (const { seam, marks, label } of marksOf(cut)) {
      for (const m of marks) { const a = to(m.at), b = to([m.at[0] + m.out[0] * print.allowance, m.at[1] + m.out[1] * print.allowance]); inner += `<path d="M${a.map((v) => v.toFixed(2)).join(",")}L${b.map((v) => v.toFixed(2)).join(",")}" stroke="#000" stroke-width="${ink ? 0.3 : 0.6}"/>`; }
      if (ink) { const l = to([label.at[0] - label.out[0] * 3.6, label.at[1] - label.out[1] * 3.6]); inner += `<text x="${l[0].toFixed(1)}" y="${(l[1] + 1).toFixed(1)}" font-size="3" text-anchor="middle" fill="${seam.to === null ? "#b11" : "#333"}">${seam.id}</text>`; }
    }
    inner += `<text x="${letter[0].toFixed(1)}" y="${(letter[1] + (ink ? 3 : 5)).toFixed(1)}" font-size="${ink ? 9 : 15}" font-weight="600" text-anchor="middle">${cut.piece.letter}</text>`;
    parts.push(`<g id="${cut.piece.letter}">${inner}</g>`);
    x += cut.width + GAP * 2;
    row = Math.max(row, cut.height);
  }
  const h = y + row;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${across.toFixed(1)}mm" height="${h.toFixed(1)}mm" viewBox="-1 -1 ${(across + 2).toFixed(1)} ${(h + 2).toFixed(1)}" font-family="Helvetica, Arial, sans-serif">${parts.join("")}</svg>`;
}

/** What is sewn to what, the longest joint first: each step adds one piece to those already sewn. */
export function sewingOrder(pattern: PlushPattern, height: number): { add: string; seams: number[]; to: string[]; length: number }[] {
  const { pieces } = pattern, done = new Set([0]), steps: ReturnType<typeof sewingOrder> = [];
  const long = (p: PlushPiece, from: number, count: number) => { let l = 0; for (let i = 0; i < count; i++) { const a = p.outline[(from + i) % p.outline.length], b = p.outline[(from + i + 1) % p.outline.length]; l += Math.hypot(a[0] - b[0], a[1] - b[1]); } return l * height; };
  while (done.size < pieces.length) {
    let best: { i: number; seams: number[]; to: Set<number>; length: number } | null = null;
    pieces.forEach((piece, i) => {
      if (done.has(i)) return;
      const with_ = piece.seams.filter((s) => s.to !== null && done.has(s.to)), length = with_.reduce((sum, s) => sum + long(piece, s.from, s.count), 0);
      if (length > (best?.length ?? 0)) best = { i, seams: with_.map((s) => s.id), to: new Set(with_.map((s) => s.to!)), length };
    });
    const found = best as { i: number; seams: number[]; to: Set<number>; length: number } | null;
    if (!found) { const i = pieces.findIndex((_, k) => !done.has(k)); done.add(i); continue; }
    done.add(found.i);
    steps.push({ add: pieces[found.i].letter, seams: found.seams.sort((a, b) => a - b), to: [...found.to].map((k) => pieces[k].letter), length: found.length });
  }
  return steps;
}

/** The seams that join the two halves. */
export const middleSeams = (pattern: PlushPattern): number[] => [...new Set(pattern.pieces.flatMap((p) => p.seams.filter((s) => s.to === null).map((s) => s.id)))].sort((a, b) => a - b);

export interface Shopping {
  /** One cloth for each colour, the largest amount first: which pieces are cut from it, and how much of it to buy, in cm. */
  cloths: { colour: [number, number, number]; letters: string[]; wide: number; long: number }[];
  /** Fibre filling, in grams, for a firm toy: about 28 g a litre. */
  stuffing: number;
}

/** What to buy. Amounts are for cutting without puzzling: each piece takes the rectangle it lies in, and a tenth on top. */
export function shopping(pattern: PlushPattern, print: PlushPrint, grow: Grow): Shopping {
  const groups: { colour: [number, number, number]; tone: [number, number, number]; letters: string[]; area: number; widest: number }[] = [], times = pattern.mirrored ? 2 : 1;
  for (const cut of cutPieces(pattern, print, grow).sort((a, b) => b.piece.area - a.piece.area)) {
    const { colour, letter } = cut.piece, tone = lab(colour, 0), room = (cut.width * cut.height * times * 1.1) / 100, wide = Math.min(cut.width, cut.height) / 10;
    // Lightness counts for half: one cloth is painted lighter where the light falls on it.
    const own = groups.find((g) => Math.hypot((g.tone[0] - tone[0]) * 0.5, g.tone[1] - tone[1], g.tone[2] - tone[2]) < 0.045);
    if (own) { own.letters.push(letter); own.area += room; own.widest = Math.max(own.widest, wide); }
    else groups.push({ colour, tone, letters: [letter], area: room, widest: wide });
  }
  const five = (v: number) => Math.max(10, Math.ceil(v / 5) * 5);
  return {
    cloths: groups.sort((a, b) => b.area - a.area).map(({ colour, letters, area, widest }) => {
      const wide = area > 5000 ? 100 : area > 700 ? 50 : 25;
      return { colour, letters: letters.sort(), wide, long: five(Math.max(area / wide, widest)) };
    }),
    stuffing: Math.max(10, Math.round((pattern.volume * (print.height / 100) ** 3 * 28) / 10) * 10),
  };
}

/** The seam the toy is turned through: the longest one that joins the halves at its back. */
export function openingSeam(pattern: PlushPattern): number | null {
  let best: { id: number; score: number } | null = null;
  for (const piece of pattern.pieces) for (const seam of piece.seams) if (seam.to === null) {
    let length = 0;
    for (let i = 0; i < seam.count; i++) { const a = piece.outline[(seam.from + i) % piece.outline.length], b = piece.outline[(seam.from + i + 1) % piece.outline.length]; length += Math.hypot(a[0] - b[0], a[1] - b[1]); }
    const score = length * (piece.middle[2] < 0 ? 3 : 1);
    if (score > (best?.score ?? 0)) best = { id: seam.id, score };
  }
  return best?.id ?? null;
}
