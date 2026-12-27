/**
 * A sewing pattern for a soft toy, out of a 3D model: the shape is made as round and simple as stuffed cloth, cut into pieces that
 * lie flat, and laid out with everything somebody at a sewing machine needs (plush-pdf.ts prints it). ISOMORPHIC, no dependencies.
 *
 * HOW. (1) The model is filled in on a grid, softened, and made the same on its left and right, since a toy is sewn as two halves
 * that are mirror images: half as many different pieces, and one long seam that closes it. (2) The half is divided into many small
 * patches that each face one way, and neighbours are joined for as long as the joined piece still lies flat with little enough
 * stretch, which is measured by really laying it flat every time. (3) The seams are smoothed on the body, so both pieces along a
 * seam get the same smoothed line. (4) Every piece is laid flat as rigidly as possible (Liu et al. 2008), which keeps the lengths of its edges.
 *
 * WHY MEASURED AND NOT GUESSED: two pieces sewn together must be equally long along their seam. What a pattern here states as its
 * stretch and its seam difference is read off the finished pieces.
 */

import { relax, surfaceNets, keepPieces } from "./surface-nets.ts";

/** How far a piece may stretch when it is laid flat (root mean square), by how many pieces the maker wants. Fleece and minky give 10 to 20%. */
export const PIECE_LEVELS = { few: 0.12, colours: 0.095 } as const;
export type PieceLevel = keyof typeof PIECE_LEVELS;

export interface Seam {
  /** The number printed on both sides of it. */
  id: number;
  /** The piece on the other side, or null on the middle seam, where the two halves meet. */
  to: number | null;
  /** Places in `outline`, from the first to the last point, in the outline's order. */
  from: number;
  count: number;
  /** The seam's points run the other way round on this piece. */
  turned: boolean;
  /** Where the match marks go: a place along `outline`, counted in points from `from`. The same places on both pieces. */
  marks: number[];
}

export interface PlushPiece {
  letter: string;
  /** The flat outline, counter-clockwise, in units of the toy's height. */
  outline: [number, number][];
  seams: Seam[];
  /** Flat triangles with the model's own colour: where the eyes and the markings go. */
  paint: { at: Float32Array; colour: Uint8Array };
  /** The cloth's colour, most of the piece's. */
  colour: [number, number, number];
  /** Down on the toy, on the flat piece: the way fur is brushed. */
  down: [number, number];
  area: number;
  /** Root mean square stretch, and the largest difference of one of its seams from the other side's. */
  stretch: number;
  /** Where on the toy it sits, for the list. */
  middle: [number, number, number];
}

export interface PlushPattern {
  pieces: PlushPiece[];
  /** The toy is two mirrored halves: every piece is cut twice, once mirrored. */
  mirrored: boolean;
  /** Width, height and depth, with the height 1. */
  size: [number, number, number];
  /** The body, its triangles by piece: for the picture on the page. */
  body: { points: Float32Array; triangles: Uint32Array; piece: Int16Array };
  /** The toy in the model's own colours, four small triangles for each of the body's (one half where it is mirrored). */
  skin: { at: Float32Array; colour: Uint8Array };
  /** The seams on the body, as pairs of points: the piece on one side, and on the other (-1 in the middle). */
  lines: Float32Array;
  seams: number;
  /** The largest difference in length between the two sides of a seam, as a part of its length. */
  seamGap: number;
  stretch: number;
  volume: number;
}

export class PlushError extends Error {}

/** The colour of the model at a place that faces a way, 0 to 255. */
export type ColourAt = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => [number, number, number];

const GRID = 58;

/* ------------------------------------------------ the body ------------------------------------------------ */

interface Field { data: Float32Array; n: [number, number, number]; low: [number, number, number]; h: number }

/** How full every grid point's surroundings are, from the triangles' crossings along z. */
function fill(points: Float32Array, triangles: Uint32Array, turn: number, shift: number, h: number, half: [number, number, number], depth: number): Field {
  const [hx, hy, hz] = half, nx = hx * 2, ny = hy, nz = hz * 2, low: [number, number, number] = [-(hx - 0.5) * h, -2.5 * h, -(hz - 0.5) * h + depth];
  const data = new Float32Array(nx * ny * nz), cos = Math.cos(turn), sin = Math.sin(turn);
  // Every column is read in four places, a quarter of a cell from its middle.
  const S = 2, wx = nx * S, wy = ny * S, step = h / S, lowX = low[0] - h / 4 + 1e-6, lowY = low[1] - h / 4 + 1.3e-6;
  const hits: { z: number; up: number }[][] = [];
  const p = (v: number): [number, number, number] => { const x = points[v * 3], y = points[v * 3 + 1], z = points[v * 3 + 2]; return [x * cos - z * sin - shift, y, x * sin + z * cos]; };
  for (let t = 0; t < triangles.length; t += 3) {
    const a = p(triangles[t]), b = p(triangles[t + 1]), c = p(triangles[t + 2]);
    const det = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(det) < 1e-14) continue;
    const x0 = Math.max(0, Math.ceil((Math.min(a[0], b[0], c[0]) - lowX) / step)), x1 = Math.min(wx - 1, Math.floor((Math.max(a[0], b[0], c[0]) - lowX) / step));
    const y0 = Math.max(0, Math.ceil((Math.min(a[1], b[1], c[1]) - lowY) / step)), y1 = Math.min(wy - 1, Math.floor((Math.max(a[1], b[1], c[1]) - lowY) / step));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const x = lowX + i * step, y = lowY + j * step;
      const u = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / det, v = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / det;
      if (u < 0 || v < 0 || u + v > 1) continue;
      (hits[j * wx + i] ??= []).push({ z: a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]), up: det > 0 ? 1 : -1 });
    }
  }
  for (let j = 0; j < wy; j++) for (let i = 0; i < wx; i++) {
    const column = hits[j * wx + i];
    if (!column) continue;
    column.sort((m, n) => m.z - n.z);
    let around = 0;
    for (let q = 0; q < column.length - 1; q++) {
      around -= column[q].up;
      if (around <= 0) continue;
      const from = (column[q].z - low[2]) / h + 0.5, to = (column[q + 1].z - low[2]) / h + 0.5;
      for (let k = Math.max(0, Math.floor(from)); k < Math.min(nz, to); k++) data[(k * ny + (j >> 1)) * nx + (i >> 1)] += Math.max(0, Math.min(k + 1, to) - Math.max(k, from)) / (S * S);
    }
  }
  return { data, n: [nx, ny, nz], low, h };
}

function soften({ data, n: [nx, ny, nz] }: Field, passes: number): void {
  const strides = [1, nx, nx * ny], line = new Float32Array(Math.max(nx, ny, nz));
  for (let pass = 0; pass < passes; pass++) for (let axis = 0; axis < 3; axis++) {
    const s = strides[axis], len = [nx, ny, nz][axis], [o1, o2] = [strides[(axis + 1) % 3], strides[(axis + 2) % 3]], [l1, l2] = [[nx, ny, nz][(axis + 1) % 3], [nx, ny, nz][(axis + 2) % 3]];
    for (let a = 0; a < l1; a++) for (let b = 0; b < l2; b++) {
      const at = a * o1 + b * o2;
      for (let i = 0; i < len; i++) line[i] = data[at + i * s];
      for (let i = 0; i < len; i++) data[at + i * s] = (line[Math.max(0, i - 1)] + 2 * line[i] + line[Math.min(len - 1, i + 1)]) / 4;
    }
  }
}

