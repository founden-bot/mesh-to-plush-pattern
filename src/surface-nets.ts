/**
 * A surface out of a grid of numbers, and what every such surface needs after: shared by the Gaussian splats and scans
 * of points (splat-mesh.ts: how dense the cloud is) and by CT and MRI scans (lib/volume/volume-mesh.ts: what was measured).
 *
 * SURFACE NETS (Gibson 1998): one corner in every grid cell the surface crosses, at the mean of where it crosses the
 * cell's edges, and one quad across every grid edge it crosses, facing from high to low. The grid is walked a layer of
 * cells at a time, so what it takes beside the grid is two layers.
 */
export interface NetMesh { positions: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer> }

/** A list of numbers that grows without the garbage of a plain array. */
class Growing<A extends Float64Array | Uint32Array> {
  length = 0;
  data: A;
  constructor(data: A) { this.data = data; }
  room(n: number) {
    if (this.length + n <= this.data.length) return;
    const more = new (this.data.constructor as new (n: number) => A)(Math.ceil(this.data.length * 1.7) + n);
    more.set(this.data);
    this.data = more;
  }
}

// Corner order: bit 0 = +x, bit 1 = +y, bit 2 = +z.
const EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7], // along x
  [0, 2], [1, 3], [4, 6], [5, 7], // along y
  [0, 4], [1, 5], [2, 6], [3, 7], // along z
];

