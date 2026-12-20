import { computed, inject, Injectable, signal } from '@angular/core';
import { readCellRecords } from '@mintplayer/mercator-render';
import type { RecordObject } from '@mintplayer/mercator-cad';
import type { SheetTemplate } from '@mintplayer/mercator-snap';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../../../fill-text';
import { DrawingUploadService } from '../../../import/drawing-upload.service';
import { xsrfToken } from '../../drawing-edit-session';
import { StyleLibraryService } from '../../styles/style-library.service';
import type { DrawingIndex } from '../../view.protocol';
import {
  deleteStoredTemplate,
  renameStoredTemplate,
  resolveTemplate,
  saveTemplate,
  TransportError,
  type DrawingTransport,
} from './template-store';
import type { TemplateListing } from './template-graft';

// The sheet templates of the user's style drawings (annotation PRD D24): the list for "New sheet from template", saving a sheet as one,
// renaming and deleting. What is read and written is in `template-store.ts`; this is the page's side of it: `fetch` for the calls, the
// style library for the list, the language for what it says.

const api = (path: string): string => `/api/mercator/${path}`;
const LAST_KEY = 'mercator.templateStyleDrawing';

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  const token = init.method === undefined || init.method === 'GET' ? null : xsrfToken();
  const response = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), ...(token === null ? {} : { 'X-XSRF-TOKEN': token }) } });
  if (response.ok) return response;
  const body = (await response.json().catch(() => null)) as { code?: string } | null;
  throw new TransportError(response.status, body?.code ?? null);
}

const json = (body: unknown): RequestInit => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** The server's calls over `fetch`. */
export const fetchTransport: DrawingTransport = {
  index: async (key) => (await (await call(api(`drawings/${encodeURIComponent(key)}`))).json()) as DrawingIndex,
  cell: async (key, index, cell): Promise<[string, RecordObject][]> =>
    readCellRecords(await (await call(api(`drawings/${encodeURIComponent(key)}/cells/${index.generation}/${encodeURIComponent(cell)}`), { headers: { Accept: 'application/gzip' } })).arrayBuffer()),
  takeLease: async (key, origin) => {
    const { held } = (await (await call(api(`drawings/${encodeURIComponent(key)}/lease`), { method: 'POST', ...json({ origin }) })).json()) as { held: string[] };
    if (held.length === 0) throw new TransportError(409, 'lease');
  },
  releaseLease: async (key, origin) => void (await call(api(`drawings/${encodeURIComponent(key)}/lease/release`), { method: 'POST', ...json({ origin }) })),
  patch: async (key, body) => (await (await call(api(`drawings/${encodeURIComponent(key)}/content`), { method: 'PATCH', ...json(body) })).json()) as { version: number },
  copyFile: async (to, from, fileId) => {
    const answer = (await (await call(api(`drawings/${encodeURIComponent(to)}/files/copy`), { method: 'POST', ...json({ fromDrawing: from, fileId }) })).json()) as { file: { id: string } };
    return answer.file.id;
  },
  starterSource: async () => new Uint8Array(await (await call(api('starter/source'))).arrayBuffer()),
};

/** What the page tells the user of a template that was saved, renamed or deleted, or could not be. */
export interface TemplateOutcome {
  readonly ok: boolean;
  readonly message: string;
}

@Injectable({ providedIn: 'root' })
export class SheetTemplateService {
  private readonly library = inject(StyleLibraryService);
  private readonly lang = inject(SparkLanguageService);
  private readonly uploads = inject(DrawingUploadService);
  private readonly transport: DrawingTransport = fetchTransport;
  /** This tab's name for the leases it takes. */
  private readonly origin = crypto.randomUUID();

  /** Every template of every style drawing the user may use: their own first, then the starter's. */
  readonly listings = computed<readonly TemplateListing[]>(() => this.library.drawings().flatMap((drawing) => drawing.templates));
  /** The user's own style drawings, where a template can be saved. */
  readonly targets = computed(() => this.library.drawings().filter((drawing) => !drawing.starter));
  /** The style drawing the last template went to. */
  readonly last = signal<string | null>(this.loadLast());
  readonly busy = signal(false);

  /** The library is read again when the form opens: a template saved in another tab shows up. */
  refresh(): Promise<void> {
    return this.library.refresh();
  }