/** The upright plane the model is most alike on both sides of: how far to turn it, how far to move it, and how alike they are. */
function symmetry(points: Float32Array, triangles: Uint32Array, half: [number, number, number], h: number, depth: number): { turn: number; shift: number; alike: number } {
  const { data, n: [nx, ny, nz], low } = fill(points, triangles, 0, 0, h, half, depth);
  const full: [number, number, number][] = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (data[(k * ny + j) * nx + i] > 0.5) full.push([low[0] + i * h, j, low[2] + k * h]);
  let best = { turn: 0, shift: 0, alike: 0 };
  const every = Math.max(1, Math.floor(full.length / 6000));
  for (let degrees = -16; degrees <= 16; degrees += 2) {
    const turn = (degrees * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    for (let shift = -0.08; shift <= 0.0801; shift += h / 2) {
      let same = 0, count = 0;
      for (let q = 0; q < full.length; q += every) {
        const [x, j, z] = full[q], rx = -(x * cos - z * sin) + 2 * shift, rz = x * sin + z * cos;
        const mx = rx * cos + rz * sin, mz = -rx * sin + rz * cos, i = Math.round((mx - low[0]) / h), k = Math.round((mz - low[2]) / h);
        count++;
        if (i >= 0 && k >= 0 && i < nx && k < nz && data[(k * ny + j) * nx + i] > 0.5) same++;
      }
      // Straight on wins a near tie: a turn that gains nothing would only move the seam off the nose.
      const alike = same / Math.max(1, count) - Math.abs(degrees) * 0.0006;
      if (alike > best.alike) best = { turn, shift, alike };
    }
  }
  return best;
}

/* ------------------------------------------------ laying flat ------------------------------------------------ */

interface Flat { uv: Float64Array; /** the mesh's vertex of each */ verts: Int32Array; tris: Int32Array; loop: number[]; stretch: number; /** how far its edge is from its length on the toy, over stretches of a tenth of it */ edge: number; perimeter: number }

interface Mesh { p: Float64Array; t: Int32Array; /** the triangle across each edge (0-1, 1-2, 2-0), or -1 */ over: Int32Array; normal: Float64Array; area: Float64Array }

function meshOf(p: Float64Array, t: Int32Array): Mesh {
  const over = new Int32Array(t.length).fill(-1), seen = new Map<number, number>(), n = p.length / 3, closed = new Set<number>();
  for (let e = 0; e < t.length; e++) {
    const a = t[e], b = t[e % 3 === 2 ? e - 2 : e + 1], key = Math.min(a, b) * n + Math.max(a, b), other = seen.get(key);
    if (other === undefined) seen.set(key, e);
    else if (closed.has(key)) { const first = over[other]; if (first >= 0) { over[other] = -1; } }
    else { over[e] = (other / 3) | 0; over[other] = (e / 3) | 0; closed.add(key); }
  }
  const mesh: Mesh = { p, t, over, normal: new Float64Array(t.length), area: new Float64Array(t.length / 3) };
  measure(mesh);
  return mesh;
}

/** Areas, and normals smoothed over the corners so the grid's steps do not show in them. */
function measure({ p, t, normal, area }: Mesh): void {
  const at = new Float64Array(p.length);
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    area[i / 3] = Math.hypot(n[0], n[1], n[2]) / 2;
    for (const o of [a, b, c]) for (let k = 0; k < 3; k++) at[o + k] += n[k];
  }
  for (let i = 0; i < t.length; i += 3) {
    let s = 0;
    for (let k = 0; k < 3; k++) { normal[i + k] = at[t[i] * 3 + k] + at[t[i + 1] * 3 + k] + at[t[i + 2] * 3 + k]; s += normal[i + k] ** 2; }
    s = Math.sqrt(s) || 1;
    for (let k = 0; k < 3; k++) normal[i + k] /= s;
  }
}

