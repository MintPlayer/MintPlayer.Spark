// What a file, or the note that a program writes beside it, says about the coordinate system of a cloud (docs/mercator_point_clouds_PRD.md D9).

/** What the text of a projected coordinate system (WKT, both versions) says that tells one from another. */
export interface WktFacts {
  readonly epsg: number | null;
  /** The easting and the northing that the middle of the projection has, in the system's unit. */
  readonly falseOrigin: readonly [number, number] | null;
  /** How many metres its unit is. */
  readonly unit: number | null;
}

/** The projected system in the text, up to the bracket that closes it. A height system, or the degrees under it, say other things by the same words. */
function projectedIn(wkt: string): string | null {
  const from = wkt.search(/PROJ(?:CS|CRS|ECTEDCRS)\s*\[/iu);
  if (from === -1) return null;
  let [depth, quoted] = [0, false];
  for (let at = from; at < wkt.length; at++) {
    const character = wkt[at];
    if (character === '"') quoted = !quoted;
    else if (!quoted && character === '[') depth++;
    else if (!quoted && character === ']' && --depth === 0) return wkt.slice(from, at + 1);
  }
  return wkt.slice(from);
}

export function readWkt(wkt: string): WktFacts {
  const text = projectedIn(wkt);
  if (text === null) return { epsg: null, falseOrigin: null, unit: null };
  const value = (names: string): number | null => {
    const found = new RegExp(`PARAMETER\\s*\\[\\s*"(?:${names})"\\s*,\\s*([-+\\d.eE]+)`, 'iu').exec(text);
    return found === null ? null : Number(found[1]);
  };
  const [east, north] = [value('false[ _]easting|easting at false origin'), value('false[ _]northing|northing at false origin')];
  // The system's own code and unit stand last: those of the degrees and of each parameter come before them.
  const code = /(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]\s*\]\s*$/iu.exec(text);
  const units = [...text.matchAll(/(?<![A-Z])(?:LENGTH)?UNIT\s*\[\s*"([^"]*)"\s*,\s*([-+\d.eE]+)/giu)].filter(([, name]) => !/degree|grad|gon|rad/iu.test(name));
  const unit = units.length === 0 ? null : Number(units[units.length - 1][2]);
  return {
    epsg: code === null ? null : Number(code[1]),
    falseOrigin: east === null || north === null ? null : [east, north],
    unit: unit !== null && unit > 0 ? unit : null,
  };
}

/** What Trimble Business Center writes beside a cloud that it exports. */
export interface CloudNote {
  /** How many metres the unit of the export is. */
  readonly unit: number | null;
  /** Null when the job had no system but a scale. */
  readonly wkt: string | null;
}

/** A note has the whole name of its cloud, and an ending of its own. */
export const isCloudNote = (name: string): boolean => /\.(?:las|laz|e57|pts|xyz|asc)\.txt$/iu.test(name);

/** Its words are in the language of the program, so the unit is known by its own name. */
export function readCloudNote(text: string): CloudNote {
  const lines = text.split(/\r?\n/u);
  const wkt = lines.map((line) => /^\s*WKT\s*:\s*(.+)$/iu.exec(line)?.[1].trim()).find((found) => found !== undefined) ?? null;
  const first = /:\s*(.+)$/u.exec(lines[0] ?? '')?.[1].trim().toLowerCase() ?? '';
  return { unit: unitNamed(first), wkt };
}

const US_FOOT = 1200 / 3937;

function unitNamed(name: string): number | null {
  if (/milli/u.test(name)) return 0.001;
  if (/centi/u.test(name)) return 0.01;
  if (/^m(?:$|et|èt)/u.test(name)) return 1;
  if (/foot|feet|voet|pied|fuß/u.test(name)) return /survey|\bus\b|u\.s\.|amerika|américain/u.test(name) ? US_FOOT : 0.3048;
  return null;
}
