import { describe, expect, it } from 'vitest';
import { readGltf, writeGlb } from './gltf';
import { mat4Identity, mat4Multiply, mat4RotateX, mat4RotateZ, mat4Scale, mat4Translate } from './math';
import { box, meshBounds, transformMesh } from './mesh';
import { parseMtl, readObj } from './obj';
import { SceneNode } from './scene';
import { stepModel, type OcctResult } from './step';
import { meshVolume, normalsMatchWinding, triangleCount, triangleSet } from './test-util';

/** A .glb from a JSON object and a binary chunk, padded as the spec asks. */
function buildGlb(json: object, bin: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jl = (text.length + 3) & ~3;
  const bl = (bin.length + 3) & ~3;
  const out = new Uint8Array(12 + 8 + jl + 8 + bl);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, jl, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jl);
  out.set(text, 20);
  dv.setUint32(20 + jl, bl, true);
  dv.setUint32(24 + jl, 0x004e4942, true);
  out.set(bin, 28 + jl);
  return out;
}

/** One triangle (0,0,0) (1,0,0) (0,1,0) in metres as floats, then three ushort indices. */
function triangleBin(): Uint8Array {
  const bin = new Uint8Array(36 + 8);
  const dv = new DataView(bin.buffer);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => dv.setFloat32(i * 4, v, true));
  [0, 1, 2].forEach((v, i) => dv.setUint16(36 + i * 2, v, true));
  return bin;
}

const triangleJson = (extra: Record<string, unknown> = {}): object => ({
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [
    { name: 'parent', translation: [1, 0, 0], children: [1] },
    { name: 'child', mesh: 0, translation: [0, 2, 0] },
  ],
  meshes: [{ name: 'tri', primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
  materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.1, 0.2, 0.3, 1] } }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
    { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
  ],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: 36 },
    { buffer: 0, byteOffset: 36, byteLength: 6 },
  ],
  buffers: [{ byteLength: 44 }],
  ...extra,
});

describe('readGltf', () => {
  it('reads a .glb: mm scale, the hierarchy flattened into the node matrix, the colour, computed normals', () => {
    const model = readGltf(buildGlb(triangleJson(), triangleBin()));
    expect(model.nodes).toHaveLength(1);
    const n = model.nodes[0];
    expect(n.name).toBe('child');
    expect(Array.from(n.mesh.positions)).toEqual([0, 0, 0, 1000, 0, 0, 0, 1000, 0]);
    expect(Array.from(n.mesh.indices)).toEqual([0, 1, 2]);
    // parent (1, 0, 0) m + child (0, 2, 0) m
    expect([n.matrix[12], n.matrix[13], n.matrix[14]]).toEqual([1000, 2000, 0]);
    expect(Array.from(n.color)).toEqual([0.1, 0.2, 0.3, 1]);
    expect(Array.from(n.mesh.normals)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(n.mesh.colors).toBeUndefined();
  });

  it('reads an ArrayBuffer as well as a Uint8Array', () => {
    const glb = buildGlb(triangleJson(), triangleBin());
    const copy = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
    expect(readGltf(copy).nodes).toHaveLength(1);
  });

  it('reads a .gltf with a data: URI buffer, as a string or as bytes', () => {
    const bin = triangleBin();
    const uri = `data:application/octet-stream;base64,${Buffer.from(bin).toString('base64')}`;
    const json = JSON.stringify(triangleJson({ buffers: [{ byteLength: 44, uri }] }));
    expect(readGltf(json).nodes[0].mesh.positions[3]).toBe(1000);
    expect(readGltf(new TextEncoder().encode(json)).nodes).toHaveLength(1);
  });

  it('applies a rotation and a scale of the node (TRS), translation in mm', () => {
    const json = triangleJson({
      nodes: [{ name: 'spun', mesh: 0, translation: [0.001, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [2, 2, 2] }],
    });
    const m = readGltf(buildGlb(json, triangleBin())).nodes[0].matrix;
    expect(m[12]).toBeCloseTo(1, 9);
    // A quarter turn about z, doubled: x axis goes to +y with length 2.
    expect(m[0]).toBeCloseTo(0, 9);
    expect(m[1]).toBeCloseTo(2, 9);
    expect(m[4]).toBeCloseTo(-2, 9);
  });

  it('reads a node given by a matrix, and a scene-less file by its root nodes', () => {
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1];
    const json = triangleJson({ scenes: undefined, scene: undefined, nodes: [{ name: 'm', mesh: 0, matrix }] });
    const n = readGltf(buildGlb(json, triangleBin())).nodes[0];
    expect(n.matrix[12]).toBe(3000);
  });

  it('reads non-indexed triangles, vertex colours and strips and fans', () => {
    const bin = new Uint8Array(36 + 48);
    const dv = new DataView(bin.buffer);
    [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => dv.setFloat32(i * 4, v, true));
    [1, 0, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1].forEach((v, i) => dv.setFloat32(36 + i * 4, v, true));
    const json = {
      asset: { version: '2.0' },
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 } }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
        { bufferView: 1, componentType: 5126, count: 3, type: 'VEC4' },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 36 },
        { buffer: 0, byteOffset: 36, byteLength: 48 },
      ],
      buffers: [{ byteLength: 84 }],
    };
    const n = readGltf(buildGlb(json, bin)).nodes[0];
    expect(Array.from(n.mesh.indices)).toEqual([0, 1, 2]);
    expect(Array.from(n.mesh.colors!).slice(0, 8)).toEqual([1, 0, 0, 1, 0, 1, 0, 0]);
    expect(Array.from(n.color)).toEqual([1, 1, 1, 1]);

    const fan = { ...json, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 6 }] }] };
    expect(Array.from(readGltf(buildGlb(fan, bin)).nodes[0].mesh.indices)).toEqual([0, 1, 2]);
    const strip = { ...json, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 5 }] }] };
    expect(Array.from(readGltf(buildGlb(strip, bin)).nodes[0].mesh.indices)).toEqual([0, 1, 2]);
    // Points and lines are not meshes.
    const pts = { ...json, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 0 }] }] };
    expect(readGltf(buildGlb(pts, bin)).nodes).toHaveLength(0);
  });

  it('refuses an external buffer file', () => {
    const json = JSON.stringify(triangleJson({ buffers: [{ byteLength: 44, uri: 'part.bin' }] }));
    expect(() => readGltf(json)).toThrow(/data: URI/);
  });
});

