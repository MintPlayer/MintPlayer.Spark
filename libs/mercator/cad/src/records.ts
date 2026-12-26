// The Mercator format (docs/mercator_PRD.md D32): a CadDocument as one JSON record per object with a handle, and back,
// by reflection over the library's generated classes. Every member is kept, with no code per type, and a member the
// library gains is stored at once.
//
// - A record is an object's members, under its handle (hex, as DXF writes it), with its class's name in "$t". The
//   document's own members (the header, the classes, the tables, the root dictionary) are the head.
// - A member that refers to an object with a handle stores {"$h": handle}. Any other class instance is stored in place,
//   with its "$t". So is an object without a handle: the formats give none to what is part of another object (a
//   multileader's context data, a table entity's content and its style override), and it is held once.
// - A plain object, a variant of one of Polyglot's tagged unions (an extended data record), is stored in place as
//   {"$o": members}.
// - A block record stores no list of its entities (D33: they are spread over cells). Each entity in it holds its place
//   in that list as "$k", and a load rebuilds the list from the entities it has, in that order.
// - A block record's draw order (the SORTENTSTABLE its extension dictionary holds as ACAD_SORTENTS, whose block is that
//   record) names its entities, so it travels with them too (D33): each entity it names holds its sorter as
//   "$d": [position in the table's list, sort handle], and a load rebuilds the list in that order. The table keeps the
//   sorters that cannot travel: a second one naming an entity, and one naming no entity of its block. When any sorter
//   travels, "$p" lists the positions of those it keeps.
// - A reference that can lead out of the cell of the record holding it (D33) names its target's class too:
//   {"$h", "$t"}. That is a reference to an entity or to what an entity owns, unless the holder owns the target or the
//   target owns the holder; an owner member never names it. A partial document holds a stub of that class until the
//   target's record loads, and the load fills the stub in place.
// - A member equal to its class's default (what the constructor sets) is left out. Loading starts from a constructed
//   instance, so it comes back.
// - JSON has no form for some values, so they are tagged:
//   - "$n": a non-finite number or -0;
//   - "$i": a bigint;
//   - "$b": bytes (base64);
//   - "$m": a Map, as [key, value] pairs;
//   - "$s": a Set;
//   - "$u": undefined.
// - recordSchema moves when a stored class, member or union variant is renamed or removed, or a default changes: old
//   records left that member out, so a new default would change them silently. Each move comes with a migration, which
//   upgrades older records on load. conformance/records-schema.golden.txt lists every stored class's members and
//   defaults and every variant stored, and the test fails on a change that comes without both.
import * as library from './index';
import { Block, BlockEnd, BlockRecord } from './generated/blocks/blockrecord';
import { CadDictionary, CadObject, NonGraphicalObject, type TableEntry } from './generated/cadobject';
import { Table } from './generated/tables/table';
import { CadDocument } from './generated/document';
import { CadHeader } from './generated/header/cadheader';
import { Entity } from './generated/entities/entity';
import { SortEntitiesTable, Sorter, sortEntitiesTableEntryName } from './generated/objects/smallobjects';
import { PcbLayerRole, type PcbDesign } from './generated/pcb/pcb';
import { DESIGN_PIECE_MEMBERS, designPieceMember, designWithBoards, isDesignPiece, splitDesignHead } from './pcb-records';

/** The records' schema; see the migrations below. */
export const recordSchema = 6;

/** A JSON value in a record. */
export type RecordValue = null | boolean | number | string | RecordValue[] | { [key: string]: RecordValue };

/** An object's stored members, with its class's name in "$t". */
export interface RecordObject {
  $t: string;
  [member: string]: RecordValue;
}

/** What an encoding stored: the classes by name, and the union variants as "tag: members". */
export interface RecordShapes {
  classes: Set<string>;
  variants: Set<string>;
}

/** A document as records: the head (the document's own members) and every object with a handle, by its handle. */
export interface CadRecords {
  schema: number;
  document: RecordObject;
  records: Map<string, RecordObject>;
}

/**
 * migrations[n - 1] upgrades records of schema n to n + 1, in place. A rename or removal of a stored class or member,
 * or a changed default, adds one (see the header).
 */
