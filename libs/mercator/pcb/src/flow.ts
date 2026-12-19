// The fewest things that have to be cut to separate two sides (maximum flow, by shortest augmenting paths). Small graphs only: a schematic
// has some hundreds of parts and nets, and the answer is some dozens at most.

/** A capacity that is never cut. */
export const NEVER = 1e9;

export class FlowNetwork {
  private readonly to: number[] = [];
  private readonly left: number[] = [];
  private readonly edges: number[][] = [];

  /** A new node; its number. */
  node(): number {
    this.edges.push([]);
    return this.edges.length - 1;
  }

  /** An edge that carries `capacity` from one node to another, and `back` the other way. */
  edge(from: number, to: number, capacity: number, back = 0): void {
    this.edges[from].push(this.to.length);
    this.to.push(to);
    this.left.push(capacity);
    this.edges[to].push(this.to.length);
    this.to.push(from);
    this.left.push(back);
  }

  /** Sends all the flow there is from `source` to `sink`; null when nothing but uncuttable edges joins them, else what it costs to part them. */
  separate(source: number, sink: number): number | null {
    let total = 0;
    for (;;) {
      const via = new Map<number, number>([[source, -1]]);
      const queue = [source];
      for (let i = 0; i < queue.length && !via.has(sink); i++) {
        for (const edge of this.edges[queue[i]]) {
          if (this.left[edge] <= 0 || via.has(this.to[edge])) continue;
          via.set(this.to[edge], edge);
          queue.push(this.to[edge]);
        }
      }
      if (!via.has(sink)) return total;
      const path: number[] = [];
      for (let at = sink; at !== source; at = this.to[path[path.length - 1] ^ 1]) path.push(via.get(at)!);
      const sent = Math.min(...path.map((edge) => this.left[edge]));
      if (sent >= NEVER / 2) return null;
      for (const edge of path) {
        this.left[edge] -= sent;
        this.left[edge ^ 1] += sent;
      }
      total += sent;
    }
  }

  /** The nodes on the side of `source` after {@link separate}: the cut is between these and the others. */
  sideOf(source: number): Set<number> {
    const side = new Set([source]);
    const queue = [source];
    for (const node of queue) {
      for (const edge of this.edges[node]) {
        if (this.left[edge] <= 0 || side.has(this.to[edge])) continue;
        side.add(this.to[edge]);
        queue.push(this.to[edge]);
      }
    }
    return side;
  }
}
