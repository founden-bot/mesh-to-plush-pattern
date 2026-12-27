/** A picture of the finished toy with its seams drawn on, from the front, the side and the back: to see where the pieces go before you cut. */
import sharp from "sharp";
import type { PlushPattern } from "./plush-pattern.ts";

const TURNS = [-0.45, -Math.PI / 2, Math.PI - 0.45], TILT = 0.12, SCALE = 2;

export async function seamPicture(pattern: PlushPattern, tall = 560): Promise<Uint8Array> {
  const [wide, , deep] = pattern.size, reach = Math.hypot(wide, deep), size = tall * SCALE, each = Math.ceil(size * (reach + 0.08)), width = each * TURNS.length, height = Math.ceil(size * 1.16);
  const rgb = Buffer.alloc(width * height * 3, 255), near = new Float32Array(width * height).fill(-Infinity), { at, colour } = pattern.skin, sides = pattern.mirrored ? [1, -1] : [1];
  let front = -Infinity, back = Infinity;
  for (let i = 2; i < at.length; i += 3) { front = Math.max(front, at[i]); back = Math.min(back, at[i]); }
  TURNS.forEach((turn, column) => {
    const c = Math.cos(turn), s = Math.sin(turn), ct = Math.cos(TILT), st = Math.sin(TILT);
    const see = (x: number, y: number, z0: number) => {
      const z = z0 - (front + back) / 2, side = x * c + z * s, depth = z * c - x * s, h = y - 0.5;
      return [each * (column + 0.5) + side * size, height / 2 - (h * ct - depth * st) * size, depth * ct + h * st];
    };
    for (const side of sides) for (let t = 0; t < at.length; t += 9) {
      const p = [0, 3, 6].map((k) => see(at[t + k] * side, at[t + k + 1], at[t + k + 2])), [a, b, d] = p;
      const u = [b[0] - a[0], a[1] - b[1], b[2] - a[2]], v = [d[0] - a[0], a[1] - d[1], d[2] - a[2]].map(Number), n = [u[1] * v[2] * size - u[2] * size * v[1], u[2] * size * v[0] - u[0] * v[2] * size, u[0] * v[1] - u[1] * v[0]];
      const long = Math.hypot(n[0], n[1], n[2]) || 1, up = (n[2] < 0 ? -1 : 1) / long, light = Math.min(1, 0.62 + 0.42 * Math.max(0, (n[0] * -0.35 + n[1] * 0.6 + n[2] * 0.72) * up)), area = u[0] * v[1] - u[1] * v[0];
      if (Math.abs(area) < 1e-9) continue;
      for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], d[1]))); y <= Math.min(height - 1, Math.ceil(Math.max(a[1], b[1], d[1]))); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], d[0]))); x <= Math.min(width - 1, Math.ceil(Math.max(a[0], b[0], d[0]))); x++) {
          const px = x - a[0], py = a[1] - y, e = (px * v[1] - py * v[0]) / area, f = (u[0] * py - u[1] * px) / area;
          if (e < -1e-3 || f < -1e-3 || e + f > 1.001) continue;
          const z = a[2] + e * u[2] + f * v[2], i = y * width + x;
          if (z <= near[i]) continue;
          near[i] = z;
          for (let k = 0; k < 3; k++) rgb[i * 3 + k] = colour[t / 3 + k] * light;
        }
      }
    }
    for (const side of sides) for (let l = 0; l < pattern.lines.length; l += 6) {
      const q = pattern.lines, a = see(q[l] * side, q[l + 1], q[l + 2]), b = see(q[l + 3] * side, q[l + 4], q[l + 5]), steps = Math.max(1, Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1])));
      for (let i = 0; i <= steps; i++) {
        const [x, y, z] = a.map((v, k) => v + ((b[k] - v) * i) / steps);
        for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) {
          const px = Math.round(x) + j, py = Math.round(y) + k, o = py * width + px;
          if (j * j + k * k <= 5 && px >= 0 && py >= 0 && px < width && py < height && z > near[o] - 0.012) rgb.fill(24, o * 3, o * 3 + 3);
        }
      }
    }
  });
  return sharp(rgb, { raw: { width, height, channels: 3 } }).resize({ width: Math.round(width / SCALE) }).jpeg({ quality: 88 }).toBuffer();
}
