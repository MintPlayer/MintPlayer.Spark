import { BlockRecord } from './generated/blocks/blockrecord';
import { CadObject } from './generated/cadobject';
import { CadDocument } from './generated/document';
import { Entity } from './generated/entities/entity';
import { EntityStream } from './generated/io/documentbuilder';
import { storedClassName, stubOf } from './records';

// An import's stream (docs/mercator_PRD.md D33): where the readers' two passes send the entities. The head pass names
// each entity's class, which the stubs take; the entities pass hands each entity on, built, to the import.

/**
 * Each entity's class by its handle, as the head pass found them. Millions of entities cost 5 bytes each: the handles
 * and class numbers are typed arrays (32 and 8 bits, wider only when a drawing needs it), sorted by handle when first
 * looked up.
 */
export class EntityClasses {
  private handles: Uint32Array | Float64Array = new Uint32Array(1024);
  private numbers: Uint8Array | Uint16Array = new Uint8Array(1024);
  private count = 0;
  private sorted = true;
  private readonly names: string[] = [];
  private readonly numbered = new Map<string, number>();

  get size(): number {
    return this.count;
  }

  add(handle: number, className: string): void {
    let number = this.numbered.get(className);
    if (number === undefined) {
      number = this.names.length;
      if (number > 0xffff) throw new Error('More than 65,536 entity classes.');
      this.names.push(className);
      this.numbered.set(className, number);
      if (number > 0xff && this.numbers instanceof Uint8Array) this.numbers = Uint16Array.from(this.numbers);
    }
    if (handle > 0xffffffff && this.handles instanceof Uint32Array) this.handles = Float64Array.from(this.handles);
    if (this.count === this.handles.length) {
      const handles = this.handles instanceof Uint32Array ? new Uint32Array(this.count * 2) : new Float64Array(this.count * 2);
      handles.set(this.handles);
      this.handles = handles;
      const numbers = this.numbers instanceof Uint8Array ? new Uint8Array(this.count * 2) : new Uint16Array(this.count * 2);
      numbers.set(this.numbers);
      this.numbers = numbers;
    }
    if (this.count > 0 && handle < this.handles[this.count - 1]) this.sorted = false;
    this.handles[this.count] = handle;
    this.numbers[this.count] = number;
    this.count++;
  }

  /** The class of the entity with this handle; undefined for a handle the head pass found no entity with. */
  classOf(handle: number): string | undefined {
    if (!this.sorted) this.sort();
    let low = 0;
    let high = this.count - 1;
    while (low <= high) {
      const middle = (low + high) >>> 1;
      const at = this.handles[middle];
      if (at < handle) low = middle + 1;
      else if (at > handle) high = middle - 1;
      else return this.names[this.numbers[middle]];
    }
    return undefined;
  }

  // By handle. Each pair packs into one double while handle * 65,536 stays exact, so the sort is the engine's own.
  private sort(): void {
    const handles = this.handles.subarray(0, this.count);
    const numbers = this.numbers.subarray(0, this.count);
    let largest = 0;
    for (let i = 0; i < this.count; i++) largest = Math.max(largest, handles[i]);
    if (largest < 2 ** 37) {
      const packed = new Float64Array(this.count);
      for (let i = 0; i < this.count; i++) packed[i] = handles[i] * 65536 + numbers[i];
      packed.sort();
      for (let i = 0; i < this.count; i++) {
        const handle = Math.floor(packed[i] / 65536);
        handles[i] = handle;
        numbers[i] = packed[i] - handle * 65536;
      }
    } else {
      const order = Array.from({ length: this.count }, (_, i) => i).sort((a, b) => handles[a] - handles[b]);
      const sortedHandles = order.map((i) => handles[i]);
      const sortedNumbers = order.map((i) => numbers[i]);
      handles.set(sortedHandles);
      numbers.set(sortedNumbers);
    }
    this.sorted = true;
  }
}

/** What an import does with the entities pass: the head once it is built, then each entity with its owner and place. */
export interface ImportSink {
  begin?(document: CadDocument): void;
  entity(entity: Entity, owner: BlockRecord, place: number): void;
}

/**
 * The stream an import gives the readers (`streamDxf`, `streamDwg`): the classes for the stubs, and the entities to its
 * sink.
 */
export class ImportStream implements EntityStream {
  readonly classes = new EntityClasses();

  constructor(private readonly sink: ImportSink) {}

  skipped(entity: Entity): void {
    this.classes.add(entity.handle, storedClassName(entity));
  }

  begin(document: CadDocument): void {
    this.sink.begin?.(document);
  }

  stub(handle: number): CadObject | null {
    const className = this.classes.classOf(handle);
    return className === undefined ? null : stubOf(className, handle);
  }

  entity(entity: Entity, owner: BlockRecord, place: number): void {
    this.sink.entity(entity, owner, place);
  }
}
