import {
  type Mat4,
  type Rgba,
  mat4Identity,
  mat4Multiply,
} from './math';
import { type MeshData, computeNormals, transformMesh } from './mesh';
import type { SceneNode } from './scene';

// glTF 2.0 in and out (docs/mercator_pcb_PRD.md §5.10 T1). glTF counts in metres and Mercator in mm, so the reader scales by 1000
// and the writer by 0.001. A glTF file stands y up and a scene z up: the writer turns the scene, so that it stands upright in every other
// program. The reader leaves the axes as they are, as readObj and stepModel do; the caller turns a model whose source was y up.

export interface Model3D {
  readonly nodes: readonly { readonly name: string; readonly mesh: MeshData; readonly color: Rgba; readonly matrix: Mat4 }[];
}

const METRES_TO_MM = 1000;
/** What is up in a scene is y in a file, and what is at its back is -z. Whole numbers, so that no coordinate is off by a rounding. */
const Z_UP_TO_Y_UP: Mat4 = Float64Array.of(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
}
interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}
interface GltfPrimitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
}
interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
interface GltfJson {
  asset?: { version?: string };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: GltfNode[];
  meshes?: { name?: string; primitives: GltfPrimitive[] }[];
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
  buffers?: { uri?: string; byteLength: number }[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

function toBytes(data: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

function decodeBase64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function parseContainer(data: ArrayBuffer | Uint8Array | string): { json: GltfJson; bin: Uint8Array | null } {
  const bytes = toBytes(data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength >= 12 && view.getUint32(0, true) === GLB_MAGIC) {
    const total = Math.min(view.getUint32(8, true), bytes.byteLength);
    let json: GltfJson | null = null;
    let bin: Uint8Array | null = null;
    let at = 12;
    while (at + 8 <= total) {
      const length = view.getUint32(at, true);
      const type = view.getUint32(at + 4, true);
      const body = bytes.subarray(at + 8, at + 8 + length);
      if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(body)) as GltfJson;
      else if (type === CHUNK_BIN && !bin) bin = body;
      at += 8 + length;
    }
    if (!json) throw new Error('The .glb has no JSON chunk.');
    return { json, bin };
  }
  return { json: JSON.parse(new TextDecoder().decode(bytes)) as GltfJson, bin: null };
}

function loadBuffers(json: GltfJson, glbBin: Uint8Array | null): Uint8Array[] {
  return (json.buffers ?? []).map((b, i) => {
    if (b.uri === undefined) {
      if (i === 0 && glbBin) return glbBin;
      throw new Error(`Buffer ${i} has no data.`);
    }
    const m = /^data:[^,]*;base64,(.*)$/s.exec(b.uri);
    if (!m) throw new Error(`Buffer ${i} is not a data: URI; external files are not read.`);
    return decodeBase64(m[1]);
  });
}

/** Reads an accessor into numbers (normalised integers come out 0..1 or -1..1), `components` per element. */
function readAccessor(json: GltfJson, buffers: Uint8Array[], index: number): { data: Float64Array; components: number } {
  const acc = json.accessors?.[index];
  if (!acc) throw new Error(`Accessor ${index} is missing.`);
  const components = COMPONENTS[acc.type];
  const size = COMPONENT_SIZE[acc.componentType];
  if (!components || !size) throw new Error(`Accessor ${index} has an unsupported type.`);
  const out = new Float64Array(acc.count * components);
  if (acc.bufferView === undefined) return { data: out, components };
  const bv = json.bufferViews?.[acc.bufferView];
  if (!bv) throw new Error(`Buffer view ${acc.bufferView} is missing.`);
  const buf = buffers[bv.buffer];
  if (!buf) throw new Error(`Buffer ${bv.buffer} is missing.`);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const stride = bv.byteStride ?? components * size;
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < components; c++) {
      const at = base + i * stride + c * size;
      let v: number;
      switch (acc.componentType) {
        case 5120: v = dv.getInt8(at); if (acc.normalized) v = Math.max(v / 127, -1); break;
        case 5121: v = dv.getUint8(at); if (acc.normalized) v /= 255; break;
        case 5122: v = dv.getInt16(at, true); if (acc.normalized) v = Math.max(v / 32767, -1); break;
        case 5123: v = dv.getUint16(at, true); if (acc.normalized) v /= 65535; break;
        case 5125: v = dv.getUint32(at, true); break;
        default: v = dv.getFloat32(at, true); break;
      }
      out[i * components + c] = v;
    }
  }
  return { data: out, components };
}