const migrations: ((records: CadRecords) => void)[] = [
  // 1 → 2 (D33): a block record no longer lists its entities, which hold their places instead, and a reference that
  // can lead out of its cell names its target's class.
  (records) => {
    const all = records.records;
    for (const record of all.values()) {
      const list = record['entities'];
      if (record.$t !== 'BlockRecord' || !Array.isArray(list)) continue;
      list.forEach((reference, place) => {
        const entity = all.get(referenceKey(reference) ?? '');
        if (entity !== undefined) entity['$k'] = place;
      });
      delete record['entities'];
    }
    const entityClasses = new Map<string, boolean>();
    const isEntity = (record: RecordObject | undefined): boolean => {
      if (record === undefined) return false;
      let known = entityClasses.get(record.$t);
      if (known === undefined) entityClasses.set(record.$t, (known = storedClassNamed(record.$t).create() instanceof Entity));
      return known;
    };
    const ownedByEntity = (key: string): boolean => {
      let at: string | undefined = key;
      for (let hops = 0; at !== undefined && hops < 64; hops++) {
        const record = all.get(at);
        if (record === undefined || record.$t === 'BlockRecord') return false;
        if (isEntity(record)) return true;
        at = referenceKey(record['owner']);
      }
      return false;
    };
    const name = (holder: string, value: RecordValue): void => {
      if (value === null || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        for (const item of value) name(holder, item);
        return;
      }
      const key = referenceKey(value);
      if (key === undefined) {
        for (const item of Object.values(value)) name(holder, item);
        return;
      }
      const target = all.get(key);
      if (target === undefined || !ownedByEntity(key)) return;
      if (referenceKey(target['owner']) === holder || referenceKey(all.get(holder)!['owner']) === key) return;
      value['$t'] = target.$t;
    };
    for (const [key, record] of all) {
      for (const [member, value] of Object.entries(record)) if (member !== 'owner') name(key, value);
    }
  },
  // 2 → 3 (D33): a block record's draw order travels with its entities, each holding its sorter as "$d".
  (records) => {
    const all = records.records;
    for (const [blockKey, block] of all) {
      if (block.$t !== 'BlockRecord') continue;
      const tableKey = dictionaryEntry(all.get(referenceKey(block['xDictionary']) ?? ''), sortEntitiesTableEntryName);
      const table = all.get(tableKey ?? '');
      const sorters = table?.['sorters'];
      if (table?.$t !== 'SortEntitiesTable' || referenceKey(table['blockOwner']) !== blockKey || !Array.isArray(sorters)) continue;
      const named = new Set<string>();
      const stayed: RecordValue[] = [];
      const positions: number[] = [];
      sorters.forEach((sorter, position) => {
        const members = sorter as { [key: string]: RecordValue };
        const entityKey = referenceKey(members['entity']) ?? '';
        const entity = all.get(entityKey);
        const first = !named.has(entityKey);
        named.add(entityKey);
        if (first && entityKey !== '0' && entity !== undefined && typeof entity['$k'] === 'number'
          && referenceKey(entity['owner']) === blockKey) {
          entity['$d'] = [position, members['sortHandle']];
        } else {
          stayed.push(sorter);
          positions.push(position);
        }
      });
      if (stayed.length === sorters.length) continue;
      if (stayed.length === 0) {
        delete table['sorters'];
      } else {
        table['sorters'] = stayed;
        table['$p'] = positions;
      }
    }
  },
  // 3 → 4 (docs/mercator_pcb_PRD.md §5.5 C9): a design's copy of a library component keeps when the library changed it
  // (`libraryModified`, an ISO time) instead of a revision number, which a Spark document does not have. The old member goes;
  // the copy then looks older than any library version, so the design offers the update once.
  (records) => {
    const strip = (value: RecordValue): void => {
      if (Array.isArray(value)) {
        for (const item of value) strip(item);
        return;
      }
      if (value === null || typeof value !== 'object') return;
      const members = value as { [key: string]: RecordValue };
      if (members['$t'] === 'PcbComponent') delete members['libraryRevision'];
      for (const member of Object.values(members)) strip(member);
    };
    strip(records.document);
    for (const [, record] of records.records) strip(record);
  },
  // 4 → 5 (docs/mercator_multi_board_PRD.md D2): a design has boards. What it held of its only board goes to that board. The head is
  // enough: a design's layers are in it, and they say how many copper layers the board has.
  (records) => {
    const design = (records.document['header'] as RecordObject | undefined)?.['pcb'];
    if (design === null || typeof design !== 'object' || Array.isArray(design)) return;
    let copper = 0;
    for (const record of records.records.values()) {
      if (record.$t === 'Layer' && (record['pcb'] as RecordObject | null | undefined)?.['role'] === PcbLayerRole.Copper) copper++;
    }
    designWithBoards(design, copper, (type) => ({ $t: type }));
  },
  // 5 → 6 (docs/mercator_pcb_quality_PRD.md Q-D21): a board's rules name its maker, a document, where they named a preset of the program. The
  // preset goes, and the board has no maker until somebody chooses one. A board that never said which fab its files were for took JLCPCB, and
  // takes its maker's now.
  (records) => {
    const strip = (value: RecordValue): void => {
      if (Array.isArray(value)) {
        for (const item of value) strip(item);
        return;
      }
      if (value === null || typeof value !== 'object') return;
      const members = value as { [key: string]: RecordValue };
      if (members['$t'] === 'PcbRules') {
        delete members['preset'];
        delete members['presetChecked'];
      }
      for (const member of Object.values(members)) strip(member);
    };
    strip(records.document);
    for (const [, record] of records.records) strip(record);
  },
];

// The handle a stored dictionary holds under a name, if it holds one.
function dictionaryEntry(dictionary: RecordObject | undefined, name: string): string | undefined {
  const entries = dictionary?.['byName'];
  if (entries === null || typeof entries !== 'object' || Array.isArray(entries) || !Array.isArray(entries['$m'])) return undefined;
  for (const pair of entries['$m']) {
    const [key, entry] = pair as [RecordValue, { [key: string]: RecordValue }];
    if (typeof key === 'string' && key.toUpperCase() === name.toUpperCase()) return referenceKey(entry?.['value']);
  }
  return undefined;
}

/** The number of migrations; the schema test checks there is one for every move of recordSchema. */
export const recordMigrationCount = (): number => migrations.length;

// A class the records can hold: its constructor, which builds the instance a load starts from, its members and their
// defaults, encoded. A member whose default differs between two constructions is always stored.
interface StoredClass {
  name: string;
  create: () => object;
  isObject: boolean;
  members: Set<string> | null;
  defaults: Map<string, RecordValue | typeof varies>;
}

const varies = Symbol('varies');

let byName: Map<string, StoredClass> | null = null;
let byConstructor: Map<unknown, StoredClass> | null = null;

// The library's exported classes, by name and by constructor. Built on first use: the library's index exports this
// module too, so its namespace is complete only once every module has loaded. A minifier renames classes, but it keeps
// a namespace's export names.
function classes(): Map<unknown, StoredClass> {
  if (byConstructor === null) {
    byName = new Map();
    byConstructor = new Map();
    for (const [name, value] of Object.entries(library)) {
      if (typeof value !== 'function' || value.prototype === undefined || byConstructor.has(value)) continue;
      const type = value as unknown as new () => object;
      const stored: StoredClass = {
        name,
        create: () => new type(),
        isObject: value.prototype instanceof CadObject,
        members: null,
        defaults: new Map(),
      };
      byName.set(name, stored);
      byConstructor.set(value, stored);
    }
  }
  return byConstructor;
}

function storedClassNamed(name: string): StoredClass {
  classes();
  const stored = byName!.get(name);
  if (stored === undefined) throw new Error(`The records hold a ${name}, which the library does not have: a migration is missing.`);
  return prepared(stored);
}

function storedClassOf(value: object): StoredClass {
  const stored = classes().get(Object.getPrototypeOf(value)?.constructor);
  if (stored === undefined) {
    throw new Error(`A ${Object.getPrototypeOf(value)?.constructor?.name ?? 'plain object'} cannot be stored: the library does not export its class.`);
  }
  return prepared(stored);
}

const preparing = new Set<StoredClass>();

// Builds a class twice and encodes the members of both: the first gives the defaults, the second shows which vary.
function prepared(stored: StoredClass): StoredClass {
  if (stored.members !== null) return stored;
  if (preparing.has(stored)) throw new Error(`${stored.name}'s default holds another ${stored.name}.`);
  preparing.add(stored);
  try {
    let first: object;
    let second: object;
    try {
      first = stored.create();
      second = stored.create();
    } catch (error) {
      throw new Error(`A ${stored.name} cannot be stored: its constructor needs arguments (${error instanceof Error ? error.message : String(error)}).`);
    }
    const context = new Encoding(false);
    const members = Object.keys(first);
    for (const member of members) {
      const value = context.encode((first as Record<string, unknown>)[member]);
      const again = context.encode((second as Record<string, unknown>)[member]);
      stored.defaults.set(member, same(value, again) ? value : varies);
    }
    stored.members = new Set(members);
    return stored;
  } finally {
    preparing.delete(stored);
  }
}

