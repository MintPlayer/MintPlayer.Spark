import { inject, Injectable } from '@angular/core';
import type { ImportedConversion } from '@mintplayer/mercator-pcb';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../fill-text';
import { DrawingUploadService } from '../import/drawing-upload.service';

/** A design made by an import: its drawing, its name, and what the import left out, one line each. */
export interface DesignImported {
  readonly key: string;
  readonly name: string;
  readonly skipped: readonly string[];
}

/** The file's name without its extension: the design's name. */
const stem = (name: string): string => name.replace(/\.[^.]+$/, '');

/**
 * "Import a design…" (docs/mercator_pcb_PRD.md §5.11 I6): the picked files read by the Polyglot readers into an `ImportedDesign`, built
 * into a design drawing (`importedDesignToDrawing`), and stored as a new design (D5: an imported design is a new design). EAGLE keeps a
 * schematic and its board consistent by name, so either one alone or both; EasyEDA Standard's JSON says what it holds itself (I4), and a
 * project file holding both counts as either. One format per import: EAGLE's files when there are any, else EasyEDA's.
 */
@Injectable({ providedIn: 'root' })
export class PcbDesignImportService {
  private readonly uploads = inject(DrawingUploadService);
  private readonly lang = inject(SparkLanguageService);

  async importDesign(files: readonly File[]): Promise<DesignImported> {
    const pcb = await import('@mintplayer/mercator-pcb');
    const skipped: string[] = [];
    const eagle = { schematic: null as File | null, board: null as File | null };
    const easyeda = { schematic: null as { file: File; text: string } | null, board: null as { file: File; text: string } | null };
    const notRead = (file: File, key = 'app.pcbDesignImportNotRead'): void => void skipped.push(fillText(this.lang.t(key), file.name));
    for (const file of files) {
      const name = file.name.toLowerCase();
      if (name.endsWith('.sch') && eagle.schematic === null) eagle.schematic = file;
      else if (name.endsWith('.brd') && eagle.board === null) eagle.board = file;
      else if (name.endsWith('.epro')) notRead(file, 'app.pcbDesignImportEpro');
      else if (name.endsWith('.json')) {
        const text = await file.text();
        const kind = pcb.easyedaKind(text);
        if (kind === 'schematic' && easyeda.schematic === null) easyeda.schematic = { file, text };
        else if (kind === 'board' && easyeda.board === null) easyeda.board = { file, text };
        else if (kind === 'symbol' || kind === 'footprint') notRead(file, 'app.pcbDesignImportPart');
        else notRead(file);
      } else notRead(file);
    }
    if (eagle.schematic !== null || eagle.board !== null) {
      for (const left of [easyeda.schematic, easyeda.board]) if (left !== null) notRead(left.file);
      const first = (eagle.board ?? eagle.schematic)!;
      const name = stem(first.name);
      const [schematic, board] = await Promise.all([eagle.schematic?.text() ?? '', eagle.board?.text() ?? '']);
      return this.store(name, pcb.readEagleDesign(schematic, board, name), skipped);
    }
    const first = easyeda.board ?? easyeda.schematic;
    if (first === null) throw new Error(fillText(this.lang.t('app.pcbDesignImportNone'), files.map((file) => file.name).join(', ')));
    const name = stem(first.file.name);
    return this.store(name, pcb.readEasyedaDesign(easyeda.schematic?.text ?? '', easyeda.board?.text ?? '', name), skipped);
  }

  /** Stores a conversion as a new design; a conversion that failed is refused with its reason, and nothing is made. */
  private async store(name: string, conversion: ImportedConversion, skipped: readonly string[]): Promise<DesignImported> {
    if (conversion.error !== '') throw new Error(conversion.error);
    const pcb = await import('@mintplayer/mercator-pcb');
    const made = await this.uploads.makePcbDesign(name, (template) => pcb.importedDesignToDrawing(template, conversion.design));
    return {
      key: made.key,
      name: made.name,
      skipped: [...skipped, ...conversion.skipped.map((skip) => (skip.name === '' ? skip.reason : `${skip.name}: ${skip.reason}`))],
    };
  }
}