  setLast(key: string): void {
    this.last.set(key);
    try {
      localStorage.setItem(LAST_KEY, key);
    } catch {
      // Without storage, the choice lasts for the session.
    }
  }

  /** The style drawings to choose from, the last one used first. */
  choices(): readonly { key: string; name: string }[] {
    const last = this.last();
    const own = this.targets().map((drawing) => ({ key: drawing.data.id, name: drawing.data.name }));
    return [...own.filter((drawing) => drawing.key === last), ...own.filter((drawing) => drawing.key !== last)];
  }

  /**
   * Saves a sheet as a template into the style drawing `target` (the first choice, when none is given), made when the user has none of
   * their own (D24). `from` is the drawing the sheet is in, whose logo is copied.
   */
  async save(template: SheetTemplate, from: string, target: string | null): Promise<TemplateOutcome> {
    return this.work(async () => {
      let key = target ?? this.choices()[0]?.key ?? null;
      let name = this.choices().find((choice) => choice.key === key)?.name ?? '';
      if (key === null) {
        const made = await this.uploads.makeStyleDrawing(this.lang.t('app.tplDrawingName'), [], {});
        key = made.key;
        name = made.name;
      }
      if (key === from) return { ok: false, message: this.lang.t('app.tplSameDrawing') };
      const saved = await saveTemplate(this.transport, key, from, template, this.origin);
      if ('refused' in saved) return { ok: false, message: this.refused(saved.refused, name) };
      this.setLast(key);
      await this.library.refresh();
      return { ok: true, message: fillText(this.lang.t('app.tplSaved'), saved.name, name) };
    });
  }

  /** A template made ready for a new sheet in the drawing `into`: its pictures are copied there. Null with the reason when it cannot. */
  async resolve(listing: TemplateListing, into: string): Promise<{ template: SheetTemplate } | { message: string }> {
    try {
      const template = await resolveTemplate(this.transport, listing, into, (key) => this.lang.t(key));
      return 'refused' in template ? { message: this.refused(template.refused, listing.drawingName) } : { template };
    } catch (error) {
      console.error('[mercator] a sheet template could not be read.', error);
      return { message: this.lang.t('app.tplFailed') };
    }
  }

  rename(listing: TemplateListing, to: string): Promise<TemplateOutcome> {
    return this.work(async () => {
      const changed = await renameStoredTemplate(this.transport, listing.drawingKey, listing.name, to, this.origin);
      if ('refused' in changed) return { ok: false, message: this.refused(changed.refused, listing.drawingName) };
      await this.library.refresh();
      return { ok: true, message: fillText(this.lang.t('app.tplRenamed'), to) };
    });
  }

  delete(listing: TemplateListing): Promise<TemplateOutcome> {
    return this.work(async () => {
      const changed = await deleteStoredTemplate(this.transport, listing.drawingKey, listing.name, this.origin);
      if ('refused' in changed) return { ok: false, message: this.refused(changed.refused, listing.drawingName) };
      await this.library.refresh();
      return { ok: true, message: fillText(this.lang.t('app.tplDeleted'), listing.name) };
    });
  }

  private async work(run: () => Promise<TemplateOutcome>): Promise<TemplateOutcome> {
    this.busy.set(true);
    try {
      return await run();
    } catch (error) {
      console.error('[mercator] a sheet template could not be saved.', error);
      const quota = error instanceof TransportError && error.code !== null && error.code.startsWith('quota');
      return { ok: false, message: this.lang.t(quota ? 'app.tplQuota' : 'app.tplFailed') };
    } finally {
      this.busy.set(false);
    }
  }

  /** What a refusal says: another tab edits the drawing, it changed meanwhile, or the sheet's own reason (a taken name). */
  private refused(reason: string, drawing: string): string {
    if (reason === 'open') return fillText(this.lang.t('app.tplOpen'), drawing);
    if (reason === 'changed') return fillText(this.lang.t('app.tplChanged'), drawing);
    if (reason === 'taken' || reason === 'name' || reason === 'empty') return this.lang.t('app.tplNameTaken');
    return this.lang.t('app.tplFailed');
  }

  private loadLast(): string | null {
    try {
      return localStorage.getItem(LAST_KEY);
    } catch {
      return null;
    }
  }
}