/** The document as records, every object it reaches by its handle. `shapes` receives what was stored. */
export function toRecords(document: CadDocument, shapes?: RecordShapes): CadRecords {
  const encoded = encodeRecords(document, shapes);
  return { schema: encoded.schema, document: encoded.document, records: new Map(encoded.records) };
}

/** The records as {@link toRecords} gives them, but each encoded only when the iteration reaches it. */
export interface EncodedRecords {
  schema: number;
  document: RecordObject;
  records: Iterable<[handle: string, record: RecordObject]>;
}

/**
 * The document as records, encoded as they are iterated, so a caller that writes each one out holds one record at a
 * time rather than all of them (the import, D13). The head is encoded at once; the records iterate once.
 */
export function encodeRecords(document: CadDocument, shapes?: RecordShapes): EncodedRecords {
  const context = new Encoding(true, shapes);
  const whole = context.encode(document) as RecordObject;
  const design = splitDesignHead(whole);
  function* records(): Generator<[string, RecordObject]> {
    if (design !== null) yield* design.pieces;
    // The queue grows while it is walked: an object's members reach further objects.
    for (let i = 0; i < context.queue.length; i++) {
      const object = context.queue[i];
      yield [handleKey(object.handle), context.encodeObject(object, true)];
    }
  }
  return { schema: recordSchema, document: design?.document ?? whole, records: records() };
}

/** The document the records hold. Records of an older schema are upgraded first, in place. */
export function fromRecords(records: CadRecords): CadDocument {
  const partial = PartialDocument.open(records);
  const missing = partial.missing();
  if (missing !== undefined) throw new Error(`Record ${missing} is referred to, but missing.`);
  return partial.document;
}

// Upgrades records of an older schema in place. A migration sees every record it is given, so a partial set (a head
// without its cells) must already be of the current schema.
function upgrade(records: CadRecords): void {
  if (records.schema > recordSchema) {
    throw new Error(`The records are of schema ${records.schema}, newer than this library's ${recordSchema}.`);
  }
  for (let schema = records.schema; schema < recordSchema; schema++) {
    migrations[schema - 1](records);
    records.schema = schema + 1;
  }
}

/**
 * A document loaded in parts (D33): the head first, then cells, in any order. A reference into a cell that hasn't
 * loaded holds a stub of the target's class, with its handle; the cell's load fills that stub in place, so whatever
 * held it holds the loaded object. Each entity joins its block record's list at its place, so the lists hold what is
 * loaded, in order.
 */
export class PartialDocument {
  private readonly objects = new Map<string, CadObject>();
  private readonly stubs = new Set<string>();
  private readonly places = new WeakMap<CadObject, number>();
  private readonly sorterPlaces = new WeakMap<Sorter, number>();
  private readonly decoding = new Decoding(this.objects, this.stubs);
  private loadedDocument: CadDocument | null = null;
  // A PCB design's nets, components, implementations and boards, by the key of their record (pcb-records.ts).
  private readonly pieces = new Map<string, object>();

  private constructor() {}

  /**
   * Opens the head: the document's own members and the records that travel with no entity (or every record, which is
   * a whole load). An older schema is upgraded first, which needs every record. A PCB design's items that stand in the header, as they
   * did before they were records (multi-board PRD D40), become records of `head` here, so whoever keeps `head` sees one form.
   */
  static open(head: CadRecords): PartialDocument {
    upgrade(head);
    const design = splitDesignHead(head.document);
    if (design !== null) {
      head.document = design.document;
      for (const [key, record] of design.pieces) head.records.set(key, record);
    }
    const partial = new PartialDocument();
    partial.load(head.records);
    const document = partial.decoding.decode(head.document);
    if (!(document instanceof CadDocument)) throw new Error('The records\' head is not a document.');
    partial.loadedDocument = document;
    if (partial.pieces.size > 0) partial.foldDesign();
    return partial;
  }

  // A design's lists made again from their records, each in the order of its ids.
  private foldDesign(): void {
    const design = this.loadedDocument?.header.pcb as (PcbDesign & Record<string, unknown>) | null | undefined;
    if (design === null || design === undefined) return;
    const lists = new Map<string, [string, object][]>(DESIGN_PIECE_MEMBERS.map((member) => [member, []]));
    for (const piece of this.pieces) lists.get(designPieceMember(piece[0]))!.push(piece);
    for (const [member, items] of lists) (design as Record<string, unknown>)[member] = items.sort(([a], [b]) => (a < b ? -1 : 1)).map(([, item]) => item);
  }

  get document(): CadDocument {
    return this.loadedDocument!;
  }

  /** Loads records of the current schema: a cell's, say. A record already loaded throws. */
  load(records: Iterable<[handle: string, record: RecordObject]>): void {
    const loaded: [CadObject, RecordObject][] = [];
    let designChanged = false;
    for (const [key, record] of records) {
      // Put again, it takes the place of the one there.
      if (isDesignPiece(key)) {
        this.pieces.set(key, this.decoding.decode(record) as object);
        designChanged = true;
        continue;
      }
      const stored = storedClassNamed(record.$t);
      if (!stored.isObject) throw new Error(`Record ${key} is a ${stored.name}, which has no handle.`);
      let object = this.objects.get(key);
      if (object === undefined) {
        object = stored.create() as CadObject;
        object.handle = parseInt(key, 16);
        this.objects.set(key, object);
      } else if (!this.stubs.delete(key)) {
        throw new Error(`Record ${key} is loaded twice.`);
      } else if (storedClassOf(object) !== stored) {
        throw new Error(`Record ${key} is a ${stored.name}, but a reference to it names a ${storedClassOf(object).name}.`);
      }
      loaded.push([object, record]);
    }
    if (designChanged) this.foldDesign();
    for (const [object, record] of loaded) this.decoding.fill(object, record, true);
    const tables = new Set<CadObject>();
    for (const [object] of loaded) {
      if (!(object instanceof Table)) continue;
      this.replaceTable(object);
      tables.add(object);
    }
    // A table put with its entries lists the new objects already: its record's references found them.
    for (const [object] of loaded) {
      const table = object.owner;
      if (!(object instanceof Table) && table instanceof Table && !tables.has(table)) this.replaceEntry(object as TableEntry, table);
    }
    // The same for a dictionary's entry, and a dictionary, put again: a new sheet puts ACAD_LAYOUT again, and with the root
    // dictionary still holding the old one the sheet had no tab (annotation PRD, Stage 4's browser tests).
    const batch = new Set(loaded.map(([object]) => object));
    for (const [object] of loaded) {
      if (!(object instanceof NonGraphicalObject)) continue;
      const dictionary = object.owner;
      if (dictionary instanceof CadDictionary && !batch.has(dictionary)) this.replaceDictionaryEntry(object, dictionary);
      if (object instanceof CadDictionary) this.replaceRoot(object);
    }
    this.place(loaded);
    this.order(loaded);
  }

