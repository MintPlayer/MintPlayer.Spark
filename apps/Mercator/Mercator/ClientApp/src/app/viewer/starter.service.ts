import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { describeRefusal } from '../import/refusal';
import { firstValueFrom } from 'rxjs';
import { DrawingImportService } from '../import/drawing-import.service';

/**
 * The starter style drawing (docs/mercator_styles_symbols_PRD.md D17, D46, S10). The server holds its DXF source, not
 * records, so the browser converts it: to show it read-only (a kept import in OPFS that the worker serves), and into a
 * user's own drawing when they copy it.
 */
@Injectable({ providedIn: 'root' })
export class StarterService {
  private readonly http = inject(HttpClient);
  private readonly imports = inject(DrawingImportService);
  private readonly lang = inject(SparkLanguageService);

  /** The starter's DXF, with the version the server names it by. */
  private async source(): Promise<{ blob: Blob; version: string }> {
    const response = await fetch('/api/mercator/starter/source');
    if (!response.ok) throw new Error(`The starter answered ${response.status}.`);
    const version = (response.headers.get('ETag') ?? '').replace(/^W\//, '').replace(/"/g, '');
    return { blob: await response.blob(), version: version || 'unversioned' };
  }

  /**
   * The OPFS directory that holds the starter converted, made once per source version and kept: `starter-<version>`
   * (the import sweep only removes `import-` directories). Two tabs converting at once wait on one lock.
   */
  async prepareLocal(): Promise<string> {
    const { blob, version } = await this.source();
    const directory = `starter-${version.replace(/[^A-Za-z0-9_-]/g, '')}`;
    return await navigator.locks.request(`mercator-starter:${directory}`, async () => {
      const root = await navigator.storage.getDirectory();
      try {
        await (await root.getDirectoryHandle(directory)).getFileHandle('manifest.json');
        return directory;
      } catch {
        // Not converted yet, or a conversion that stopped halfway: start again.
        await root.removeEntry(directory, { recursive: true }).catch(() => undefined);
      }
      // An older version's directory is of no use any more.
      const entries = (root as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
      const old: string[] = [];
      for await (const [name, handle] of entries) if (handle.kind === 'directory' && name.startsWith('starter-') && name !== directory) old.push(name);
      for (const name of old) await root.removeEntry(name, { recursive: true }).catch(() => undefined);
      await this.imports.stream(blob, directory, true);
      return directory;
    });
  }

  /**
   * "Copy to my style drawings" (D46): the server makes the user's own empty style drawing, and the browser imports the
   * source into it, as New imports the template. A failed import deletes the drawing again. Answers the new drawing's key.
   */
  async copyToMine(): Promise<string> {
    let created: { key: string; version: number };
    try {
      created = await firstValueFrom(this.http.post<{ key: string; version: number }>('/api/mercator/starter/copy', {}));
    } catch (error) {
      // The quotas say why by a code and their numbers (D29, D19).
      throw new Error(describeRefusal(error, (key, fallback) => this.lang.t(key, fallback)));
    }
    try {
      await this.imports.import(created.key, created.version, (await this.source()).blob);
      return created.key;
    } catch (error) {
      await firstValueFrom(this.http.delete(`/api/mercator/drawings/${encodeURIComponent(created.key)}`)).catch(() => undefined);
      throw error;
    }
  }
}