/** Lay some triangles of the mesh flat, or null where they do not hang together as one piece without holes. */
function layFlat(mesh: Mesh, list: readonly number[], rounds: number, rim = 1): Flat | null {
  const { p, t } = mesh, local = new Map<number, number>(), verts: number[] = [], tris = new Int32Array(list.length * 3);
  for (let f = 0; f < list.length; f++) for (let k = 0; k < 3; k++) {
    const v = t[list[f] * 3 + k];
    let l = local.get(v);
    if (l === undefined) { l = verts.length; local.set(v, l); verts.push(v); }
    tris[f * 3 + k] = l;
  }
  const n = verts.length, edges = new Map<number, number>();
  for (let e = 0; e < tris.length; e++) { const a = tris[e], b = tris[e % 3 === 2 ? e - 2 : e + 1]; edges.set(a * n + b, e); }
  const after = new Int32Array(n).fill(-1);
  let borders = 0, inner = 0;
  for (const key of edges.keys()) {
    const a = Math.floor(key / n), b = key % n;
    if (edges.has(b * n + a)) { inner++; continue; }
    if (after[a] >= 0) return null;
    after[a] = b;
    borders++;
  }
  if (borders < 3 || n - (inner / 2 + borders) + list.length !== 1) return null;
  const loop: number[] = [], start = after.findIndex((b) => b >= 0);
  for (let v = start; ; v = after[v]) { loop.push(v); if (after[v] === start) break; if (loop.length > borders) return null; }
  if (loop.length !== borders) return null;

  // Each triangle in its own plane, and how stiff each of its edges is.
  const own = new Float64Array(list.length * 6), stiff = new Float64Array(list.length * 3);
  let total = 0, nx = 0, ny = 0, nz = 0;
  for (let f = 0; f < list.length; f++) {
    const [a, b, c] = [verts[tris[f * 3]] * 3, verts[tris[f * 3 + 1]] * 3, verts[tris[f * 3 + 2]] * 3];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const l = Math.hypot(ux, uy, uz) || 1e-9, x = (ux * vx + uy * vy + uz * vz) / l, y = Math.max(1e-9, (2 * mesh.area[list[f]]) / l);
    own.set([0, 0, l, 0, x, y], f * 6);
    const cot = (px: number, py: number, qx: number, qy: number) => Math.min(8, Math.max(0.03, (px * qx + py * qy) / Math.max(1e-12, Math.abs(px * qy - py * qx))));
    stiff[f * 3] = cot(-x, -y, l - x, -y); stiff[f * 3 + 1] = cot(l, 0, x, y); stiff[f * 3 + 2] = cot(-l, 0, x - l, y);
    const w = mesh.area[list[f]], o = list[f] * 3;
    total += w; nx += mesh.normal[o] * w; ny += mesh.normal[o + 1] * w; nz += mesh.normal[o + 2] * w;
  }
  // The edge is what gets sewn, so it is held to its length harder than the inside, which cloth eases.
  if (rim > 1) for (let e = 0; e < tris.length; e++) if (!edges.has(tris[e % 3 === 2 ? e - 2 : e + 1] * n + tris[e])) stiff[e] = Math.max(stiff[e], 0.3) * rim;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;

  // The stiffness of every edge, kept by row.
  const degree = new Int32Array(n + 1);
  const pairs = new Map<number, number>();
  for (let e = 0; e < tris.length; e++) { const a = tris[e], b = tris[e % 3 === 2 ? e - 2 : e + 1]; for (const key of [a * n + b, b * n + a]) pairs.set(key, (pairs.get(key) ?? 0) + stiff[e]); }
  for (const key of pairs.keys()) degree[Math.floor(key / n) + 1]++;
  for (let v = 0; v < n; v++) degree[v + 1] += degree[v];
  const near = new Int32Array(pairs.size), weight = new Float64Array(pairs.size), sum = new Float64Array(n), put = degree.slice(0, n);
  for (const [key, w] of pairs) { const a = Math.floor(key / n); near[put[a]] = key % n; weight[put[a]++] = w; sum[a] += w; }

  // The start: seen straight on where all of it faces one way, otherwise its edge on a circle and every other point between its neighbours.
  const uv = new Float64Array(n * 2);
  let facing = 1;
  for (const f of list) facing = Math.min(facing, mesh.normal[f * 3] * nx + mesh.normal[f * 3 + 1] * ny + mesh.normal[f * 3 + 2] * nz);
  if (facing > 0.15) {
    const [ax, ay, az] = Math.abs(ny) < 0.9 ? [nz, 0, -nx] : [0, -nz, ny], al = Math.hypot(ax, ay, az), ex = ax / al, ey = ay / al, ez = az / al;
    const fx = ny * ez - nz * ey, fy = nz * ex - nx * ez, fz = nx * ey - ny * ex;
    for (let v = 0; v < n; v++) { const o = verts[v] * 3; uv[v * 2] = p[o] * ex + p[o + 1] * ey + p[o + 2] * ez; uv[v * 2 + 1] = p[o] * fx + p[o + 1] * fy + p[o + 2] * fz; }
  } else {
    let round = 0;
    const along = loop.map((v, i) => { const o = verts[v] * 3, q = verts[loop[(i + 1) % loop.length]] * 3, at = round; round += Math.hypot(p[o] - p[q], p[o + 1] - p[q + 1], p[o + 2] - p[q + 2]); return at; });
    const radius = Math.sqrt(total / Math.PI), fixed = new Uint8Array(n);
    loop.forEach((v, i) => { const a = (along[i] / round) * 2 * Math.PI; uv[v * 2] = radius * Math.cos(a); uv[v * 2 + 1] = radius * Math.sin(a); fixed[v] = 1; });
    for (let pass = 0; pass < 400; pass++) {
      let moved = 0;
      for (let v = 0; v < n; v++) {
        if (fixed[v]) continue;
        let x = 0, y = 0;
        for (let e = degree[v]; e < degree[v + 1]; e++) { x += uv[near[e] * 2]; y += uv[near[e] * 2 + 1]; }
        const count = degree[v + 1] - degree[v], dx = x / count - uv[v * 2], dy = y / count - uv[v * 2 + 1];
        uv[v * 2] += 1.7 * dx; uv[v * 2 + 1] += 1.7 * dy;
        moved = Math.max(moved, Math.abs(dx) + Math.abs(dy));
      }
      if (moved < radius * 1e-4) break;
    }
  }

  // As rigid as possible: turn every triangle to fit where it lies, then move the corners to fit the turned triangles.
  const b = new Float64Array(n * 2), r = new Float64Array(n * 2), d = new Float64Array(n * 2), q = new Float64Array(n * 2);
  const times = (x: Float64Array, out: Float64Array) => {
    for (let v = 0; v < n; v++) {
      let sx = sum[v] * x[v * 2], sy = sum[v] * x[v * 2 + 1];
      for (let e = degree[v]; e < degree[v + 1]; e++) { sx -= weight[e] * x[near[e] * 2]; sy -= weight[e] * x[near[e] * 2 + 1]; }
      out[v * 2] = sx; out[v * 2 + 1] = sy;
    }
  };
  for (let round = 0; round < rounds; round++) {
    b.fill(0);
    for (let f = 0; f < list.length; f++) {
      let c = 0, s = 0;
      for (let k = 0; k < 3; k++) {
        const l = (k + 1) % 3, i = tris[f * 3 + k], j = tris[f * 3 + l], w = stiff[f * 3 + k];
        const ex = own[f * 6 + k * 2] - own[f * 6 + l * 2], ey = own[f * 6 + k * 2 + 1] - own[f * 6 + l * 2 + 1], gx = uv[i * 2] - uv[j * 2], gy = uv[i * 2 + 1] - uv[j * 2 + 1];
        c += w * (ex * gx + ey * gy); s += w * (ex * gy - ey * gx);
      }
      const len = Math.hypot(c, s) || 1;
      c /= len; s /= len;
      for (let k = 0; k < 3; k++) {
        const l = (k + 1) % 3, i = tris[f * 3 + k], j = tris[f * 3 + l], w = stiff[f * 3 + k];
        const ex = own[f * 6 + k * 2] - own[f * 6 + l * 2], ey = own[f * 6 + k * 2 + 1] - own[f * 6 + l * 2 + 1], rx = w * (c * ex - s * ey), ry = w * (s * ex + c * ey);
        b[i * 2] += rx; b[i * 2 + 1] += ry; b[j * 2] -= rx; b[j * 2 + 1] -= ry;
      }
    }
    times(uv, q);
    let rr = 0;
    for (let i = 0; i < r.length; i++) { r[i] = b[i] - q[i]; d[i] = r[i] / sum[i >> 1]; rr += r[i] * d[i]; }
    const enough = rr * 1e-5;
    for (let pass = 0; pass < 60 && rr > enough && rr > 1e-18; pass++) {
      times(d, q);
      let dq = 0;
      for (let i = 0; i < d.length; i++) dq += d[i] * q[i];
      const alpha = rr / (dq || 1);
      let next = 0;
      for (let i = 0; i < d.length; i++) { uv[i] += alpha * d[i]; r[i] -= alpha * q[i]; next += (r[i] * r[i]) / sum[i >> 1]; }
      for (let i = 0; i < d.length; i++) d[i] = r[i] / sum[i >> 1] + (next / rr) * d[i];
      rr = next;
    }
  }

  let bad = 0, perimeter = 0;
  for (let f = 0; f < list.length; f++) {
    const [i, j, k] = [tris[f * 3], tris[f * 3 + 1], tris[f * 3 + 2]], l = own[f * 6 + 2], x = own[f * 6 + 4], y = own[f * 6 + 5];
    const ax = (uv[j * 2] - uv[i * 2]) / l, ay = (uv[j * 2 + 1] - uv[i * 2 + 1]) / l, bx = (uv[k * 2] - uv[i * 2] - ax * x) / y, by = (uv[k * 2 + 1] - uv[i * 2 + 1] - ay * x) / y;
    const E = (ax + by) / 2, F = (ax - by) / 2, G = (ay + bx) / 2, H = (ay - bx) / 2, Q = Math.hypot(E, H), R = Math.hypot(F, G);
    // A triangle folded over counts as wholly wrong.
    const worst = Q - R <= 0 ? 1.5 : Math.max(Math.abs(Q + R - 1), Math.abs(Q - R - 1));
    bad += worst * worst * mesh.area[list[f]];
  }
  const real: number[] = [], flat: number[] = [];
  for (let i = 0; i < loop.length; i++) {
    const i1 = loop[i], i2 = loop[(i + 1) % loop.length], u = verts[i1] * 3, v = verts[i2] * 3, length = Math.hypot(p[u] - p[v], p[u + 1] - p[v + 1], p[u + 2] - p[v + 2]);
    perimeter += length;
    real.push(length); flat.push(Math.hypot(uv[i1 * 2] - uv[i2 * 2], uv[i1 * 2 + 1] - uv[i2 * 2 + 1]));
  }
  const run = Math.max(3, Math.round(loop.length / 10));
  let edge = 0;
  for (let i = 0; i < loop.length; i += Math.max(1, run >> 1)) { let a = 0, c = 0; for (let k = 0; k < run; k++) { a += real[(i + k) % loop.length]; c += flat[(i + k) % loop.length]; } edge = Math.max(edge, Math.abs(c / (a || 1) - 1)); }
  return { uv, verts: Int32Array.from(verts), tris, loop, stretch: Math.sqrt(bad / total), edge, perimeter };
}

/* ------------------------------------------------ dividing into pieces ------------------------------------------------ */