  // A table put again (an edit that adds an entry) is a new object: the document's member of the same handle becomes it,
  // and its entries are owned by it.
  private replaceTable(table: Table<TableEntry>): void {
    const document = this.loadedDocument as unknown as Record<string, unknown> | null;
    if (document === null) return;
    for (const member of Object.keys(document)) {
      const old = document[member];
      if (old === table || !(old instanceof Table) || old.handle !== table.handle) continue;
      document[member] = table;
      for (const item of table.items) item.owner = table;
    }
  }

  // An entry put again on its own (a layer's state, styles PRD D43) is a new object too: its table lists it in the old
  // one's place, and under its name, so a lookup by name finds the record as put. A new entry comes with its table.
  private replaceEntry(entry: TableEntry, table: Table<TableEntry>): void {
    const index = table.items.findIndex((item) => item !== entry && item.handle === entry.handle);
    if (index < 0) return;
    const old = table.items[index];
    table.items[index] = entry;
    if (old.name.toUpperCase() === entry.name.toUpperCase()) return;
    table.byName.delete(old.name.toUpperCase());
    table.byName.set(entry.name.toUpperCase(), index);
  }

  // An object put again in a dictionary that was not: the dictionary's entry holds the new object, under the same key.
  private replaceDictionaryEntry(object: NonGraphicalObject, dictionary: CadDictionary): void {
    for (const entry of dictionary.byName.values()) if (entry.value !== object && entry.value.handle === object.handle) entry.value = object;
  }

  // The root dictionary put again: the document holds the new one.
  private replaceRoot(dictionary: CadDictionary): void {
    const document = this.loadedDocument;
    if (document !== null && document.rootDictionary !== null && document.rootDictionary !== dictionary && document.rootDictionary.handle === dictionary.handle) {
      document.rootDictionary = dictionary;
    }
  }

  // Adds each loaded entity to its block record's list, at its place, merging with what is there.
  private place(loaded: [CadObject, RecordObject][]): void {
    const joining = new Map<BlockRecord, Entity[]>();
    for (const [object, record] of loaded) {
      const place = record['$k'];
      if (place === undefined) continue;
      const block = object.owner;
      if (typeof place !== 'number' || !(object instanceof Entity) || !(block instanceof BlockRecord)) {
        throw new Error(`Record ${handleKey(object.handle)} has a place, but is no entity of a block record.`);
      }
      this.places.set(object, place);
      let joined = joining.get(block);
      if (joined === undefined) joining.set(block, (joined = []));
      joined.push(object);
    }
    const placeOf = (entity: Entity): number => this.places.get(entity) ?? -1;
    for (const [block, joined] of joining) block.entities = merge(block.entities, joined, placeOf);
  }

  // Adds each loaded entity's sorter to its block record's draw order, at its position, merging with what is there. A
  // draw order's own sorters, the ones that could not travel, stand where its "$p" says, or in list order.
  private order(loaded: [CadObject, RecordObject][]): void {
    for (const [object, record] of loaded) {
      if (!(object instanceof SortEntitiesTable)) continue;
      const positions = record['$p'];
      object.sorters.forEach((sorter, i) => this.sorterPlaces.set(sorter, Array.isArray(positions) ? (positions[i] as number) : i));
    }
    const joining = new Map<SortEntitiesTable, Sorter[]>();
    for (const [object, record] of loaded) {
      const stored = record['$d'];
      if (stored === undefined) continue;
      const block = object.owner;
      const table = object instanceof Entity && block instanceof BlockRecord ? drawOrderOf(block) : null;
      if (table === null || !Array.isArray(stored) || typeof stored[0] !== 'number' || typeof stored[1] !== 'number') {
        throw new Error(`Record ${handleKey(object.handle)} has a sorter, but its block record has no draw order.`);
      }
      const sorter = new Sorter(object as Entity, stored[1]);
      this.sorterPlaces.set(sorter, stored[0]);
      let joined = joining.get(table);
      if (joined === undefined) joining.set(table, (joined = []));
      joined.push(sorter);
    }
    const placeOf = (sorter: Sorter): number => this.sorterPlaces.get(sorter) ?? -1;
    for (const [table, joined] of joining) table.sorters = merge(table.sorters, joined, placeOf);
  }

  /**
   * Records decoded into objects of their own, outside the document (§5.37): what a transform changes, or copies. A
   * reference among them resolves to its copy, any other to the document's object (a stub where it hasn't loaded, which
   * the document does not keep). With `handles`, each takes its new handle by its old one: a copy that needs its own.
   * The objects come in the records' order.
   */
  detached(records: readonly (readonly [string, RecordObject])[], handles?: ReadonlyMap<string, number>): CadObject[] {
    const own = new Map<string, CadObject>();
    const objects: [CadObject, RecordObject][] = [];
    for (const [key, record] of records) {
      const stored = storedClassNamed(record.$t);
      if (!stored.isObject) throw new Error(`Record ${key} is a ${stored.name}, which has no handle.`);
      const object = stored.create() as CadObject;
      object.handle = handles?.get(key) ?? parseInt(key, 16);
      own.set(key, object);
      objects.push([object, record]);
    }
    const document = this.objects;
    const lookup = {
      get: (key: string) => own.get(key) ?? document.get(key),
      set: (key: string, object: CadObject) => own.set(key, object),
    } as unknown as Map<string, CadObject>;
    const decoding = new Decoding(lookup, new Set());
    for (const [object, record] of objects) decoding.fill(object, record, true);
    return objects.map(([object]) => object);
  }

  /**
   * A header edit (styles PRD D37): the header's members `set` take the values the head stores them as, and the ones in
   * `unset` return to their defaults.
   */
  setHeader(set: { readonly [member: string]: RecordValue }, unset: readonly string[]): void {
    const header = this.document.header as unknown as Record<string, unknown>;
    const decoded = this.decoding.decode({ $t: 'CadHeader', ...set }) as Record<string, unknown>;
    for (const member of Object.keys(set)) header[member] = decoded[member];
    const defaults = new CadHeader() as unknown as Record<string, unknown>;
    for (const member of unset) header[member] = defaults[member];
    if ('pcb' in set) this.foldDesign();
  }