function nodeMatrix(n: GltfNode): Mat4 {
  if (n.matrix && n.matrix.length === 16) return Float64Array.from(n.matrix);
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const m = mat4Identity();
  m[0] = (1 - 2 * (qy * qy + qz * qz)) * sx;
  m[1] = 2 * (qx * qy + qz * qw) * sx;
  m[2] = 2 * (qx * qz - qy * qw) * sx;
  m[4] = 2 * (qx * qy - qz * qw) * sy;
  m[5] = (1 - 2 * (qx * qx + qz * qz)) * sy;
  m[6] = 2 * (qy * qz + qx * qw) * sy;
  m[8] = 2 * (qx * qz + qy * qw) * sz;
  m[9] = 2 * (qy * qz - qx * qw) * sz;
  m[10] = (1 - 2 * (qx * qx + qy * qy)) * sz;
  m[12] = tx;
  m[13] = ty;
  m[14] = tz;
  return m;
}

/** The triangle corner indices of a primitive, fans and strips unrolled. */
function triangleIndices(mode: number, source: ArrayLike<number>): number[] {
  const out: number[] = [];
  if (mode === 4) {
    for (let i = 0; i + 2 < source.length; i += 3) out.push(source[i], source[i + 1], source[i + 2]);
  } else if (mode === 5) {
    for (let i = 0; i + 2 < source.length; i++) {
      // Every second triangle of a strip runs the other way.
      if (i % 2 === 0) out.push(source[i], source[i + 1], source[i + 2]);
      else out.push(source[i + 1], source[i], source[i + 2]);
    }
  } else if (mode === 6) {
    for (let i = 1; i + 1 < source.length; i++) out.push(source[0], source[i], source[i + 1]);
  }
  return out;
}

/** A .glb, or a .gltf JSON whose buffers are data: URIs, as a flat list of nodes in mm. */
export function readGltf(data: ArrayBuffer | Uint8Array | string): Model3D {
  const { json, bin } = parseContainer(data);
  const buffers = loadBuffers(json, bin);
  const nodes = json.nodes ?? [];
  const result: { name: string; mesh: MeshData; color: Rgba; matrix: Mat4 }[] = [];

  const roots: number[] = json.scenes?.length
    ? (json.scenes[json.scene ?? 0]?.nodes ?? [])
    : nodes.map((_, i) => i).filter((i) => !nodes.some((n) => n.children?.includes(i)));

  const visit = (index: number, parent: Mat4, depth: number): void => {
    const n = nodes[index];
    if (!n || depth > 64) return;
    const world = mat4Multiply(parent, nodeMatrix(n));
    if (n.mesh !== undefined) {
      const mesh = json.meshes?.[n.mesh];
      mesh?.primitives.forEach((prim, pi) => {
        const built = readPrimitive(json, buffers, prim);
        if (!built) return;
        const matrix = Float64Array.from(world);
        // The mesh is scaled to mm, so the matrix's translation is too; its rotation and scale stay.
        matrix[12] *= METRES_TO_MM;
        matrix[13] *= METRES_TO_MM;
        matrix[14] *= METRES_TO_MM;
        const base = n.name ?? mesh.name ?? `node ${index}`;
        result.push({ name: mesh.primitives.length > 1 ? `${base} ${pi + 1}` : base, mesh: built.mesh, color: built.color, matrix });
      });
    }
    for (const c of n.children ?? []) visit(c, world, depth + 1);
  };
  for (const r of roots) visit(r, mat4Identity(), 0);
  return { nodes: result };
}

function readPrimitive(json: GltfJson, buffers: Uint8Array[], prim: GltfPrimitive): { mesh: MeshData; color: Rgba } | null {
  const mode = prim.mode ?? 4;
  if (mode < 4 || mode > 6) return null;
  const posIndex = prim.attributes['POSITION'];
  if (posIndex === undefined) return null;
  const pos = readAccessor(json, buffers, posIndex).data;
  const count = pos.length / 3;
  const positions = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i++) positions[i] = pos[i] * METRES_TO_MM;

  let source: ArrayLike<number>;
  if (prim.indices !== undefined) source = readAccessor(json, buffers, prim.indices).data;
  else source = Array.from({ length: count }, (_, i) => i);
  const indices = Uint32Array.from(triangleIndices(mode, source));

  const normalIndex = prim.attributes['NORMAL'];
  let normals: Float32Array;
  if (normalIndex !== undefined) normals = Float32Array.from(readAccessor(json, buffers, normalIndex).data);
  else normals = computeNormals(positions, indices);

  let colors: Float32Array | undefined;
  const colorIndex = prim.attributes['COLOR_0'];
  if (colorIndex !== undefined) {
    const { data, components } = readAccessor(json, buffers, colorIndex);
    colors = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      colors[i * 4] = data[i * components];
      colors[i * 4 + 1] = data[i * components + 1];
      colors[i * 4 + 2] = data[i * components + 2];
      colors[i * 4 + 3] = components === 4 ? data[i * components + 3] : 1;
    }
  }
  const factor = json.materials?.[prim.material ?? -1]?.pbrMetallicRoughness?.baseColorFactor;
  const color: Rgba = factor && factor.length >= 3 ? [factor[0], factor[1], factor[2], factor[3] ?? 1] : [1, 1, 1, 1];
  return { mesh: colors ? { positions, normals, indices, colors } : { positions, normals, indices }, color };
}