/** Patches that each face one way: grown from seeds, and the seeds moved to where their patch is best, a few times. */
function patches(mesh: Mesh, want: number, cloth: Int32Array): Int32Array {
  const { t, over, normal, area, p } = mesh, n = t.length / 3, label = new Int32Array(n).fill(-1);
  const middle = (f: number, k: number) => (p[t[f * 3] * 3 + k] + p[t[f * 3 + 1] * 3 + k] + p[t[f * 3 + 2] * 3 + k]) / 3;
  let seeds: number[] = [0];
  const far = new Float64Array(n).fill(Infinity);
  while (seeds.length < want) {
    const s = seeds[seeds.length - 1];
    let next = 0, most = -1;
    for (let f = 0; f < n; f++) {
      const d = (middle(f, 0) - middle(s, 0)) ** 2 + (middle(f, 1) - middle(s, 1)) ** 2 + (middle(f, 2) - middle(s, 2)) ** 2 + 0.06 * (1 - (normal[f * 3] * normal[s * 3] + normal[f * 3 + 1] * normal[s * 3 + 1] + normal[f * 3 + 2] * normal[s * 3 + 2]));
      if (d < far[f]) far[f] = d;
      if (far[f] > most) { most = far[f]; next = f; }
    }
    seeds.push(next);
  }
  let aims = seeds.map((s) => [normal[s * 3], normal[s * 3 + 1], normal[s * 3 + 2]]);
  const span = 1 / Math.sqrt(want / 2.2);
  for (let turn = 0; turn < 7; turn++) {
    label.fill(-1);
    const heap: [number, number, number][] = [];
    const push = (item: [number, number, number]) => { let i = heap.length; heap.push(item); while (i > 0) { const up = (i - 1) >> 1; if (heap[up][0] <= item[0]) break; heap[i] = heap[up]; i = up; } heap[i] = item; };
    const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= last[0]) break; heap[i] = heap[c]; i = c; } heap[i] = last; } return top; };
    const cost = (f: number, s: number) => {
      const a = aims[s], o = seeds[s], turned = (normal[f * 3] - a[0]) ** 2 + (normal[f * 3 + 1] - a[1]) ** 2 + (normal[f * 3 + 2] - a[2]) ** 2;
      const away = (middle(f, 0) - middle(o, 0)) ** 2 + (middle(f, 1) - middle(o, 1)) ** 2 + (middle(f, 2) - middle(o, 2)) ** 2;
      return turned + 0.35 * (away / (span * span));
    };
    seeds.forEach((s, i) => push([0, s, i]));
    while (heap.length) {
      const [, f, s] = pop();
      if (label[f] >= 0) continue;
      label[f] = s;
      for (let k = 0; k < 3; k++) { const g = over[f * 3 + k]; if (g >= 0 && label[g] < 0 && cloth[g] === cloth[f]) push([cost(g, s), g, s]); }
    }
    const sums = seeds.map(() => [0, 0, 0]);
    for (let f = 0; f < n; f++) if (label[f] >= 0) for (let k = 0; k < 3; k++) sums[label[f]][k] += normal[f * 3 + k] * area[f];
    aims = sums.map((v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return v.map((x) => x / l); });
    if (turn === 6) break;
    const best = seeds.map(() => Infinity), next = [...seeds], centre = seeds.map(() => [0, 0, 0, 0]);
    for (let f = 0; f < n; f++) if (label[f] >= 0) { const c = centre[label[f]]; for (let k = 0; k < 3; k++) c[k] += middle(f, k) * area[f]; c[3] += area[f]; }
    for (let f = 0; f < n; f++) {
      const s = label[f];
      if (s < 0) continue;
      const c = centre[s], a = aims[s], d = ((middle(f, 0) - c[0] / c[3]) ** 2 + (middle(f, 1) - c[1] / c[3]) ** 2 + (middle(f, 2) - c[2] / c[3]) ** 2) / (span * span) + (1 - (normal[f * 3] * a[0] + normal[f * 3 + 1] * a[1] + normal[f * 3 + 2] * a[2]));
      if (d < best[s]) { best[s] = d; next[s] = f; }
    }
    seeds = next;
  }
  // What no seed reached (a part of its own) goes with nothing: it is given a patch.
  let extra = seeds.length;
  for (let f = 0; f < n; f++) if (label[f] < 0) {
    const queue = [f];
    label[f] = extra;
    while (queue.length) { const g = queue.pop()!; for (let k = 0; k < 3; k++) { const o = over[g * 3 + k]; if (o >= 0 && label[o] < 0 && cloth[o] === cloth[f]) { label[o] = extra; queue.push(o); } } }
    extra++;
  }
  return label;
}

/** Takes teeth off the edges between patches: a triangle with two sides on another patch goes over to it. */
function evenOut({ over }: Mesh, label: Int32Array): void {
  for (let pass = 0; pass < 12; pass++) {
    let moved = 0;
    for (let f = 0; f < label.length; f++) {
      const [a, b, c] = [0, 1, 2].map((k) => (over[f * 3 + k] < 0 ? -1 : label[over[f * 3 + k]]));
      const to = a === b || a === c ? a : b === c ? b : -1;
      if (to >= 0 && to !== label[f]) { label[f] = to; moved++; }
    }
    if (!moved) break;
  }
}