  /** Whether the handle's record has loaded. */
  isLoaded(handle: string): boolean {
    return this.objects.has(handle) && !this.stubs.has(handle);
  }

  /** The stub standing in for a handle whose record hasn't loaded, if a reference made one. */
  stub(handle: string): CadObject | undefined {
    return this.stubs.has(handle) ? this.objects.get(handle) : undefined;
  }

  /** The object for a handle: loaded, or a stub. */
  object(handle: string): CadObject | undefined {
    return this.objects.get(handle);
  }

  /**
   * With every record loaded: a handle that is referred to but has no record, if there is one. An object that only watched another one
   * (a reactor) may be gone: an erased picture's is still in the list of its image's definition, which the head keeps
   * (docs/mercator_3d_views_PRD.md F46). Such a watcher leaves the lists here.
   */
  missing(): string | undefined {
    const gone = new Set<CadObject>();
    for (const key of this.stubs) {
      if (this.decoding.needed.has(key)) return key;
      gone.add(this.objects.get(key)!);
    }
    if (gone.size === 0) return undefined;
    for (const object of this.objects.values()) {
      if (object.reactors === null || !object.reactors.some((reactor) => gone.has(reactor))) continue;
      const left = object.reactors.filter((reactor) => !gone.has(reactor));
      object.reactors = left.length === 0 ? null : left;
    }
    for (const { handle } of gone) this.objects.delete(handleKey(handle));
    this.stubs.clear();
    return undefined;
  }

  /**
   * Forgets records (an edit's remove, D12, PRD §5.33): each object goes, and an entity leaves its block record's list
   * and draw order. A reference another loaded object holds keeps the removed object: the command removes what refers to
   * it too. Loading the handle again makes a new object.
   */
  remove(handles: Iterable<string>): void {
    const leaving = new Map<BlockRecord, Set<CadObject>>();
    let designChanged = false;
    for (const key of handles) {
      if (this.pieces.delete(key)) designChanged = true;
      const object = this.objects.get(key);
      if (object === undefined) continue;
      this.objects.delete(key);
      this.stubs.delete(key);
      const block = object.owner;
      if (object instanceof Entity && block instanceof BlockRecord) {
        this.places.delete(object);
        let left = leaving.get(block);
        if (left === undefined) leaving.set(block, (left = new Set()));
        left.add(object);
      }
    }
    if (designChanged) this.foldDesign();
    for (const [block, left] of leaving) {
      block.entities = block.entities.filter((entity) => !left.has(entity));
      const table = drawOrderOf(block);
      if (table !== null) table.sorters = table.sorters.filter((sorter) => !left.has(sorter.entity));
    }
  }
}

// A list in place order with `joined` merged in, sorted first. Equal places keep the list's item first.
function merge<T>(current: T[], joined: T[], placeOf: (item: T) => number): T[] {
  joined.sort((a, b) => placeOf(a) - placeOf(b));
  const merged: T[] = new Array(current.length + joined.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < current.length && j < joined.length) merged[k++] = placeOf(current[i]) <= placeOf(joined[j]) ? current[i++] : joined[j++];
  while (i < current.length) merged[k++] = current[i++];
  while (j < joined.length) merged[k++] = joined[j++];
  return merged;
}

/**
 * The entity a record travels with (D33): the record itself when it is an entity of a block record (it has a place),
 * else the entity that owns it, through whatever owns it in between. Null for the head: a record no such entity owns.
 */
export function travelsWith(records: ReadonlyMap<string, RecordObject>, handle: string): string | null {
  let at: string | undefined = handle;
  for (let hops = 0; at !== undefined && hops < 64; hops++) {
    const record = records.get(at);
    if (record === undefined) return null;
    if (typeof record['$k'] === 'number') return at;
    at = referenceKey(record['owner']);
  }
  return null;
}

/** The class an object is stored as. */
export function storedClassName(object: object): string {
  return storedClassOf(object).name;
}

/** The handle a stored reference holds, if the value is one. */
export function referenceKey(value: RecordValue | undefined): string | undefined {
  if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const key = value['$h'];
  return typeof key === 'string' ? key : undefined;
}

/**
 * Every stored class's members and defaults, one class per block, sorted, then `variants`, the union variants (union
 * types are TypeScript's alone, so the test reads them from the generated declarations). The classes: CadDocument,
 * every class with a handle, `others` (the test passes what its samples store), and every class their defaults hold.
 * The schema test compares this with its golden.
 */
export function describeRecordSchema(others: Iterable<string>, variants: Iterable<string>): string {
  classes();
  const names = new Set<string>(['CadDocument', ...others]);
  for (const [name, stored] of byName!) {
    if (stored.isObject && !isAbstract(stored)) names.add(name);
  }
  for (const name of names) {
    const type = byName!.get(name);
    if (type === undefined || isAbstract(type)) continue;
    for (const value of type.defaults.values()) {
      if (value !== varies) typesIn(value, names);
    }
  }
  const lines = [`schema ${recordSchema}`];
  for (const name of [...names].sort()) {
    // A class a document could hold but a record cannot: shown, so that it is seen.
    const type = byName!.get(name);
    if (type === undefined) {
      lines.push(`${name} (not exported: cannot be stored)`);
      continue;
    }
    if (isAbstract(type)) {
      lines.push(`${name} (cannot be built without arguments)`);
      continue;
    }
    lines.push(name);
    for (const member of type.members!) {
      if (name === 'BlockRecord' && member === 'entities') {
        lines.push('  entities (not stored: each entity holds its place, $k)');
        continue;
      }
      if (name === 'SortEntitiesTable' && member === 'sorters') {
        lines.push('  sorters (of a block\'s draw order, only those that cannot travel, at $p: each entity holds its own, $d)');
        continue;
      }
      const value = type.defaults.get(member)!;
      lines.push(`  ${member}${value === varies ? ' (varies)' : ` = ${JSON.stringify(value)}`}`);
    }
  }
  for (const variant of [...variants].sort()) lines.push(`variant ${variant}`);
  return lines.join('\n') + '\n';
}

// Adds the classes an encoded value holds in place. A Set grows while it is iterated, so their defaults are visited too.
function typesIn(value: RecordValue, names: Set<string>): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) typesIn(item, names);
    return;
  }
  if (typeof value['$t'] === 'string') names.add(value['$t']);
  for (const item of Object.values(value)) typesIn(item, names);
}

