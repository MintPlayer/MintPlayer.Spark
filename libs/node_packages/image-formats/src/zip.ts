import { zipSync } from 'fflate';

export interface ZipFile {
  /** The path inside the zip, `/` separated. */
  name: string;
  data: Uint8Array;
}

/**
 * Several files as one zip, deflated. PNG, GIF and WebP gain little from it, but ICO and BMP entries and SVG do.
 * Two files with one name would make the later one unreachable in most unzippers, so that is refused.
 */
export function zipFiles(files: readonly ZipFile[]): Uint8Array {
  const names = new Set<string>();
  const entries: Record<string, Uint8Array> = {};
  for (const file of files) {
    if (names.has(file.name)) throw new Error(`The zip would hold "${file.name}" twice.`);
    names.add(file.name);
    entries[file.name] = file.data;
  }
  return zipSync(entries, { level: 6 });
}