export const lab = (c: ArrayLike<number>, at: number): [number, number, number] => {
  const [r, g, b] = [0, 1, 2].map((k) => { const v = c[at + k] / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459255 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  // Shadows painted into a crease are not another cloth, so lightness counts for less than colour.
  return [0.34 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s), 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};

/** Which cloth every triangle is cut from. Anything smaller than a patch worth cutting (an eye, a mouth) is left to the piece around it. */
function cloths({ over, area }: Mesh, colours: Uint8Array): Int32Array {
  const n = area.length, at = Float64Array.from({ length: n * 3 }), apart = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number) => (a[i] - b[j]) ** 2 + (a[i + 1] - b[j + 1]) ** 2 + (a[i + 2] - b[j + 2]) ** 2;
  let total = 0;
  for (let f = 0; f < n; f++) { at.set(lab(colours, f * 3), f * 3); total += area[f]; }
  // A softened colour, so the weave and the shading of single triangles do not count.
  for (let pass = 0; pass < 3; pass++) { const was = at.slice(); for (let f = 0; f < n; f++) for (let c = 0; c < 3; c++) { let sum = was[f * 3 + c] * 2, count = 2; for (let k = 0; k < 3; k++) { const g = over[f * 3 + k]; if (g >= 0 && apart(was, f * 3, was, g * 3) < 0.004) { sum += was[g * 3 + c]; count++; } } at[f * 3 + c] = sum / count; } }
  let means: number[][] = [[at[0], at[1], at[2]]];
  while (means.length < 9) { let far = -1, next = 0; for (let f = 0; f < n; f++) { const d = Math.min(...means.map((m) => apart(at, f * 3, m, 0))); if (d > far) { far = d; next = f; } } means.push([at[next * 3], at[next * 3 + 1], at[next * 3 + 2]]); }
  const cloth = new Int32Array(n);
  let weights: number[] = [];
  for (let pass = 0; pass < 14; pass++) {
    const sums = means.map(() => [0, 0, 0, 0]);
    for (let f = 0; f < n; f++) { let best = 0, least = Infinity; for (let m = 0; m < means.length; m++) { const d = apart(at, f * 3, means[m], 0); if (d < least) { least = d; best = m; } } cloth[f] = best; const s = sums[best]; for (let k = 0; k < 3; k++) s[k] += at[f * 3 + k] * area[f]; s[3] += area[f]; }
    means = means.map((m, i) => (sums[i][3] ? [0, 1, 2].map((k) => sums[i][k] / sums[i][3]) : m));
    weights = sums.map((s) => s[3]);
    // Two that look alike are one cloth.
    if (pass > 5) for (let a = 0; a < means.length; a++) for (let b = means.length - 1; b > a; b--) if (apart(means[a], 0, means[b], 0) < 0.085 ** 2 || !weights[b]) { if (weights[b]) means[a] = means[a].map((v, k) => (v * weights[a] + means[b][k] * weights[b]) / (weights[a] + weights[b])); weights[a] += weights[b]; means.splice(b, 1); weights.splice(b, 1); }
  }
  for (let f = 0; f < n; f++) { let least = Infinity; for (let m = 0; m < means.length; m++) { const d = apart(at, f * 3, means[m], 0); if (d < least) { least = d; cloth[f] = m; } } }
  // The line between two cloths is drawn smooth: every triangle goes with most of what lies around it.
  let share = means.map((_, m) => Float32Array.from(cloth, (c) => (c === m ? 1 : 0)));
  for (let pass = 0; pass < 14; pass++) share = share.map((was) => { const next = new Float32Array(n); for (let f = 0; f < n; f++) { let sum = was[f] * area[f], w = area[f]; for (let k = 0; k < 3; k++) { const g = over[f * 3 + k]; if (g >= 0) { sum += was[g] * area[g]; w += area[g]; } } next[f] = sum / (w || 1); } return next; });
  for (let f = 0; f < n; f++) for (let m = 0; m < share.length; m++) if (share[m][f] > share[cloth[f]][f]) cloth[f] = m;
  // Islands too small to cut, the smallest first.
  for (let round = 0; round < 60; round++) {
    const island = new Int32Array(n).fill(-1), found: { size: number; list: number[] }[] = [];
    for (let f = 0; f < n; f++) if (island[f] < 0) { const list = [f]; island[f] = found.length; let size = 0; for (let i = 0; i < list.length; i++) { size += area[list[i]]; for (let k = 0; k < 3; k++) { const g = over[list[i] * 3 + k]; if (g >= 0 && island[g] < 0 && cloth[g] === cloth[f]) { island[g] = found.length; list.push(g); } } } found.push({ size, list }); }
    const small = found.filter((i) => i.size < total * 0.02).sort((a, b) => a.size - b.size)[0];
    if (!small || found.length === 1) break;
    const beside = new Map<number, number>();
    for (const f of small.list) for (let k = 0; k < 3; k++) { const g = over[f * 3 + k]; if (g >= 0 && cloth[g] !== cloth[f]) beside.set(cloth[g], (beside.get(cloth[g]) ?? 0) + 1); }
    const to = [...beside].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (to === undefined) { small.size = Infinity; break; }
    for (const f of small.list) cloth[f] = to;
  }
  return cloth;
}

const listsOf = (label: Int32Array) => {
  const lists = new Map<number, number[]>();
  for (let f = 0; f < label.length; f++) { const l = lists.get(label[f]); if (l) l.push(f); else lists.set(label[f], [f]); }
  return lists;
};

/** Patches that do not lie flat as one piece are halved until they do. */
function whole(mesh: Mesh, label: Int32Array): void {
  let next = Math.max(...label) + 1;
  const { t, p, over } = mesh;
  const queue = [...listsOf(label).values()];
  while (queue.length) {
    const list = queue.pop()!;
    if (list.length < 2 || layFlat(mesh, list, 0)) continue;
    const inside = new Set(list), middle = (f: number) => [0, 1, 2].map((k) => (p[t[f * 3] * 3 + k] + p[t[f * 3 + 1] * 3 + k] + p[t[f * 3 + 2] * 3 + k]) / 3);
    const a = middle(list[0]);
    let s0 = list[0], s1 = list[0], d0 = -1, d1 = -1;
    for (const f of list) { const m = middle(f), d = (m[0] - a[0]) ** 2 + (m[1] - a[1]) ** 2 + (m[2] - a[2]) ** 2; if (d > d0) { d0 = d; s0 = f; } }
    const b = middle(s0);
    for (const f of list) { const m = middle(f), d = (m[0] - b[0]) ** 2 + (m[1] - b[1]) ** 2 + (m[2] - b[2]) ** 2; if (d > d1) { d1 = d; s1 = f; } }
    const side = new Map<number, number>([[s0, 0], [s1, 1]]);
    let front = [s0, s1];
    while (front.length) { const then: number[] = []; for (const f of front) for (let k = 0; k < 3; k++) { const g = over[f * 3 + k]; if (g >= 0 && inside.has(g) && !side.has(g)) { side.set(g, side.get(f)!); then.push(g); } } front = then; }
    const halves: number[][] = [[], [], []];
    for (const f of list) halves[side.get(f) ?? 2].push(f);
    for (const h of halves.slice(1)) if (h.length) { for (const f of h) label[f] = next; next++; }
    for (const h of halves) if (h.length) queue.push(h);
    if (next > 400) return;
  }
}

/** How far up the toy one piece may reach, as a part of its height. Without it an ear, an arm and a leg of one colour became one
 *  long strip that lies flat and that nobody could sew. */
const REACH = { few: 0.78, colours: 0.5 } as const;

/** Join neighbours for as long as the joined piece still lies flat well enough, the best joint first. */
function join(mesh: Mesh, label: Int32Array, limit: number, reach: number, cloth: Int32Array | null): void {
  const { t, p, over, area } = mesh, lists = listsOf(label), flats = new Map<number, Flat>();
  for (const [l, list] of lists) { const flat = layFlat(mesh, list, 6); if (flat) flats.set(l, flat); }
  let total = 0;
  for (const a of area) total += a;
  const size = (l: number) => lists.get(l)!.reduce((s, f) => s + area[f], 0);
  let low = Infinity, high = -Infinity;
  for (let v = 1; v < p.length; v += 3) { low = Math.min(low, p[v]); high = Math.max(high, p[v]); }
  const rises = (list: number[]) => { let a = Infinity, b = -Infinity; for (const f of list) for (let k = 0; k < 3; k++) { const y = p[t[f * 3 + k] * 3 + 1]; a = Math.min(a, y); b = Math.max(b, y); } return (b - a) / (high - low); };
  const tried = new Map<string, { score: number; a: number; b: number } | null>();
  const shared = () => {
    const out = new Map<string, number>();
    for (let e = 0; e < over.length; e++) {
      const g = over[e], f = (e / 3) | 0;
      if (g <= f || label[f] === label[g] || (cloth && cloth[f] !== cloth[g])) continue;
      const a = t[e] * 3, b = t[e % 3 === 2 ? e - 2 : e + 1] * 3, key = `${Math.min(label[f], label[g])},${Math.max(label[f], label[g])}`;
      out.set(key, (out.get(key) ?? 0) + Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]));
    }
    return out;
  };
  for (;;) {
    let best: { score: number; a: number; b: number } | null = null;
    for (const [key, length] of shared()) {
      let found = tried.get(key);
      if (found === undefined) {
        const [a, b] = key.split(",").map(Number), fa = flats.get(a), fb = flats.get(b), small = Math.min(size(a), size(b)) / total;
        // The last round takes in scraps alone, whatever cloth they are next to.
        if (!cloth && small > 0.013) { tried.set(key, null); continue; }
        const both = [...lists.get(a)!, ...lists.get(b)!];
        if (small > 0.02 && rises(both) > reach) { tried.set(key, null); continue; }
        const flat = layFlat(mesh, both, 8);
        // A scrap no larger than a fingernail is worth taking in even where it stretches a little more.
        const allow = !cloth ? (small < 0.004 ? 9 : limit * 3) : limit * (small < 0.012 ? 1.7 : small < 0.03 ? 1.25 : 1);
        const worst = flat ? Math.max(flat.stretch, flat.edge * 0.62) : Infinity;
        found = worst < allow ? { score: worst / allow - 1.1 * (length / Math.min(fa?.perimeter ?? length, fb?.perimeter ?? length)) - (small < 0.012 ? 0.5 : 0), a, b } : null;
        tried.set(key, found);
      }
      if (found && (!best || found.score < best.score)) best = found;
    }
    if (!best) break;
    const { a, b } = best, list = [...lists.get(a)!, ...lists.get(b)!];
    for (const f of lists.get(b)!) label[f] = a;
    lists.set(a, list);
    lists.delete(b);
    flats.delete(b);
    const flat = layFlat(mesh, list, 8);
    if (flat) flats.set(a, flat);
    for (const key of [...tried.keys()]) { const [x, y] = key.split(",").map(Number); if (x === a || y === a || x === b || y === b) tried.delete(key); }
  }
}

