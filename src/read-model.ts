/**
 * Opens a GLB, STL or OBJ as one mesh, 1 unit tall at its longest side, standing on the ground, y up and facing +z, and says which
 * colour its surface has at any place. A GLB brings its colours along (picture, vertex colours or material); STL and OBJ have one.
 */
import { NodeIO, type Material, type Node } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import sharp from "sharp";
import type { ColourAt } from "./plush-pattern.ts";

export type Front = "z" | "-z" | "x" | "-x";
export interface OpenedModel { points: Float32Array; triangles: Uint32Array; colourAt: ColourAt }
type Rgb = [number, number, number];
interface Soup { corners: number[]; colours: number[] }

export async function openModel(bytes: Uint8Array, name: string, options: { front?: Front; up?: "y" | "z"; colour?: Rgb } = {}): Promise<OpenedModel> {
  const kind = name.toLowerCase().split(".").pop(), one = options.colour ?? [200, 200, 200];
  if (kind === "glb") return finish(await readGlb(bytes, options.colour), (options.up ?? "y") === "z", options.front ?? "z");
  const corners = kind === "stl" ? readStl(bytes) : kind === "obj" ? readObj(new TextDecoder().decode(bytes)) : null;
  if (!corners) throw new Error(`Only .glb, .stl and .obj can be read here, not .${kind}.`);
  const colours = new Array<number>(corners.length / 3);
  for (let i = 0; i < colours.length; i++) colours[i] = one[i % 3];
  return finish({ corners, colours }, (options.up ?? (kind === "stl" ? "z" : "y")) === "z", options.front ?? "z");
}

async function readGlb(bytes: Uint8Array, colour?: Rgb): Promise<Soup> {
  const root = (await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(bytes)).getRoot();
  const pictures = new Map<Material, { data: Uint8Array; width: number; height: number } | null>();
  for (const material of root.listMaterials()) {
    const image = colour ? null : material.getBaseColorTexture()?.getImage();
    if (!image) { pictures.set(material, null); continue; }
    const { data, info } = await sharp(image).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    pictures.set(material, { data, width: info.width, height: info.height });
  }
  const out: Soup = { corners: [], colours: [] }, srgb = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const visit = (node: Node) => {
    const mesh = node.getMesh(), m = node.getWorldMatrix();
    for (const part of mesh?.listPrimitives() ?? []) {
      const position = part.getAttribute("POSITION"), uv = part.getAttribute("TEXCOORD_0"), painted = part.getAttribute("COLOR_0"), indices = part.getIndices(), material = part.getMaterial();
      if (!position || part.getMode() !== 4) continue;
      const picture = material ? pictures.get(material) : null, plain = (material?.getBaseColorFactor() ?? [0.6, 0.6, 0.6, 1]).slice(0, 3).map(srgb), p = [0, 0, 0], t = [0, 0], c = [1, 1, 1, 1];
      const count = indices ? indices.getCount() : position.getCount();
      for (let i = 0; i + 2 < count; i += 3) {
        const ids = [0, 1, 2].map((k) => (indices ? indices.getScalar(i + k) : i + k)), sum = [0, 0, 0];
        let u = 0, v = 0;
        for (const id of ids) {
          position.getElement(id, p);
          out.corners.push(m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]);
          if (picture && uv) { uv.getElement(id, t); u += t[0] / 3; v += t[1] / 3; }
          if (painted) { painted.getElement(id, c); for (let k = 0; k < 3; k++) sum[k] += srgb(c[k]) / 3; }
        }
        if (colour) out.colours.push(...colour);
        else if (picture && uv) {
          const x = Math.min(picture.width - 1, Math.floor((u - Math.floor(u)) * picture.width)), y = Math.min(picture.height - 1, Math.floor((v - Math.floor(v)) * picture.height)), at = (y * picture.width + x) * 3;
          out.colours.push(picture.data[at], picture.data[at + 1], picture.data[at + 2]);
        } else out.colours.push(...((painted ? sum : plain) as Rgb));
      }
    }
    node.listChildren().forEach(visit);
  };
  (root.getDefaultScene() ?? root.listScenes()[0])?.listChildren().forEach(visit);
  return out;
}