/** The surface where the grid's numbers reach `iso`. Point (i, j, k) of the grid lies at `low + (i, j, k) * h`. */
export function surfaceNets(grid: Float32Array | Int16Array, [nx, ny, nz]: readonly number[], iso: number, low: readonly number[] = [0, 0, 0], h = 1): NetMesh {
  const plane = nx * ny, cx = nx - 1, cy = ny - 1, verts = new Growing(new Float64Array(1 << 16)), tris = new Growing(new Uint32Array(1 << 17)), corner = new Float64Array(8);
  let before = new Int32Array(cx * cy).fill(-1), here = new Int32Array(cx * cy).fill(-1);
  const quad = (v0: number, v1: number, v2: number, v3: number, flip: boolean) => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    const p = verts.data;
    // Split along the shorter diagonal.
    const d02 = (p[v0 * 3] - p[v2 * 3]) ** 2 + (p[v0 * 3 + 1] - p[v2 * 3 + 1]) ** 2 + (p[v0 * 3 + 2] - p[v2 * 3 + 2]) ** 2;
    const d13 = (p[v1 * 3] - p[v3 * 3]) ** 2 + (p[v1 * 3 + 1] - p[v3 * 3 + 1]) ** 2 + (p[v1 * 3 + 2] - p[v3 * 3 + 2]) ** 2;
    tris.room(6);
    const t = tris.data, n = tris.length;
    const six = d02 <= d13 ? (flip ? [v0, v2, v1, v0, v3, v2] : [v0, v1, v2, v0, v2, v3]) : flip ? [v1, v0, v3, v1, v3, v2] : [v1, v2, v3, v1, v3, v0];
    for (let i = 0; i < 6; i++) t[n + i] = six[i];
    tris.length += 6;
  };
  for (let k = 0; k < nz - 1; k++) {
    here.fill(-1);
    for (let j = 0; j < cy; j++) {
      const row = k * plane + j * nx;
      // The four corners two neighbouring cells share are looked at once.
      let left = (grid[row] >= iso ? 1 : 0) | (grid[row + nx] >= iso ? 4 : 0) | (grid[row + plane] >= iso ? 16 : 0) | (grid[row + plane + nx] >= iso ? 64 : 0);
      for (let i = 0; i < cx; i++) {
        const at = row + i, right = (grid[at + 1] >= iso ? 1 : 0) | (grid[at + 1 + nx] >= iso ? 4 : 0) | (grid[at + 1 + plane] >= iso ? 16 : 0) | (grid[at + 1 + plane + nx] >= iso ? 64 : 0), mask = left | (right << 1);
        left = right;
        if (mask === 0 || mask === 255) continue;
        for (let q = 0; q < 8; q++) corner[q] = grid[at + (q & 1) + ((q >> 1) & 1) * nx + ((q >> 2) & 1) * plane];
        let sx = 0, sy = 0, sz = 0, count = 0;
        for (const [p, q] of EDGES) {
          if (((mask >> p) & 1) === ((mask >> q) & 1)) continue;
          const t = (iso - corner[p]) / (corner[q] - corner[p]);
          sx += (p & 1) + t * ((q & 1) - (p & 1));
          sy += ((p >> 1) & 1) + t * (((q >> 1) & 1) - ((p >> 1) & 1));
          sz += ((p >> 2) & 1) + t * (((q >> 2) & 1) - ((p >> 2) & 1));
          count++;
        }
        here[j * cx + i] = verts.length / 3;
        verts.room(3);
        verts.data[verts.length++] = low[0] + (i + sx / count) * h;
        verts.data[verts.length++] = low[1] + (j + sy / count) * h;
        verts.data[verts.length++] = low[2] + (k + sz / count) * h;
      }
    }
    // Quads across the grid edges this layer completes, counter-clockwise seen from the low end.
    const cell = (layer: Int32Array, i: number, j: number) => (i < 0 || j < 0 || i >= cx || j >= cy ? -1 : layer[j * cx + i]);
    for (let j = 0; j < ny; j++) {
      const row = k * plane + j * nx;
      for (let i = 0; i < nx; i++) {
        const at = row + i, inside = grid[at] >= iso;
        // Along z, grid points (i, j, k)..(i, j, k+1): cells around it are all in this layer.
        if (i > 0 && j > 0 && i < nx - 1 && j < ny - 1 && inside !== grid[at + plane] >= iso) quad(cell(here, i - 1, j - 1), cell(here, i, j - 1), cell(here, i, j), cell(here, i - 1, j), !inside);
        if (k === 0) continue;
        // Along x, (i, j, k)..(i+1, j, k): cells (i, j-1|j, k-1|k).
        if (i < nx - 1 && j > 0 && j < ny - 1 && inside !== grid[at + 1] >= iso) quad(cell(before, i, j - 1), cell(before, i, j), cell(here, i, j), cell(here, i, j - 1), !inside);
        // Along y, (i, j, k)..(i, j+1, k): cells (i-1|i, j, k-1|k).
        if (j < ny - 1 && i > 0 && i < nx - 1 && inside !== grid[at + nx] >= iso) quad(cell(before, i - 1, j), cell(here, i - 1, j), cell(here, i, j), cell(before, i, j), !inside);
      }
    }
    [before, here] = [here, before];
  }
  return { positions: Float32Array.from(verts.data.subarray(0, verts.length)), indices: tris.data.slice(0, tris.length) };
}

/** What is known of one piece of a mesh: its triangles, and the room it closes in (below zero for a hollow inside another). */
export interface Piece { triangles: number; volume: number }