/** Smooths the lines between the pieces on the body itself, so both sides of a seam keep one line. The middle stays in the middle. */
function smoothSeams(mesh: Mesh, label: Int32Array, mirrored: boolean, passes: number): void {
  const { p, t, over } = mesh, n = p.length / 3, along: number[][] = Array.from({ length: n }, () => []), near: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (let e = 0; e < over.length; e++) {
    const g = over[e], f = (e / 3) | 0, a = t[e], b = t[e % 3 === 2 ? e - 2 : e + 1];
    near[a].add(b); near[b].add(a);
    if (g < 0 || (label[f] !== label[g] && f < g)) { along[a].push(b); along[b].push(a); }
  }
  const next = new Float64Array(p.length);
  for (let pass = 0; pass < passes; pass++) {
    next.set(p);
    for (let v = 0; v < n; v++) {
      const line = along[v], around = line.length === 2 ? line : line.length === 0 ? [...near[v]] : null;
      if (!around || !around.length) continue;
      const strength = line.length ? 0.5 : pass % 2 ? -0.32 : 0.3;
      for (let k = 0; k < 3; k++) { let mean = 0; for (const u of around) mean += p[u * 3 + k]; next[v * 3 + k] = p[v * 3 + k] + strength * (mean / around.length - p[v * 3 + k]); }
      if (mirrored && Math.abs(p[v * 3]) < 1e-9) next[v * 3] = 0;
    }
    p.set(next);
  }
  measure(mesh);
}

/* ------------------------------------------------ the pattern ------------------------------------------------ */

/** The triangles that hang together edge to edge in the largest part: a sliver left at the cut through the middle is no piece. */
function largest(t: number[]): number[] {
  const seen = new Map<string, number>(), group = Int32Array.from({ length: t.length / 3 }, (_, i) => i), root = (i: number): number => { while (group[i] !== i) { group[i] = group[group[i]]; i = group[i]; } return i; };
  for (let e = 0; e < t.length; e++) { const a = t[e], b = t[e % 3 === 2 ? e - 2 : e + 1], key = `${Math.min(a, b)},${Math.max(a, b)}`, f = Math.floor(e / 3), g = seen.get(key); if (g === undefined) seen.set(key, f); else group[root(f)] = root(g); }
  const count = new Map<number, number>();
  for (let f = 0; f < group.length; f++) count.set(root(f), (count.get(root(f)) ?? 0) + 1);
  const most = Math.max(...count.values());
  return t.filter((_, i) => count.get(root(Math.floor(i / 3)))! >= most * 0.2);
}

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const letterOf = (i: number) => (i < LETTERS.length ? LETTERS[i] : LETTERS[Math.floor(i / LETTERS.length) - 1] + LETTERS[i % LETTERS.length]);

/** `points` face +Z and stand on y = 0. `colourAt` is asked at places of the model as it came. */
/**
 * Two edges that are sewn together are drawn equally long. Laying a round piece flat stretches one side of a seam and squeezes the
 * other, by up to 15% on a real toy, and whoever sews it would have to ease that in. Here both sides move to the length halfway,
 * step by step, as smooth bends of the outline (its corners move with it), and the paint moves along.
 */