// An abstract class's constructor still runs in JavaScript; one that throws when built alone is left out of the schema.
function isAbstract(stored: StoredClass): boolean {
  try {
    prepared(stored);
    return false;
  } catch {
    return true;
  }
}

const handleKey = (handle: number): string => handle.toString(16).toUpperCase();

// A part of a document that an import encodes on its own (D33): which referred objects are its records, where its
// entity stands and the sorter it holds, which sorters of a draw order travelled, and what it refers to outside itself.
interface Part {
  admits(object: CadObject): boolean;
  placeOf(object: CadObject): number | undefined;
  sorterOf(object: CadObject): [position: number, sortHandle: number] | undefined;
  travelled(table: SortEntitiesTable): ReadonlySet<number>;
  outside(object: CadObject): void;
}

const nothingTravelled: ReadonlySet<number> = new Set();

/** A block record's draw order: the SORTENTSTABLE its extension dictionary holds, if that table is the record's. */
function drawOrderOf(block: BlockRecord): SortEntitiesTable | null {
  const table = block.xDictionary?.get(sortEntitiesTableEntryName) ?? null;
  return table instanceof SortEntitiesTable && sameObject(table.blockOwner, block) ? table : null;
}

/**
 * Each table's first sorter by its entity's handle, built when first asked for. Only the first sorter naming an entity
 * travels with it; a handle of 0 (an object no document has numbered yet) travels with none.
 */
class FirstSorters {
  private readonly byTable = new WeakMap<SortEntitiesTable, Map<number, number>>();

  of(table: SortEntitiesTable): Map<number, number> {
    let first = this.byTable.get(table);
    if (first === undefined) {
      first = new Map();
      table.sorters.forEach((sorter, position) => {
        const handle = sorter.entity?.handle ?? 0;
        if (handle !== 0 && !first!.has(handle)) first!.set(handle, position);
      });
      this.byTable.set(table, first);
    }
    return first;
  }

  /** The sorter an entity at a place in its block record holds: the first naming it in the record's draw order. */
  sorterOf(entity: Entity, hasPlace: boolean): [position: number, sortHandle: number] | undefined {
    const block = entity.owner;
    if (!hasPlace || !(block instanceof BlockRecord)) return undefined;
    const table = drawOrderOf(block);
    if (table === null) return undefined;
    const position = this.of(table).get(entity.handle);
    return position === undefined ? undefined : [position, table.sorters[position].sortHandle];
  }
}

// Whether two references name one object: the same object, or the same handle. An import's head pass builds what an
// entity owns before the entity, owned by the entity's stub, which the entities pass's entity then stands for.
const sameObject = (a: CadObject | null, b: CadObject | null): boolean =>
  a === b || (a !== null && b !== null && a.handle !== 0 && a.handle === b.handle);

// Whether an object is the head's (D33): no entity of a block record owns it, through whatever owns it in between. A
// block's BLOCK and ENDBLK are its record's.
function inHead(object: CadObject): boolean {
  let at: CadObject | null = object;
  for (let hops = 0; at !== null && hops < 64; hops++, at = at.owner) {
    if (at instanceof BlockRecord) return true;
    if (at instanceof Entity && !(at instanceof Block) && !(at instanceof BlockEnd)) return false;
  }
  return true;
}

/**
 * An import's records, part by part (D33): each entity as the entities pass hands it on, with what travels with it,
 * then the head, once every entity has gone by. Together they are the records {@link encodeRecords} gives for the
 * whole document, with the same places.
 */
export class PartEncoder {
  // The head's objects that entities referred to, which the head stores even where no head member reaches them.
  private readonly reached = new Map<string, CadObject>();
  private readonly firsts = new FirstSorters();
  // Each draw order's sorters that went by with their entities, by position: the head's table keeps the rest.
  private readonly claimed = new Map<SortEntitiesTable, Set<number>>();

  constructor(private readonly shapes?: RecordShapes) {}

  /** An entity's records: the entity at its place, and every record that travels with it. */
  entity(entity: Entity, place: number): [handle: string, record: RecordObject][] {
    // The part's objects by handle. What the head pass built (an extension dictionary, an unknown object's references)
    // may hold a stub of one of them, which stands for it: a reference, not a record of its own.
    const members = new Map<number, CadObject>([[entity.handle, entity]]);
    const context = new Encoding(true, this.shapes, {
      // What the entity owns, through whatever owns it in between, and the entities it owns (an insert's attributes).
      admits: (object) => {
        const member = members.get(object.handle);
        if (member !== undefined) return member === object;
        for (let at: CadObject | null = object, hops = 0; at !== null && hops < 64; hops++, at = at.owner) {
          if (members.has(at.handle)) {
            members.set(object.handle, object);
            return true;
          }
          if (at instanceof BlockRecord) return false;
        }
        return false;
      },
      placeOf: (object) => (object === entity ? place : undefined),
      sorterOf: (object) => {
        if (object !== entity) return undefined;
        const sorter = this.firsts.sorterOf(entity, true);
        if (sorter !== undefined) {
          const table = drawOrderOf(entity.owner as BlockRecord)!;
          let claimed = this.claimed.get(table);
          if (claimed === undefined) this.claimed.set(table, (claimed = new Set()));
          claimed.add(sorter[0]);
        }
        return sorter;
      },
      travelled: () => nothingTravelled,
      outside: (object) => {
        if (object.handle !== 0 && inHead(object)) this.reached.set(handleKey(object.handle), object);
      },
    });
    context.root(entity);
    const records: [string, RecordObject][] = [];
    for (let i = 0; i < context.queue.length; i++) {
      const object = context.queue[i];
      records.push([handleKey(object.handle), context.encodeObject(object, true)]);
    }
    return records;
  }

  /**
   * The record of one object that is no entity (a style a dictionary holds), with what it refers to by handle: the objects it refers to are
   * not encoded, the document holds them already (annotation PRD D29, a new multileader style).
   */
  object(object: CadObject): RecordObject {
    const context = new Encoding(true, this.shapes, { admits: () => false, placeOf: () => undefined, sorterOf: () => undefined, travelled: () => nothingTravelled, outside: () => undefined });
    return context.encodeObject(object, true);
  }

