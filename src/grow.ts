/** The seam allowance: an outline moved outwards by a distance, corners rounded (Manifold's own 2D library). */
import Module from "manifold-3d";
import type { Grow } from "./plush-pdf.ts";

export async function makeGrow(): Promise<Grow> {
  const library = await Module();
  library.setup();
  return (outline, by) => {
    const flat = new library.CrossSection([outline]), wide = flat.offset(by, "Round", 2, 24), all = wide.toPolygons() as [number, number][][];
    flat.delete();
    wide.delete();
    return all.sort((a, b) => b.length - a.length)[0] ?? outline;
  };
}