describe('writeGlb', () => {
  it('writes a valid glTF 2.0 container with aligned chunks', () => {
    const root = new SceneNode();
    const n = root.add(new SceneNode());
    n.name = 'cube';
    n.mesh = box([0, 0, 0], [10, 10, 10]);
    n.color = [1, 0, 0, 0.5];
    const glb = writeGlb(root);
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(4, true)).toBe(2);
    expect(dv.getUint32(8, true)).toBe(glb.byteLength);
    const jl = dv.getUint32(12, true);
    expect(jl % 4).toBe(0);
    expect(dv.getUint32(16, true)).toBe(0x4e4f534a);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jl)));
    expect(json.asset.version).toBe('2.0');
    expect(json.materials[0].alphaMode).toBe('BLEND');
    const bl = dv.getUint32(20 + jl, true);
    expect(bl % 4).toBe(0);
    expect(dv.getUint32(24 + jl, true)).toBe(0x004e4942);
    expect(28 + jl + bl).toBe(glb.byteLength);
    expect(json.buffers[0].byteLength).toBeLessThanOrEqual(bl);
  });

  it('stands the scene up as a glTF file stands, with y up and the front towards z', () => {
    const root = new SceneNode();
    root.add(new SceneNode()).mesh = box([0, 0, 0], [10, 20, 30]);
    const { min, max } = meshBounds(readGltf(writeGlb(root)).nodes[0].mesh)!;
    [0, 0, -20].forEach((value, axis) => expect(min[axis]).toBeCloseTo(value, 4));
    [10, 30, 0].forEach((value, axis) => expect(max[axis]).toBeCloseTo(value, 4));
  });

  it('round-trips through readGltf: the same triangles, in mm again, and the colour', () => {
    const root = new SceneNode();
    root.matrix = mat4Translate(0, 0, 5);
    const a = root.add(new SceneNode());
    a.name = 'a';
    a.matrix = mat4Multiply(mat4Translate(10, 20, 0), mat4RotateZ(0.5));
    a.mesh = box([0, 0, 0], [4, 5, 6]);
    a.color = [0.2, 0.4, 0.6, 1];
    const b = root.add(new SceneNode());
    b.name = 'b';
    b.mesh = box([-3, -3, -3], [-1, -1, -1]);
    b.color = [0.2, 0.4, 0.6, 1];
    const hidden = root.add(new SceneNode());
    hidden.mesh = box([0, 0, 0], [1, 1, 1]);
    hidden.visible = false;
    const lines = root.add(new SceneNode());
    lines.lines = new Float32Array([0, 0, 0, 1, 1, 1]);

    const model = readGltf(writeGlb(root));
    expect(model.nodes.map((n) => n.name)).toEqual(['a', 'b']);
    const world = mat4Multiply(mat4RotateX(-Math.PI / 2), mat4Multiply(root.matrix, a.matrix));
    const expected = transformMesh(a.mesh, world);
    expect(model.nodes[0].mesh.indices.length).toBe(expected.indices.length);
    expect(triangleSet(model.nodes[0].mesh, 2)).toEqual(triangleSet(expected, 2));
    expect(meshVolume(model.nodes[0].mesh)).toBeCloseTo(120, 3);
    expect(normalsMatchWinding(model.nodes[0].mesh)).toBe(true);
    expect(meshBounds(model.nodes[1].mesh)!.min[1]).toBeCloseTo(2, 4);
    // The baked world matrix means the nodes come back with the identity.
    expect(Array.from(model.nodes[0].matrix)).toEqual(Array.from(mat4Identity()));
    expect(model.nodes[0].color[1]).toBeCloseTo(0.4, 6);
  });

  it('shares one material between nodes of one colour', () => {
    const root = new SceneNode();
    for (const c of [[1, 0, 0, 1], [1, 0, 0, 1], [0, 1, 0, 1]] as const) {
      const n = root.add(new SceneNode());
      n.mesh = box([0, 0, 0], [1, 1, 1]);
      n.color = c;
    }
    const glb = writeGlb(root);
    const jl = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jl)));
    expect(json.materials).toHaveLength(2);
    expect(json.meshes).toHaveLength(3);
    expect(json.materials[0].alphaMode).toBeUndefined();
  });

  it('writes vertex colours, and keeps them through the round trip', () => {
    const root = new SceneNode();
    const n = root.add(new SceneNode());
    n.mesh = { ...box([0, 0, 0], [1, 1, 1]), colors: new Float32Array(24 * 4).fill(0.25) };
    const back = readGltf(writeGlb(root)).nodes[0].mesh;
    expect(back.colors![0]).toBe(0.25);
    expect(back.colors!.length).toBe(96);
  });

  it('writes a valid empty file for a scene with nothing in it', () => {
    const glb = writeGlb(new SceneNode());
    expect(readGltf(glb).nodes).toHaveLength(0);
    expect(new DataView(glb.buffer, glb.byteOffset).getUint32(8, true)).toBe(glb.byteLength);
  });

  it('writes a mirrored node with outward faces', () => {
    const root = new SceneNode();
    const n = root.add(new SceneNode());
    n.mesh = box([1, 1, 1], [3, 3, 3]);
    n.matrix = mat4Scale(-1, 1, 1);
    const back = readGltf(writeGlb(root)).nodes[0].mesh;
    expect(meshVolume(back)).toBeCloseTo(8, 4);
    expect(normalsMatchWinding(back)).toBe(true);
  });
});