function pad4(n: number): number {
  return (n + 3) & ~3;
}

/** The visible nodes with meshes as a binary glTF: world matrices baked into the vertices, upright, mm to metres, one material a colour. */
export function writeGlb(root: SceneNode): Uint8Array {
  const accessors: Record<string, unknown>[] = [];
  const views: Record<string, unknown>[] = [];
  const chunks: Uint8Array[] = [];
  let binLength = 0;
  const materials: Record<string, unknown>[] = [];
  const materialOf = new Map<string, number>();
  const meshes: Record<string, unknown>[] = [];
  const nodes: Record<string, unknown>[] = [];

  const addView = (bytes: Uint8Array, target: number): number => {
    views.push({ buffer: 0, byteOffset: binLength, byteLength: bytes.byteLength, target });
    chunks.push(bytes);
    binLength += bytes.byteLength; // every array here is 4-byte items, so the next view stays aligned
    return views.length - 1;
  };
  const addAccessor = (view: number, componentType: number, count: number, type: string, extra: object = {}): number => {
    accessors.push({ bufferView: view, componentType, count, type, ...extra });
    return accessors.length - 1;
  };
  const bytesOf = (a: Float32Array | Uint32Array): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

  const walk = (node: SceneNode, parent: Mat4): void => {
    if (!node.visible) return;
    const world = mat4Multiply(parent, node.matrix);
    if (node.mesh && node.mesh.indices.length >= 3) {
      const baked = transformMesh(node.mesh, world);
      const count = baked.positions.length / 3;
      const pos = new Float32Array(baked.positions.length);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pos.length; i++) {
        pos[i] = baked.positions[i] / METRES_TO_MM;
        const a = i % 3;
        if (pos[i] < min[a]) min[a] = pos[i];
        if (pos[i] > max[a]) max[a] = pos[i];
      }
      const attributes: Record<string, number> = {
        POSITION: addAccessor(addView(bytesOf(pos), 34962), 5126, count, 'VEC3', { min, max }),
        NORMAL: addAccessor(addView(bytesOf(baked.normals), 34962), 5126, count, 'VEC3'),
      };
      if (baked.colors) attributes['COLOR_0'] = addAccessor(addView(bytesOf(baked.colors), 34962), 5126, count, 'VEC4');
      const indices = addAccessor(addView(bytesOf(baked.indices), 34963), 5125, baked.indices.length, 'SCALAR');

      const key = node.color.join(',');
      let material = materialOf.get(key);
      if (material === undefined) {
        material = materials.length;
        materialOf.set(key, material);
        materials.push({
          pbrMetallicRoughness: { baseColorFactor: [...node.color], metallicFactor: 0, roughnessFactor: 0.8 },
          ...(node.color[3] < 1 ? { alphaMode: 'BLEND' } : {}),
          doubleSided: true,
        });
      }
      meshes.push({ name: node.name, primitives: [{ attributes, indices, material, mode: 4 }] });
      nodes.push({ name: node.name, mesh: meshes.length - 1 });
    }
    for (const c of node.children) walk(c, world);
  };
  walk(root, root.parent ? mat4Multiply(Z_UP_TO_Y_UP, root.parent.worldMatrix()) : Z_UP_TO_Y_UP);

  const json: Record<string, unknown> = {
    asset: { version: '2.0', generator: '@mintplayer/mercator-view3d' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
  };
  if (nodes.length > 0) {
    json['nodes'] = nodes;
    json['meshes'] = meshes;
    json['materials'] = materials;
    json['accessors'] = accessors;
    json['bufferViews'] = views;
    json['buffers'] = [{ byteLength: binLength }];
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = pad4(jsonBytes.length);
  const binPadded = pad4(binLength);
  const hasBin = nodes.length > 0 && binLength > 0;
  const total = 12 + 8 + jsonLength + (hasBin ? 8 + binPadded : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLength, true);
  dv.setUint32(16, CHUNK_JSON, true);
  out.fill(0x20, 20, 20 + jsonLength); // the JSON chunk is padded with spaces
  out.set(jsonBytes, 20);
  if (hasBin) {
    const at = 20 + jsonLength;
    dv.setUint32(at, binPadded, true);
    dv.setUint32(at + 4, CHUNK_BIN, true);
    let o = at + 8;
    for (const c of chunks) {
      out.set(c, o);
      o += c.byteLength;
    }
  }
  return out;
}