/** The mesh without the pieces `keep` refuses; a piece is what hangs together by its corners. */
export function keepPieces(mesh: NetMesh, keep: (piece: Piece, all: Piece[]) => boolean): NetMesh & { dropped: number } {
  const { positions: p, indices: t } = mesh, parent = new Int32Array(p.length / 3);
  for (let v = 0; v < parent.length; v++) parent[v] = v;
  const root = (v: number): number => { while (parent[v] !== v) { parent[v] = parent[parent[v]]; v = parent[v]; } return v; };
  for (let i = 0; i < t.length; i += 3) {
    const a = root(t[i]), b = root(t[i + 1]), c = root(t[i + 2]);
    if (a !== b) parent[a] = b;
    const d = root(b);
    if (root(c) !== d) parent[root(c)] = d;
  }
  const pieces = new Map<number, Piece>();
  for (let i = 0; i < t.length; i += 3) {
    const r = root(t[i]), a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    let piece = pieces.get(r);
    if (!piece) pieces.set(r, (piece = { triangles: 0, volume: 0 }));
    piece.triangles++;
    piece.volume += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
  }
  const all = [...pieces.values()], kept = new Set<number>();
  for (const [r, piece] of pieces) if (keep(piece, all)) kept.add(r);
  if (kept.size === pieces.size) return { ...mesh, dropped: 0 };
  const flags = new Uint8Array(t.length / 3);
  let n = 0;
  for (let i = 0; i < t.length; i += 3) if (kept.has(root(t[i]))) { flags[i / 3] = 1; n++; }
  const indices = new Uint32Array(n * 3);
  let to = 0;
  for (let i = 0; i < flags.length; i++) if (flags[i]) for (let s = 0; s < 3; s++) indices[to++] = t[i * 3 + s];
  return { ...compact({ positions: p, indices }), dropped: pieces.size - kept.size };
}

/** Only the corners the triangles use, in the order they first use them. */
export function compact({ positions: p, indices: t }: { positions: Float32Array; indices: Uint32Array }): NetMesh {
  const remap = new Int32Array(p.length / 3).fill(-1), indices = new Uint32Array(t.length);
  let n = 0;
  for (let i = 0; i < t.length; i++) { const v = t[i]; if (remap[v] < 0) remap[v] = n++; indices[i] = remap[v]; }
  const positions = new Float32Array(n * 3);
  for (let v = 0; v < remap.length; v++) if (remap[v] >= 0) for (let k = 0; k < 3; k++) positions[remap[v] * 3 + k] = p[v * 3 + k];
  return { positions, indices };
}

/** Taubin smoothing (shrink, then grow back) over each corner's neighbours: takes the grid's steps out, in place. */
export function relax({ positions, indices }: NetMesh, passes: number): void {
  const n = positions.length / 3, start = new Uint32Array(n + 1);
  for (let t = 0; t < indices.length; t++) start[indices[t] + 1] += 2;
  for (let v = 0; v < n; v++) start[v + 1] += start[v];
  const near = new Uint32Array(start[n]), fill = start.slice(0, n), moved = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) for (let s = 0; s < 3; s++) { const v = indices[t + s]; near[fill[v]++] = indices[t + ((s + 1) % 3)]; near[fill[v]++] = indices[t + ((s + 2) % 3)]; }
  const move = (factor: number) => {
    for (let v = 0; v < n; v++) {
      const from = start[v], to = start[v + 1];
      if (to === from) { for (let k = 0; k < 3; k++) moved[v * 3 + k] = positions[v * 3 + k]; continue; }
      let mx = 0, my = 0, mz = 0;
      for (let e = from; e < to; e++) { const u = near[e]; mx += positions[u * 3]; my += positions[u * 3 + 1]; mz += positions[u * 3 + 2]; }
      const count = to - from;
      for (let k = 0; k < 3; k++) { const mean = (k === 0 ? mx : k === 1 ? my : mz) / count; moved[v * 3 + k] = positions[v * 3 + k] + factor * (mean - positions[v * 3 + k]); }
    }
    positions.set(moved);
  };
  for (let pass = 0; pass < passes; pass++) { move(0.5); move(-0.53); }
}

/** Each corner's normal: the faces around it, the larger ones counting more. */
export function normalsOf({ positions, indices }: NetMesh): Float32Array<ArrayBuffer> {
  const normals = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) { normals[o] += nx; normals[o + 1] += ny; normals[o + 2] += nz; }
  }
  for (let v = 0; v < normals.length; v += 3) {
    const l = Math.hypot(normals[v], normals[v + 1], normals[v + 2]) || 1;
    normals[v] /= l; normals[v + 1] /= l; normals[v + 2] /= l;
    if (!(l > 0)) normals[v + 1] = 1;
  }
  return normals;
}
