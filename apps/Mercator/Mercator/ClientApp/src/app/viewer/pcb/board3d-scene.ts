import type { Board3D, Board3DLayer, Item3D } from '@mintplayer/mercator-pcb';
import { extrudePolygon, flatPolygon, mergeMeshes, SceneNode, tube, type MeshData, type Model3D, type Rgba } from '@mintplayer/mercator-view3d';

/** The 3D window's layers, each one node its switch hides (§5.10 T7). */
export const BOARD3D_LAYERS: readonly Board3DLayer[] = ['board', 'copper', 'mask', 'silk', 'parts'];

/**
 * The board's scene (docs/mercator_pcb_PRD.md §5.10 T7): one node per layer, under which the slabs, the flats and the tubes of one
 * colour are one mesh, and each part read from a model is a node of its own at the part's place. A part whose model is not read keeps
 * its box. Returns the layer nodes; the caller adds them to the viewer's root.
 */
export function boardScene(board: Board3D, models: ReadonlyMap<string, Model3D>): ReadonlyMap<Board3DLayer, SceneNode> {
  const layers = new Map<Board3DLayer, SceneNode>(
    BOARD3D_LAYERS.map((layer) => {
      const node = new SceneNode();
      node.name = layer;
      node.tag = layer;
      return [layer, node];
    }),
  );
  const groups = new Map<string, { layer: Board3DLayer; color: Rgba; meshes: MeshData[] }>();
  const put = (item: Item3D & { readonly color: Rgba }, mesh: MeshData): void => {
    const key = `${item.layer}|${item.color.join(',')}`;
    const group = groups.get(key) ?? { layer: item.layer, color: item.color, meshes: [] };
    group.meshes.push(mesh);
    groups.set(key, group);
  };
  for (const item of board.items) {
    switch (item.kind) {
      case 'slab':
        for (const piece of item.pieces) put(item, extrudePolygon(piece, item.z0, item.z1));
        break;
      case 'flat':
        for (const piece of item.pieces) put(item, flatPolygon(piece, item.z, item.side === 0));
        break;
      case 'tube':
        put(item, tube(item.x, item.y, item.outer, item.inner, item.z0, item.z1));
        break;
      case 'body':
        if (item.model !== undefined && models.has(item.model)) break;
        for (const piece of item.pieces) put(item, extrudePolygon(piece, item.z0, item.z1));
        break;
      case 'model': {
        const model = models.get(item.key);
        if (model === undefined) break;
        const part = new SceneNode();
        part.name = item.designator;
        part.tag = item.designator;
        part.matrix = Float64Array.from(item.matrix);
        for (const piece of model.nodes) {
          const node = new SceneNode();
          node.name = piece.name;
          node.mesh = piece.mesh;
          node.color = piece.color;
          node.matrix = Float64Array.from(piece.matrix);
          part.add(node);
        }
        layers.get('parts')?.add(part);
        break;
      }
    }
  }
  for (const group of groups.values()) {
    const node = new SceneNode();
    node.sheet = true;
    node.mesh = mergeMeshes(group.meshes);
    node.color = group.color;
    layers.get(group.layer)?.add(node);
  }
  return layers;
}