describe('readObj', () => {
  it('fans quads into two triangles and shares corners that name the same vertex and normal', () => {
    const obj = ['v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'v 0 1 0', 'vn 0 0 1', 'f 1//1 2//1 3//1 4//1'].join('\n');
    const m = readObj(obj).nodes[0].mesh;
    expect(triangleCount(m)).toBe(2);
    expect(m.positions.length / 3).toBe(4);
    expect(Array.from(m.normals.slice(0, 3))).toEqual([0, 0, 1]);
    expect(normalsMatchWinding(m)).toBe(true);
  });

  it('reads negative indices and the v/vt/vn form, and a face normal when no vn is named', () => {
    const obj = ['v 0 0 0', 'v 2 0 0', 'v 0 2 0', 'vt 0 0', 'f -3/1 -2/1 -1/1', 'f 1/1/1 2 3'].join('\n');
    const m = readObj(obj).nodes[0].mesh;
    expect(triangleCount(m)).toBe(2);
    expect(Array.from(m.positions.slice(0, 9))).toEqual([0, 0, 0, 2, 0, 0, 0, 2, 0]);
    // No vn at all: the polygon's own normal.
    expect(Array.from(m.normals.slice(0, 3))).toEqual([0, 0, 1]);
  });

  it('starts a node at each o and g, and takes colours from the MTL by usemtl', () => {
    const obj = [
      'mtllib x.mtl',
      'v 0 0 0', 'v 1 0 0', 'v 0 1 0',
      'o first', 'usemtl red', 'f 1 2 3',
      'g second', 'usemtl glass', 'f 1 2 3',
      'usemtl missing', 'f 1 2 3',
    ].join('\r\n');
    const mtl = ['newmtl red', 'Kd 1 0 0', 'newmtl glass', 'Kd 0.5 0.5 0.5', 'd 0.25'].join('\n');
    const model = readObj(obj, mtl);
    expect(model.nodes.map((n) => n.name)).toEqual(['first', 'second', 'second']);
    expect(Array.from(model.nodes[0].color)).toEqual([1, 0, 0, 1]);
    expect(Array.from(model.nodes[1].color)).toEqual([0.5, 0.5, 0.5, 0.25]);
    expect(Array.from(model.nodes[2].color)).toEqual([0.8, 0.8, 0.8, 1]);
    // Without an MTL everything is the default grey.
    expect(Array.from(readObj(obj).nodes[0].color)).toEqual([0.8, 0.8, 0.8, 1]);
  });

  it('reads transparency from Tr, and ignores comments and bad faces', () => {
    expect(parseMtl('newmtl a\nKd 1 1 1\nTr 0.75').get('a')![3]).toBe(0.25);
    const m = readObj('# c\nv 0 0 0\nv 1 0 0\nf 1 2 9\nf 1 2');
    expect(m.nodes).toHaveLength(0);
  });
});

describe('stepModel', () => {
  const result = (): OcctResult => ({
    success: true,
    root: { name: 'root', meshes: [], children: [{ name: 'board', meshes: [0], children: [] }, { name: 'chip', meshes: [1, 1], children: [] }] },
    meshes: [
      {
        name: 'Board',
        color: [0, 0.5, 0, 1],
        attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] }, normal: { array: [0, 0, 1, 0, 0, 1, 0, 0, 1] } },
        index: { array: [0, 1, 2] },
      },
      {
        color: [0.2, 0.2, 0.2],
        attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0] } },
        index: { array: [0, 1, 2, 2, 1, 3] },
        brep_faces: [
          { first: 0, last: 0, color: [1, 0, 0] },
          { first: 1, last: 1, color: null },
        ],
      },
      { attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 2] } },
    ],
  });

  it('turns the tree into nodes: names, colours, given normals', () => {
    const model = stepModel(result());
    expect(model.nodes.map((n) => n.name)).toEqual(['Board', 'chip', 'chip', 'part 2']);
    expect(Array.from(model.nodes[0].color)).toEqual([0, 0.5, 0, 1]);
    expect(Array.from(model.nodes[0].mesh.normals)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(Array.from(model.nodes[3].color)).toEqual([0.8, 0.8, 0.8, 1]);
    expect(model.nodes[0].mesh.colors).toBeUndefined();
  });

  it('computes normals when the result has none', () => {
    const m = stepModel(result()).nodes[1].mesh;
    expect(Array.from(m.normals.slice(0, 3))).toEqual([0, 0, 1]);
  });

  it('puts per-face colours on the vertices and leaves the node white', () => {
    const n = stepModel(result()).nodes[1];
    expect(Array.from(n.color)).toEqual([1, 1, 1, 1]);
    const c = n.mesh.colors!;
    // Vertex 0 belongs to the red face; vertex 3 only to the face with no colour, which keeps the mesh's own.
    expect(Array.from(c.slice(0, 4))).toEqual([1, 0, 0, 1]);
    expect(Array.from(c.slice(12, 16)).map((v) => Math.round(v * 10) / 10)).toEqual([0.2, 0.2, 0.2, 1]);
  });

  it('refuses a failed read', () => {
    expect(() => stepModel({ success: false, root: { name: '', meshes: [], children: [] }, meshes: [] })).toThrow();
  });
});