function evenSeams(pieces: PlushPiece[]): void {
  const was = pieces.map((p) => p.outline.map(([x, y]): [number, number] => [x, y])), gap = (o: [number, number][], i: number) => { const a = o[i], b = o[(i + 1) % o.length]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  const want = was.map((o) => o.map((_, i) => gap(o, i))), first = new Map<number, { piece: number; seam: Seam }>();
  pieces.forEach((piece, i) => { for (const seam of piece.seams) {
    const other = seam.to === null ? undefined : first.get(seam.id);
    if (!other) { first.set(seam.id, { piece: i, seam }); continue; }
    if (other.seam.count !== seam.count) continue;
    // Both outlines run counter-clockwise, so the same seam is walked in opposite directions.
    for (let k = 0; k < seam.count; k++) {
      const a = (other.seam.from + k) % was[other.piece].length, b = (seam.from + seam.count - 1 - k) % was[i].length, half = (want[other.piece][a] + want[i][b]) / 2;
      want[other.piece][a] = want[i][b] = half;
    }
  } });
  pieces.forEach((piece, i) => {
    const o = piece.outline, n = o.length, base = was[i], aim = want[i];
    for (let round = 0; round < 900; round++) {
      for (let k = 0; k < n; k++) {
        const a = o[k], b = o[(k + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1e-9, by = ((l - aim[k]) / l) * 0.5;
        a[0] += dx * by; a[1] += dy * by; b[0] -= dx * by; b[1] -= dy * by;
      }
      // What moved, moved as a bend and not as a kink; the last rounds set the lengths alone.
      if (round < 780 && round % 2 === 0) {
        const d = o.map((q, k): [number, number] => [q[0] - base[k][0], q[1] - base[k][1]]);
        for (let k = 0; k < n; k++) for (const c of [0, 1]) o[k][c] = base[k][c] + d[k][c] * 0.5 + (d[(k + 1) % n][c] + d[(k + n - 1) % n][c]) * 0.25;
      }
    }
    const { at } = piece.paint, moved = o.map((q, k) => [q[0] - base[k][0], q[1] - base[k][1]]), known = new Map<string, [number, number]>();
    for (let v = 0; v < at.length; v += 2) {
      const x = at[v], y = at[v + 1], key = `${x.toFixed(5)},${y.toFixed(5)}`;
      let to = known.get(key);
      if (!to) {
        let sum = 0, sx = 0, sy = 0;
        for (let k = 0; k < n; k++) { const w = 1 / (((base[k][0] - x) ** 2 + (base[k][1] - y) ** 2) ** 1.5 + 1e-9); sum += w; sx += w * moved[k][0]; sy += w * moved[k][1]; }
        known.set(key, (to = [x + sx / sum, y + sy / sum]));
      }
      at[v] = to[0]; at[v + 1] = to[1];
    }
  });
}

export function plushPattern(points: Float32Array, triangles: Uint32Array, level: PieceLevel, colourAt: ColourAt): PlushPattern {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i++) { const k = i % 3; low[k] = Math.min(low[k], points[i]); high[k] = Math.max(high[k], points[i]); }
  const long = Math.max(...high.map((v, k) => v - low[k]));
  if (!(long > 0)) throw new PlushError("There is no shape in this file.");
  // The longest side is 1 while it is worked on.
  const own = new Float32Array(points.length), shiftX = (low[0] + high[0]) / 2, shiftZ = (low[2] + high[2]) / 2;
  for (let i = 0; i < points.length; i += 3) { own[i] = (points[i] - shiftX) / long; own[i + 1] = (points[i + 1] - low[1]) / long; own[i + 2] = (points[i + 2] - shiftZ) / long; }
  const reach = Math.max(high[0] - low[0], high[2] - low[2]) / long / 2 + 0.1;
  const coarse = 1 / 40, rough = symmetry(own, triangles, [Math.ceil(reach / coarse), Math.ceil(1.1 / coarse) + 3, Math.ceil(reach / coarse)], coarse, 0);
  const mirrored = rough.alike > 0.8, turn = mirrored ? rough.turn : 0, shift = mirrored ? rough.shift : 0;

  const h = 1 / GRID, field = fill(own, triangles, turn, shift, h, [Math.ceil(reach / h), GRID + 6, Math.ceil(reach / h)], 0);
  soften(field, 2);
  const [nx, ny, nz] = field.n;
  if (mirrored) for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx / 2; i++) { const a = (k * ny + j) * nx + i, b = (k * ny + j) * nx + nx - 1 - i; field.data[a] = field.data[b] = (field.data[a] + field.data[b]) / 2; }
  let net = surfaceNets(field.data, field.n, 0.5, field.low, h);
  if (!net.indices.length) throw new PlushError("This shape is too thin to stuff.");
  let volume = 0;
  net = keepPieces(net, (piece, all) => Math.abs(piece.volume) >= Math.max(...all.map((o) => Math.abs(o.volume))) * 0.999);
  const middle = new Uint8Array(net.positions.length / 3);
  if (mirrored) for (let v = 0; v < middle.length; v++) if (Math.abs(net.positions[v * 3]) < h * 0.02) middle[v] = 1;
  relax(net, 8);
  if (mirrored) for (let v = 0; v < middle.length; v++) if (middle[v]) net.positions[v * 3] = 0;
  {
    const q = net.positions, t = net.indices;
    for (let i = 0; i < t.length; i += 3) { const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3; volume += (q[a] * (q[b + 1] * q[c + 2] - q[b + 2] * q[c + 1]) + q[a + 1] * (q[b + 2] * q[c] - q[b] * q[c + 2]) + q[a + 2] * (q[b] * q[c + 1] - q[b + 1] * q[c])) / 6; }
    // The surface builder's faces look out where the volume is positive.
    if (volume < 0) { for (let i = 0; i < t.length; i += 3) [t[i + 1], t[i + 2]] = [t[i + 2], t[i + 1]]; volume = -volume; }
  }

  // One half, or all of it.
  const keep: number[] = [];
  for (let i = 0; i < net.indices.length; i += 3) if (!mirrored || net.positions[net.indices[i] * 3] + net.positions[net.indices[i + 1] * 3] + net.positions[net.indices[i + 2] * 3] > h * 0.02) keep.push(net.indices[i], net.indices[i + 1], net.indices[i + 2]);
  const renumber = new Map<number, number>(), kept: number[] = [];
  const t = Int32Array.from(largest(keep), (v) => { let l = renumber.get(v); if (l === undefined) { l = renumber.size; renumber.set(v, l); kept.push(net.positions[v * 3], net.positions[v * 3 + 1], net.positions[v * 3 + 2]); } return l; });
  const mesh = meshOf(Float64Array.from(kept), t);

  // The colours of the model decide where one cloth ends, except where the maker wants few pieces and paints or appliqués them.
  const cos = Math.cos(-turn), sin = Math.sin(-turn);
  /** A place on the toy, back on the model as it came. */
  const back = (x: number, y: number, z: number, nx_: number, ny_: number, nz_: number) => { const a = x + shift; return colourAt((a * cos - z * sin) * long + shiftX, y * long + low[1], (a * sin + z * cos) * long + shiftZ, nx_ * cos - nz_ * sin, ny_, nx_ * sin + nz_ * cos); };
  const seen = new Uint8Array(t.length);
  for (let f = 0; f < t.length; f += 3) { const at = [0, 1, 2].map((k) => (mesh.p[t[f] * 3 + k] + mesh.p[t[f + 1] * 3 + k] + mesh.p[t[f + 2] * 3 + k]) / 3); seen.set(back(at[0], at[1], at[2], mesh.normal[f], mesh.normal[f + 1], mesh.normal[f + 2]), f); }
  const cloth = level === "few" ? new Int32Array(t.length / 3) : cloths(mesh, seen);
  evenOut(mesh, cloth);

  const label = patches(mesh, mirrored ? 34 : 56, cloth);
  whole(mesh, label);
  join(mesh, label, PIECE_LEVELS[level], REACH[level], cloth);
  join(mesh, label, PIECE_LEVELS[level], REACH[level], null);
  evenOut(mesh, label);
  whole(mesh, label);
  smoothSeams(mesh, label, mirrored, 24);

  // Largest first, so A is the body.
  const lists = [...listsOf(label).values()].map((list) => ({ list, area: list.reduce((s, f) => s + mesh.area[f], 0) })).sort((a, b) => b.area - a.area);
  // Nothing smaller than a fingernail on a toy as tall as a hand: such a scrap closes into the seam beside it.
  const all = lists.reduce((sum, l) => sum + l.area, 0);
  while (lists.length > 1 && lists[lists.length - 1].area < all * 0.0008) lists.pop();
  const pieceOf = new Int16Array(label.length).fill(-1);
  lists.forEach(({ list }, i) => { for (const f of list) pieceOf[f] = i; });
  const flats = lists.map(({ list }) => layFlat(mesh, list, 80, 10));
  if (flats.some((f) => !f)) throw new PlushError("This shape could not be cut into pieces that lie flat.");

  // The seams: every piece's edge, cut where three pieces meet.
  const touching = Array.from({ length: mesh.p.length / 3 }, () => new Set<number>());
  for (let f = 0; f < pieceOf.length; f++) if (pieceOf[f] >= 0) for (let k = 0; k < 3; k++) { touching[t[f * 3 + k]].add(pieceOf[f]); if (mesh.over[f * 3 + k] < 0) { touching[t[f * 3 + k]].add(-1); touching[t[f * 3 + ((k + 1) % 3)]].add(-1); } }
  const across = new Map<string, number>();
  for (let f = 0; f < pieceOf.length; f++) for (let k = 0; k < 3; k++) { const g = mesh.over[f * 3 + k]; if (g < 0 || pieceOf[g] !== pieceOf[f]) across.set(`${t[f * 3 + k]},${t[f * 3 + ((k + 1) % 3)]}`, g < 0 ? -1 : pieceOf[g]); }
  const numbers = new Map<string, number>(), lengths = new Map<number, number[]>();
  const P = mesh.p, height = (() => { let top = 0, foot = Infinity; for (let v = 1; v < P.length; v += 3) { top = Math.max(top, P[v]); foot = Math.min(foot, P[v]); } return top - foot; })();

  const skin: number[] = [], skinColour: number[] = [], P1 = [0, 0, 0];
  for (let v = 1; v < P.length; v += 3) P1[1] = Math.min(P1[1] || Infinity, P[v]);
  const pieces = flats.map((flat, index): PlushPiece => {
    const { uv, verts, loop, tris } = flat!, at = (v: number): [number, number] => [uv[v * 2] / height, uv[v * 2 + 1] / height];
    const size = loop.length, over = loop.map((v, i) => across.get(`${verts[v]},${verts[loop[(i + 1) % size]]}`) ?? -1);
    // A corner: where the piece on the other side changes, or a third one touches.
    let corners = loop.map((v, i) => i).filter((i) => over[i] !== over[(i + size - 1) % size] || touching[verts[loop[i]]].size > 2);
    if (!corners.length) { let first = 0; for (let i = 1; i < size; i++) if (verts[loop[i]] < verts[loop[first]]) first = i; corners = [first]; }
    const order = loop.map((_, i) => loop[(i + corners[0]) % size]), first = corners[0];
    corners = corners.map((c) => (c - first + size) % size).sort((a, b) => a - b);
    let outline = order.map(at);
    // The line between two corners loses the last of the grid's steps: the same on both pieces, as both have the same points.
    for (let pass = 0; pass < 6; pass++) { const was = outline; outline = was.map((q, i) => (corners.includes(i) ? q : [(was[(i + size - 1) % size][0] + 2 * q[0] + was[(i + 1) % size][0]) / 4, (was[(i + size - 1) % size][1] + 2 * q[1] + was[(i + 1) % size][1]) / 4])); }
    const seams = corners.map((from, c): Seam => {
      const count = (corners[(c + 1) % corners.length] - from + size) % size || size, to = over[(from + first) % size];
      const ends = [verts[order[from]], verts[order[(from + count) % size]]], inside = verts[order[(from + 1) % size]], outside = verts[order[(from + count - 1) % size]];
      const turned = ends[0] === ends[1] ? inside > outside : ends[0] > ends[1];
      const key = `${Math.min(index, to < 0 ? 1e6 : to)},${Math.max(index, to)},${Math.min(...ends)},${Math.max(...ends)},${Math.min(inside, outside)}`;
      let id = numbers.get(key);
      if (id === undefined) { id = numbers.size + 1; numbers.set(key, id); }
      let length = 0;
      for (let i = 0; i < count; i++) { const a = outline[(from + i) % size], b = outline[(from + i + 1) % size]; length += Math.hypot(a[0] - b[0], a[1] - b[1]); }
      lengths.set(id, [...(lengths.get(id) ?? []), length]);
      return { id, to: to < 0 ? null : to, from, count, turned, marks: [] };
    });

    const paint = new Float32Array(tris.length * 4 * 2), colour = new Uint8Array((tris.length / 3) * 4 * 3), tone = new Map<number, [number, number, number, number]>();
    let n = 0, downX = 0, downY = 0, mx = 0, my = 0, mz = 0;
    for (let f = 0; f < tris.length; f += 3) {
      const c = [0, 1, 2].map((k) => { const v = tris[f + k], o = verts[v] * 3; return { u: at(v), q: [P[o], P[o + 1], P[o + 2]] }; });
      const mid = (a: number, b: number) => ({ u: [(c[a].u[0] + c[b].u[0]) / 2, (c[a].u[1] + c[b].u[1]) / 2] as [number, number], q: [0, 1, 2].map((k) => (c[a].q[k] + c[b].q[k]) / 2) });
      const m = [mid(0, 1), mid(1, 2), mid(2, 0)], face = lists[index].list[f / 3], area = mesh.area[face];
      for (const part of [[c[0], m[0], m[2]], [m[0], c[1], m[1]], [m[2], m[1], c[2]], [m[0], m[1], m[2]]]) {
        const q = [0, 1, 2].map((k) => (part[0].q[k] + part[1].q[k] + part[2].q[k]) / 3), rgb = back(q[0], q[1], q[2], mesh.normal[face * 3], mesh.normal[face * 3 + 1], mesh.normal[face * 3 + 2]);
        part.forEach((corner, k) => paint.set(corner.u, n * 6 + k * 2));
        colour.set(rgb, n * 3);
        for (const corner of part) skin.push(corner.q[0] / height, (corner.q[1] - P1[1]) / height, corner.q[2] / height);
        skinColour.push(...rgb);
        const key = ((rgb[0] >> 5) << 6) | ((rgb[1] >> 5) << 3) | (rgb[2] >> 5), had = tone.get(key) ?? [0, 0, 0, 0];
        tone.set(key, [had[0] + rgb[0] * area, had[1] + rgb[1] * area, had[2] + rgb[2] * area, had[3] + area]);
        n++;
      }
      // Where "down" goes on the flat piece: the slope of the height over it.
      const [a, b, d] = c, ux = b.u[0] - a.u[0], uy = b.u[1] - a.u[1], vx = d.u[0] - a.u[0], vy = d.u[1] - a.u[1], det = ux * vy - uy * vx || 1e-12, hu = b.q[1] - a.q[1], hv = d.q[1] - a.q[1];
      downX -= ((hu * vy - hv * uy) / det) * area; downY -= ((hv * ux - hu * vx) / det) * area;
      for (const e of c) { mx += (e.q[0] * area) / 3; my += (e.q[1] * area) / 3; mz += (e.q[2] * area) / 3; }
    }
    const most = [...tone.values()].sort((a, b) => b[3] - a[3])[0], dl = Math.hypot(downX, downY) || 1, whole_ = lists[index].area;
    return { letter: letterOf(index), outline, seams, paint: { at: paint, colour }, colour: [most[0] / most[3], most[1] / most[3], most[2] / most[3]].map(Math.round) as [number, number, number], down: [downX / dl, downY / dl], area: whole_ / (height * height), stretch: flat!.stretch, middle: [mx / whole_, my / whole_ / height, mz / whole_] };
  });

  evenSeams(pieces);
  lengths.clear();
  for (const piece of pieces) for (const seam of piece.seams) {
    let length = 0;
    for (let i = 0; i < seam.count; i++) { const a = piece.outline[(seam.from + i) % piece.outline.length], b = piece.outline[(seam.from + i + 1) % piece.outline.length]; length += Math.hypot(a[0] - b[0], a[1] - b[1]); }
    lengths.set(seam.id, [...(lengths.get(seam.id) ?? []), length]);
  }
  let seamGap = 0;
  for (const both of lengths.values()) if (both.length === 2 && Math.max(...both) > 0.06) seamGap = Math.max(seamGap, Math.abs(both[0] - both[1]) / Math.max(...both));
  // The match marks: every seam gets them at the same shares of its length, so the two pieces are eased together between them.
  for (const piece of pieces) for (const seam of piece.seams) {
    const length = Math.max(...lengths.get(seam.id)!), many = length < 0.07 ? 0 : Math.max(1, Math.round(length / 0.2)), size = piece.outline.length;
    const run = [0];
    for (let i = 0; i < seam.count; i++) { const a = piece.outline[(seam.from + i) % size], b = piece.outline[(seam.from + i + 1) % size]; run.push(run[i] + Math.hypot(a[0] - b[0], a[1] - b[1])); }
    for (let m = 1; m <= many; m++) {
      const want = (m / (many + 1)) * run[seam.count];
      let i = 0;
      while (i < seam.count - 1 && run[i + 1] < want) i++;
      seam.marks.push(i + (want - run[i]) / (run[i + 1] - run[i] || 1));
    }
  }

  const count = mesh.p.length / 3, both = mirrored ? 2 : 1, body = { points: new Float32Array(count * 3 * both), triangles: new Uint32Array(t.length * both), piece: new Int16Array(pieceOf.length * both) };
  let widest = 0, near = Infinity, deep = -Infinity, foot = Infinity;
  for (let v = 1; v < P.length; v += 3) foot = Math.min(foot, P[v]);
  for (let v = 0; v < count; v++) {
    const [x, y, z] = [P[v * 3] / height, (P[v * 3 + 1] - foot) / height, P[v * 3 + 2] / height];
    widest = Math.max(widest, Math.abs(x)); near = Math.min(near, z); deep = Math.max(deep, z);
    body.points.set([x, y, z], v * 3);
    if (mirrored) body.points.set([-x, y, z], (count + v) * 3);
  }
  body.triangles.set(t);
  body.piece.set(pieceOf);
  if (mirrored) for (let f = 0; f < pieceOf.length; f++) { body.triangles.set([count + t[f * 3], count + t[f * 3 + 2], count + t[f * 3 + 1]], t.length + f * 3); body.piece[pieceOf.length + f] = pieceOf[f]; }
  const areas = lists.reduce((s, l) => s + l.area, 0), lines: number[] = [];
  for (let e = 0; e < t.length; e++) {
    const f = Math.floor(e / 3), g = mesh.over[e];
    if (pieceOf[f] < 0 || (g >= 0 && (pieceOf[g] === pieceOf[f] || g < f))) continue;
    for (const v of [t[e], t[e % 3 === 2 ? e - 2 : e + 1]]) lines.push(P[v * 3] / height, (P[v * 3 + 1] - foot) / height, P[v * 3 + 2] / height);
  }
  return { pieces, mirrored, size: [widest * 2, 1, deep - near], body, skin: { at: Float32Array.from(skin), colour: Uint8Array.from(skinColour) }, lines: Float32Array.from(lines), seams: numbers.size, seamGap, stretch: Math.sqrt(flats.reduce((s, f, i) => s + f!.stretch ** 2 * lists[i].area, 0) / areas), volume: volume / height ** 3 };
}
