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
import { CadObject } from './generated/cadobject';
import { CadDocument } from './generated/document';

/** The records' schema; see the migrations below. */
export const recordSchema = 1;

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
const migrations: ((records: CadRecords) => void)[] = [];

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
  const head = context.encode(document) as RecordObject;
  function* records(): Generator<[string, RecordObject]> {
    // The queue grows while it is walked: an object's members reach further objects.
    for (let i = 0; i < context.queue.length; i++) {
      const object = context.queue[i];
      yield [handleKey(object.handle), context.encodeObject(object, true)];
    }
  }
  return { schema: recordSchema, document: head, records: records() };
}

/** The document the records hold. Records of an older schema are upgraded first, in place. */
export function fromRecords(records: CadRecords): CadDocument {
  if (records.schema > recordSchema) {
    throw new Error(`The records are of schema ${records.schema}, newer than this library's ${recordSchema}.`);
  }
  for (let schema = records.schema; schema < recordSchema; schema++) {
    migrations[schema - 1](records);
    records.schema = schema + 1;
  }
  const objects = new Map<string, CadObject>();
  for (const [key, record] of records.records) {
    const stored = storedClassNamed(record.$t);
    if (!stored.isObject) throw new Error(`Record ${key} is a ${stored.name}, which has no handle.`);
    const object = stored.create() as CadObject;
    object.handle = parseInt(key, 16);
    objects.set(key, object);
  }
  const decoding = new Decoding(objects);
  for (const [key, record] of records.records) {
    decoding.fill(objects.get(key)!, record, true);
  }
  const document = decoding.decode(records.document);
  if (!(document instanceof CadDocument)) throw new Error('The records\' head is not a document.');
  return document;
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

class Encoding {
  readonly queue: CadObject[] = [];
  private readonly objects = new Map<string, CadObject>();
  private readonly open = new Set<object>();
  private readonly embedded = new Set<CadObject>();

  // collect: an object with a handle becomes a record, and one without is stored in place. Defaults are encoded without
  // it: their objects are new ones, with handle 0, which no document holds, and each stands as {"$h": "0"}. A stored
  // object never equals that, so it is never left out for one.
  constructor(private readonly collect: boolean, private readonly shapes?: RecordShapes) {}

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
    const members = value as Record<string, unknown>;
    for (const member of Object.keys(value)) {
      if (isRecord && member === 'handle') continue;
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
      const known = this.objects.get(key);
      if (known === undefined) {
        this.objects.set(key, object);
        this.queue.push(object);
      } else if (known !== object) {
        throw new Error(`A ${storedClassOf(known).name} and a ${storedClassOf(object).name} both have handle ${key}.`);
      }
    }
    return { $h: key };
  }
}

class Decoding {
  constructor(private readonly objects: Map<string, CadObject>) {}

  decode(value: RecordValue): unknown {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => this.decode(item));
    if ('$t' in value) {
      // An object without a handle, or any other class instance.
      const stored = storedClassNamed(value.$t as string);
      const object = stored.create();
      this.fill(object, value as RecordObject, false);
      return object;
    }
    if ('$h' in value) {
      const object = this.objects.get(value.$h as string);
      if (object === undefined) throw new Error(`Record ${value.$h} is referred to, but missing.`);
      return object;
    }
    if ('$o' in value) {
      const members: Record<string, unknown> = {};
      for (const [member, item] of Object.entries(value.$o as Record<string, RecordValue>)) members[member] = this.decode(item);
      return members;
    }
    if ('$n' in value) return Number(value.$n);
    if ('$i' in value) return BigInt(value.$i as string);
    if ('$b' in value) return fromBase64(value.$b as string);
    if ('$m' in value) return new Map((value.$m as RecordValue[][]).map(([key, item]) => [this.decode(key), this.decode(item)]));
    if ('$s' in value) return new Set((value.$s as RecordValue[]).map((item) => this.decode(item)));
    if ('$u' in value) return undefined;
    throw new Error(`A stored value has no tag: ${JSON.stringify(value).slice(0, 80)}.`);
  }

  fill(object: object, record: RecordObject, isRecord: boolean): void {
    const stored = storedClassOf(object);
    const members = object as Record<string, unknown>;
    for (const member of Object.keys(record)) {
      if (member === '$t') continue;
      if (!stored.members!.has(member) || (isRecord && member === 'handle')) {
        throw new Error(`A stored ${stored.name} has a member the library does not: ${member}. A migration is missing.`);
      }
      members[member] = this.decode(record[member]);
    }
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
