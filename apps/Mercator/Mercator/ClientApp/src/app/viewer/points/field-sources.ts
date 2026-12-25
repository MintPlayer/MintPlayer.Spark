import { decodeText, detectEncoding, openJob, photographKey, readJobXmlField, type JobField } from '@mintplayer/mercator-formats';
import type { DrawingFilesService } from '../files/drawing-files.service';
import type { DrawingFileInfo } from '../files/file-types';
import { newestOfSource } from '../files/keep-job';

// The field data of a drawing's sources (docs/mercator_field_notes_PRD.md D44): read from the newest kept file of the source when it is
// first asked for, and kept while the drawing is open. Only whoever may edit the drawing can download its kept jobs (field scans D32): for
// anybody else a source has no field data.

/** A source's field data, the name of the file it was read from, and its photographs that the drawing keeps (D50), by `photographKey`. */
export interface SourceField {
  readonly name: string;
  readonly field: JobField;
  /** Each kept photograph's URL. */
  readonly photographs: ReadonlyMap<string, string>;
}

/** The field data of a kept file: a `.job`, or a JobXML (D53); null for another file, or one that can't be read. */
export function fieldOfFile(file: Pick<DrawingFileInfo, 'kind'>, bytes: Uint8Array): JobField | null {
  if (file.kind === 'jobxml') return readJobXmlField(decodeText(bytes, detectEncoding(bytes)));
  if (file.kind !== 'job') return null;
  const opened = openJob(bytes);
  return opened.job?.field() ?? null;
}

export class FieldSources {
  private readonly read = new Map<string, Promise<SourceField | null>>();
  private readonly files: DrawingFilesService;
  private readonly drawingKey: () => string;

  constructor(files: DrawingFilesService, drawingKey: () => string) {
    this.files = files;
    this.drawingKey = drawingKey;
  }

  /** The source's field data; null when the drawing keeps no readable file of it. A download that fails is tried again next time. */
  of(source: string): Promise<SourceField | null> {
    const key = this.drawingKey();
    const at = `${key} ${source}`;
    let reading = this.read.get(at);
    if (reading === undefined) {
      reading = this.load(key, source).catch(() => {
        this.read.delete(at);
        return null;
      });
      this.read.set(at, reading);
    }
    return reading;
  }

  /** A file of a source was kept: the newest may be another, so each source is read again when it is asked for. */
  forget(): void {
    this.read.clear();
  }

  private async load(key: string, source: string): Promise<SourceField | null> {
    const { files } = await this.files.list(key);
    const file = newestOfSource(files, source);
    if (file === null) return null;
    const bytes = new Uint8Array(await (await this.files.download(key, file.id)).arrayBuffer());
    const field = fieldOfFile(file, bytes);
    if (field === null) return null;
    const photographs = new Map(files.filter((one) => one.source === source && one.kind === 'image').map((one) => [photographKey(one.name), one.download]));
    return { name: file.name, field, photographs };
  }
}