function readStl(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), count = bytes.length >= 84 ? view.getUint32(80, true) : 0, out: number[] = [];
  // A binary STL says its own length; a text one starts with "solid", but so do some binary ones.
  if (count > 0 && bytes.length >= 84 + count * 50) {
    for (let i = 0; i < count; i++) for (let k = 0; k < 9; k++) out.push(view.getFloat32(84 + i * 50 + 12 + k * 4, true));
    return out;
  }
  for (const m of new TextDecoder().decode(bytes).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) out.push(+m[1], +m[2], +m[3]);
  return out;
}

function readObj(text: string): number[] {
  const at: number[] = [], out: number[] = [];
  for (const line of text.split("\n")) {
    const w = line.trim().split(/\s+/);
    if (w[0] === "v") at.push(+w[1], +w[2], +w[3]);
    else if (w[0] === "f") {
      const ids = w.slice(1).map((s) => { const n = parseInt(s, 10); return n < 0 ? at.length / 3 + n : n - 1; });
      for (let i = 2; i < ids.length; i++) for (const v of [ids[0], ids[i - 1], ids[i]]) out.push(at[v * 3], at[v * 3 + 1], at[v * 3 + 2]);
    }
  }
  return out;
}

const TURN: Record<Front, (x: number, z: number) => [number, number]> = { z: (x, z) => [x, z], "-z": (x, z) => [-x, -z], x: (x, z) => [-z, x], "-x": (x, z) => [z, -x] };

function finish({ corners, colours }: Soup, zUp: boolean, front: Front): OpenedModel {
  if (corners.length < 36 || corners.some((v) => !Number.isFinite(v))) throw new Error("No usable triangles were found in this file.");
  const n = corners.length / 3, all = new Float64Array(corners.length), low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const x0 = corners[i * 3], y = zUp ? corners[i * 3 + 2] : corners[i * 3 + 1], z0 = zUp ? -corners[i * 3 + 1] : corners[i * 3 + 2], [x, z] = TURN[front](x0, z0);
    [x, y, z].forEach((v, k) => { all[i * 3 + k] = v; low[k] = Math.min(low[k], v); high[k] = Math.max(high[k], v); });
  }
  const long = Math.max(high[0] - low[0], high[1] - low[1], high[2] - low[2]), from = [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2];
  const seen = new Map<string, number>(), points: number[] = [], triangles = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const at = [0, 1, 2].map((k) => (all[i * 3 + k] - from[k]) / long), key = at.map((v) => Math.round(v * 1e5)).join(" ");
    let id = seen.get(key);
    if (id === undefined) { id = points.length / 3; seen.set(key, id); points.push(...at); }
    triangles[i] = id;
  }
  return { points: new Float32Array(points), triangles, colourAt: nearestColour(points, triangles, colours) };
}

/** The colour of the nearest triangle, by its middle, looked up in a grid of small boxes. */
function nearestColour(points: number[], triangles: Uint32Array, colours: number[]): ColourAt {
  const SIDE = 0.02, box = new Map<string, number[]>(), middle = new Float32Array(triangles.length), cell = (v: number) => Math.floor(v / SIDE);
  for (let f = 0; f < triangles.length / 3; f++) {
    for (let k = 0; k < 3; k++) middle[f * 3 + k] = (points[triangles[f * 3] * 3 + k] + points[triangles[f * 3 + 1] * 3 + k] + points[triangles[f * 3 + 2] * 3 + k]) / 3;
    const key = `${cell(middle[f * 3])} ${cell(middle[f * 3 + 1])} ${cell(middle[f * 3 + 2])}`, list = box.get(key);
    if (list) list.push(f); else box.set(key, [f]);
  }
  return (x, y, z) => {
    let best = -1, least = Infinity;
    for (let r = 0; r < 50; r++) {
      // One ring further than the first hit: a nearer triangle can lie in the next box.
      if (best >= 0 && least < ((r - 1) * SIDE) ** 2) break;
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (let k = -r; k <= r; k++) {
        if (Math.max(Math.abs(i), Math.abs(j), Math.abs(k)) !== r) continue;
        for (const f of box.get(`${cell(x) + i} ${cell(y) + j} ${cell(z) + k}`) ?? []) {
          const d = (middle[f * 3] - x) ** 2 + (middle[f * 3 + 1] - y) ** 2 + (middle[f * 3 + 2] - z) ** 2;
          if (d < least) { least = d; best = f; }
        }
      }
    }
    const at = Math.max(0, best) * 3;
    return [colours[at], colours[at + 1], colours[at + 2]];
  };
}