  /** The head: the document's own members, and every record of the head that they or the entities reach. */
  head(document: CadDocument): EncodedRecords {
    const context = new Encoding(true, this.shapes, {
      admits: inHead,
      placeOf: () => undefined,
      sorterOf: () => undefined,
      travelled: (table) => this.claimed.get(table) ?? nothingTravelled,
      outside: () => undefined,
    });
    const whole = context.encode(document) as RecordObject;
    const design = splitDesignHead(whole);
    // Checked again: an entity may have referred to an object before the object's owner, an entity met later, was
    // built (an extension dictionary takes its owner from the entity's build).
    for (const object of this.reached.values()) if (inHead(object)) context.root(object);
    function* records(): Generator<[string, RecordObject]> {
      if (design !== null) yield* design.pieces;
      for (let i = 0; i < context.queue.length; i++) {
        const object = context.queue[i];
        yield [handleKey(object.handle), context.encodeObject(object, true)];
      }
    }
    return { schema: recordSchema, document: design?.document ?? whole, records: records() };
  }
}

/**
 * A member's value as the head's record stores it: what a header command sets (`headerCommand`), such as the PCB design a part's placing
 * changes (PCB PRD §5.5 C3). An object with a handle stands as a reference to its record, as it does in the head.
 */
export function recordValueOf(value: unknown): RecordValue {
  return new Encoding(false).encode(value);
}

/** The way back of {@link recordValueOf}, for a value that refers to no object with a handle, such as a board of a design. */
export function valueOfRecord(value: RecordValue): unknown {
  return new Decoding(new Map(), new Set()).decode(value);
}

/** A stub (D33): an object of the stored class, with only its handle, standing in for one stored elsewhere. */
export function stubOf(className: string, handle: number): CadObject {
  const stored = storedClassNamed(className);
  if (!stored.isObject) throw new Error(`A ${className} has no handle: it cannot stand in for a record.`);
  const stub = stored.create() as CadObject;
  stub.handle = handle;
  return stub;
}

class Encoding {
  readonly queue: CadObject[] = [];
  private readonly objects = new Map<string, CadObject>();
  private readonly open = new Set<object>();
  private readonly embedded = new Set<CadObject>();
  // The record being encoded and its member: a reference's class is named by where it stands (see the header).
  private holder: CadObject | null = null;
  private member = '';
  // Each block record's entities by their place, built when the first of them is encoded.
  private readonly places = new Map<BlockRecord, Map<CadObject, number>>();
  private readonly firsts = new FirstSorters();
  // Each draw order's sorters that travel with their entities, by position.
  private readonly travelledBy = new Map<SortEntitiesTable, ReadonlySet<number>>();

  // collect: an object with a handle becomes a record, and one without is stored in place. Defaults are encoded without
  // it: their objects are new ones, with handle 0, which no document holds, and each stands as {"$h": "0"}. A stored
  // object never equals that, so it is never left out for one.
  // part: an import's part (D33); without one, every object reached is a record.
  constructor(private readonly collect: boolean, private readonly shapes?: RecordShapes, private readonly part?: Part) {}

  // A record to encode, as though a member referred to it.
  root(object: CadObject): void {
    const key = handleKey(object.handle);
    const known = this.objects.get(key);
    if (known === undefined) {
      this.objects.set(key, object);
      this.queue.push(object);
    } else if (known !== object) {
      throw new Error(`A ${storedClassOf(known).name} and a ${storedClassOf(object).name} both have handle ${key}.`);
    }
  }

  encode(value: unknown): RecordValue {
    switch (typeof value) {
      case 'number':
        return Number.isFinite(value) && !Object.is(value, -0) ? value : { $n: Object.is(value, -0) ? '-0' : String(value) };
      case 'string':
      case 'boolean':
        return value;
      case 'bigint':
        return { $i: value.toString() };
      case 'undefined':
        return { $u: true };
      case 'object':
        break;
      default:
        throw new Error(`A ${typeof value} cannot be stored.`);
    }
    if (value === null) return null;
    if (Array.isArray(value)) return value.map((item) => this.encode(item));
    if (value instanceof CadObject) {
      if (value.handle !== 0 || !this.collect) return this.reference(value);
      if (this.embedded.has(value)) throw new Error(`A ${storedClassOf(value).name} without a handle is held twice.`);
      this.embedded.add(value);
    }
    if (value instanceof Uint8Array && value.constructor === Uint8Array) return { $b: toBase64(value) };
    if (value instanceof Map) return { $m: [...value].map(([key, item]) => [this.encode(key), this.encode(item)]) };
    if (value instanceof Set) return { $s: [...value].map((item) => this.encode(item)) };
    if (this.open.has(value)) throw new Error(`A ${value.constructor?.name ?? 'plain object'} holds itself.`);
    this.open.add(value);
    try {
      const prototype = Object.getPrototypeOf(value);
      return prototype === Object.prototype || prototype === null ? this.encodePlain(value) : this.encodeObject(value, false);
    } finally {
      this.open.delete(value);
    }
  }

  // A union variant: every member, with no defaults to leave out.
  private encodePlain(value: object): RecordValue {
    const members: Record<string, RecordValue> = {};
    for (const [member, item] of Object.entries(value)) members[member] = this.encode(item);
    if (this.shapes !== undefined) {
      const tag = (value as { tag?: unknown }).tag;
      this.shapes.variants.add(`${typeof tag === 'string' ? tag : '(no tag)'}: ${Object.keys(value).join(', ')}`);
    }
    return { $o: members };
  }

  // An object's members that differ from its class's defaults. A record leaves out the handle: it is the record's key.
  encodeObject(value: object, isRecord: boolean): RecordObject {
    const stored = storedClassOf(value);
    this.shapes?.classes.add(stored.name);
    const result: RecordObject = { $t: stored.name };
    if (isRecord) {
      this.holder = value as CadObject;
      const place = this.part !== undefined ? this.part.placeOf(value as CadObject) : this.placeOf(value as CadObject);
      if (place !== undefined) result['$k'] = place;
      const sorter = this.part !== undefined ? this.part.sorterOf(value as CadObject) : this.sorterOf(value as CadObject);
      if (sorter !== undefined) result['$d'] = sorter;
    }
    const members = value as Record<string, unknown>;
    const isBlock = value instanceof BlockRecord;
    const isDrawOrder = isRecord && value instanceof SortEntitiesTable;
    for (const member of Object.keys(value)) {
      if (isRecord && member === 'handle') continue;
      // A block record's entities are records of their own, each with its place, but no record lists them.
      if (isBlock && member === 'entities') {
        if (this.collect) for (const entity of (value as BlockRecord).entities) this.reference(entity);
        continue;
      }
      if (isRecord) this.member = member;
      // A draw order keeps the sorters that did not travel with their entities, and where they stand.
      if (isDrawOrder && member === 'sorters') {
        const table = value as SortEntitiesTable;
        const travelled = this.part !== undefined ? this.part.travelled(table) : this.travelled(table);
        if (travelled.size > 0) {
          const positions: number[] = [];
          const stayed = table.sorters.filter((_, position) => !travelled.has(position) && positions.push(position) > 0);
          if (stayed.length > 0) {
            result['sorters'] = this.encode(stayed);
            result['$p'] = positions;
          }
          continue;
        }
      }
      const fallback = stored.defaults.get(member);
      if (fallback === undefined && !stored.members!.has(member)) {
        throw new Error(`A ${stored.name} has a member its constructor does not set: ${member}.`);
      }
      const item = members[member];
      // Most members are numbers, strings or booleans: compare those before encoding them.
      if (fallback !== varies && (typeof item === 'number' || typeof item === 'string' || typeof item === 'boolean')
        && Object.is(item, fallback)) continue;
      let encoded: RecordValue;
      try {
        encoded = this.encode(item);
      } catch (error) {
        // The path to the value, outermost first.
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(message.startsWith('At ') ? message.replace(/^At /, `At ${stored.name}.${member} > `)
          : `At ${stored.name}.${member}: ${message}`);
      }
      if (fallback !== varies && same(encoded, fallback!)) continue;
      result[member] = encoded;
    }
    return result;
  }

