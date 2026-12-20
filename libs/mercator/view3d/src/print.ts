import type { MeshData } from './mesh';

// A solid as a file for a 3D printer (docs/mercator_multi_board_PRD.md D25, F24): STL, which is only triangles, and 3MF, which also says that its sizes
// are millimetres and can hold several parts with their names. Both expect a closed solid: meshDefects (prisms.ts) says whether it is.

/** A binary STL. Its sizes are in mm, which an STL can't say. */
export function writeStl({ positions, indices }: Pick<MeshData, 'positions' | 'indices'>): Uint8Array<ArrayBuffer> {
  const count = Math.floor(indices.length / 3);
  const bytes = new Uint8Array(84 + 50 * count);
  const view = new DataView(bytes.buffer);
  // A reader takes a file that begins with "solid" for the text form.
  new TextEncoder().encodeInto('Mercator, sizes in mm', bytes);
  view.setUint32(80, count, true);
  for (let t = 0, at = 84; t < count; t++, at += 50) {
    const [a, b, c] = [3 * indices[3 * t], 3 * indices[3 * t + 1], 3 * indices[3 * t + 2]];
    const [ux, uy, uz] = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]];
    const [vx, vy, vz] = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]];
    const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(normal[0], normal[1], normal[2]) || 1;
    normal.forEach((value, d) => view.setFloat32(at + 4 * d, value / length, true));
    [a, b, c].forEach((corner, k) => {
      for (let d = 0; d < 3; d++) view.setFloat32(at + 12 + 12 * k + 4 * d, positions[corner + d], true);
    });
  }
  return bytes;
}

export interface PrintPart {
  readonly name: string;
  readonly mesh: Pick<MeshData, 'positions' | 'indices'>;
  /** Where it lies on the printer's plate, in mm. */
  readonly at?: readonly [number, number, number];
}

/** The corners of a mesh, each once: in a 3MF two triangles meet where they name the same corner. */
function welded({ positions, indices }: Pick<MeshData, 'positions' | 'indices'>): { readonly corners: string[]; readonly triangles: number[] } {
  const known = new Map<string, number>();
  const corners: string[] = [];
  const place = Array.from({ length: positions.length / 3 }, (_, i) => {
    const [x, y, z] = [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]].map((value) => Number(value.toFixed(4)));
    const key = `${x},${y},${z}`;
    let at = known.get(key);
    if (at === undefined) {
      at = corners.length;
      known.set(key, at);
      corners.push(`<vertex x="${x}" y="${y}" z="${z}"/>`);
    }
    return at;
  });
  return { corners, triangles: Array.from(indices, (index) => place[index]) };
}

const escaped = (text: string): string => text.replace(/[&<>"]/g, (letter) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[letter]!);

/** The files of a 3MF, which is a zip of them: the caller zips. Each part is an object of its own on the plate. */
export function threeMfFiles(parts: readonly PrintPart[]): { readonly name: string; readonly content: string }[] {
  const objects = parts.map(({ name, mesh }, at) => {
    const { corners, triangles } = welded(mesh);
    const faces: string[] = [];
    for (let t = 0; t + 2 < triangles.length; t += 3) {
      const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]];
      if (a !== b && b !== c && c !== a) faces.push(`<triangle v1="${a}" v2="${b}" v3="${c}"/>`);
    }
    return `<object id="${at + 1}" type="model" name="${escaped(name)}"><mesh><vertices>${corners.join('')}</vertices><triangles>${faces.join('')}</triangles></mesh></object>`;
  });
  const items = parts.map(({ at = [0, 0, 0] }, i) => `<item objectid="${i + 1}" transform="1 0 0 0 1 0 0 0 1 ${at.map((value) => Number(value.toFixed(4))).join(' ')}"/>`);
  const head = '<?xml version="1.0" encoding="UTF-8"?>\n';
  return [
    {
      name: '[Content_Types].xml',
      content: `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      content: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`,
    },
    {
      name: '3D/3dmodel.model',
      content: `${head}<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">Mercator</metadata><resources>${objects.join('')}</resources><build>${items.join('')}</build></model>`,
    },
  ];
}
