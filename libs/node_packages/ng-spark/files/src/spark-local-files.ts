import type { FileUpload } from '@mintplayer/ng-bootstrap/file-upload';

/**
 * A file that a form holds in the browser (`spark-local-files`): nothing sends it anywhere. `path` is its place below
 * what was dropped or chosen, `/` between the folders and the top folder first (`project/a Files/scan.rwcx`); a file
 * given on its own has its name.
 */
export interface SparkLocalFile {
  readonly file: File;
  readonly path: string;
}

/** The `rendererOptions` of `spark-local-files`. */
export interface SparkLocalFilesOptions {
  /** Takes folders too: a second button, and a dropped folder with everything below it. */
  readonly folders?: boolean;
  /** The file input's `accept`. A chosen folder ignores it, as every browser does. */
  readonly accept?: string;
  /**
   * The extensions, without their dot, of the files in a folder that get a row. The others are in the value all the
   * same, and counted below the rows. A file given on its own always gets a row. Without it, every file gets one.
   */
  readonly listed?: readonly string[];
}

const extensionOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
};

/** Which files get a row, by `listed`; null when all of them do. */
export function listedBy(listed: readonly string[] | undefined): ((upload: FileUpload) => boolean) | null {
  if (!listed || listed.length === 0) return null;
  const extensions = new Set(listed.map(extension => extension.replace(/^\./, '').toLowerCase()));
  return ({ path }) => !path.includes('/') || extensions.has(extensionOf(path));
}

/** The files of a value as the form holds it: a list of `SparkLocalFile`. Anything else holds none. */
export function localFilesOf(value: unknown): SparkLocalFile[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is SparkLocalFile => !!item && typeof item === 'object' && item.file instanceof Blob && typeof item.path === 'string');
}

/** The rows of `<bs-file-upload>` for the files. Nothing is sent, so each is done. */
export const uploadsOf = (files: readonly SparkLocalFile[]): FileUpload[] =>
  files.map(({ file, path }, index) => ({ file, path, progress: file.size, index }));

/** What the form is given: the files, or null when there are none, so that a required attribute is empty. */
export const localValueOf = (uploads: readonly FileUpload[]): SparkLocalFile[] | null =>
  uploads.length === 0 ? null : uploads.map(({ file, path }) => ({ file, path }));

/** The same files at the same paths, in the same order. */
export function sameLocalFiles(a: unknown, b: unknown): boolean {
  const [x, y] = [localFilesOf(a), localFilesOf(b)];
  return x.length === y.length && x.every((one, i) => one.file === y[i].file && one.path === y[i].path);
}