  private reference(object: CadObject): RecordValue {
    const key = handleKey(object.handle);
    if (this.collect) {
      if (this.part !== undefined && !this.part.admits(object)) {
        this.part.outside(object);
      } else {
        this.root(object);
      }
      if (this.member !== 'owner' && this.mayLeaveCell(object)) return { $h: key, $t: storedClassOf(object).name };
    }
    return { $h: key };
  }

  // Whether the target can lie in another cell than the record holding it (D33): it is an entity or something an
  // entity owns, and it neither owns the holder nor is owned by it.
  private mayLeaveCell(target: CadObject): boolean {
    const holder = this.holder;
    if (holder !== null && (sameObject(target.owner, holder) || sameObject(holder.owner, target))) return false;
    let at: CadObject | null = target;
    for (let hops = 0; at !== null && hops < 64; hops++, at = at.owner) {
      if (at instanceof Entity) return true;
      if (at instanceof BlockRecord) return false;
    }
    return false;
  }

  // An entity's place in its block record's list, or undefined for anything else (a block's BLOCK and ENDBLK entities
  // stand outside the list).
  private placeOf(object: CadObject): number | undefined {
    const block = object.owner;
    if (!(object instanceof Entity) || !(block instanceof BlockRecord)) return undefined;
    let places = this.places.get(block);
    if (places === undefined) {
      places = new Map();
      block.entities.forEach((entity, i) => places!.set(entity, i));
      this.places.set(block, places);
    }
    return places.get(object);
  }

  // The sorter an entity at its place holds: the first its block record's draw order has for it.
  private sorterOf(object: CadObject): [position: number, sortHandle: number] | undefined {
    return object instanceof Entity ? this.firsts.sorterOf(object, this.placeOf(object) !== undefined) : undefined;
  }

  // The positions of a draw order's sorters that travel: each the one its entity holds, its block record's own.
  private travelled(table: SortEntitiesTable): ReadonlySet<number> {
    let travelled = this.travelledBy.get(table);
    if (travelled === undefined) {
      const positions = new Set<number>();
      for (const position of this.firsts.of(table).values()) {
        const entity = table.sorters[position].entity;
        const block = entity.owner;
        if (block instanceof BlockRecord && drawOrderOf(block) === table && this.sorterOf(entity)?.[0] === position) positions.add(position);
      }
      this.travelledBy.set(table, (travelled = positions));
    }
    return travelled;
  }
}

class Decoding {
  // stubs: the handles in objects whose records haven't loaded, each held by a typed reference (D33).
  constructor(private readonly objects: Map<string, CadObject>, private readonly stubs: Set<string>) {}

  /** The stubs that something refers to other than as its reactor. */
  readonly needed = new Set<string>();
  private inReactors = false;

  decode(value: RecordValue): unknown {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => this.decode(item));
    // A reference first: one that can lead out of its cell names its target's class as "$t" too (D33).
    if ('$h' in value) {
      const key = value['$h'] as string;
      const type = value['$t'];
      let object = this.objects.get(key);
      if (object === undefined && typeof type === 'string') {
        // The target's cell hasn't loaded: a stub of its class stands in, and its record fills it.
        const stored = storedClassNamed(type);
        if (!stored.isObject) throw new Error(`A reference to ${key} names a ${stored.name}, which has no handle.`);
        object = stored.create() as CadObject;
        object.handle = parseInt(key, 16);
        this.objects.set(key, object);
        this.stubs.add(key);
      }
      if (object === undefined) throw new Error(`Record ${key} is referred to, but missing.`);
      if (!this.inReactors && this.stubs.has(key)) this.needed.add(key);
      return object;
    }
    if ('$t' in value) {
      // An object without a handle, or any other class instance.
      const stored = storedClassNamed(value['$t'] as string);
      const object = stored.create();
      this.fill(object, value as RecordObject, false);
      return object;
    }
    if ('$o' in value) {
      const members: Record<string, unknown> = {};
      for (const [member, item] of Object.entries(value['$o'] as Record<string, RecordValue>)) members[member] = this.decode(item);
      return members;
    }
    if ('$n' in value) return Number(value['$n']);
    if ('$i' in value) return BigInt(value['$i'] as string);
    if ('$b' in value) return fromBase64(value['$b'] as string);
    if ('$m' in value) return new Map((value['$m'] as RecordValue[][]).map(([key, item]) => [this.decode(key), this.decode(item)]));
    if ('$s' in value) return new Set((value['$s'] as RecordValue[]).map((item) => this.decode(item)));
    if ('$u' in value) return undefined;
    throw new Error(`A stored value has no tag: ${JSON.stringify(value).slice(0, 80)}.`);
  }

  fill(object: object, record: RecordObject, isRecord: boolean): void {
    const stored = storedClassOf(object);
    const members = object as Record<string, unknown>;
    for (const member of Object.keys(record)) {
      if (member === '$t' || (isRecord && (member === '$k' || member === '$d' || member === '$p'))) continue;
      if (!stored.members!.has(member) || (isRecord && member === 'handle')) {
        throw new Error(`A stored ${stored.name} has a member the library does not: ${member}. A migration is missing.`);
      }
      this.inReactors = isRecord && member === 'reactors';
      members[member] = this.decode(record[member]);
    }
    this.inReactors = false;
  }
}

// Two encoded values are the same JSON.
function same(a: RecordValue, b: RecordValue): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) if (!(key in b) || !same(a[key], b[key])) return false;
  return true;
}

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
