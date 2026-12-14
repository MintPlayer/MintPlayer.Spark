/// <reference lib="webworker" />
import { NotificationType, readCadFile } from '@mintplayer/mercator-cad';
import { writeImport } from './import-store';
import { buildImportPayload } from './import-into';
import type { ImportIntoRequest, ImportIntoResponse } from './import-into.protocol';
import { importFormatOfHead } from './import.protocol';
import { newDrawingTemplate } from './new-drawing-template';

// Reads a DWG, DXF or Pythagoras drawing whole and leaves it as a payload for the viewer's worker to paste (styles PRD D45). The file is in
// memory here, as in the viewer's worker after the paste: this is the path S7 measured for files that fit. A file that does
// not fit is the streaming import's, which makes a drawing of its own (docs/mercator_styles_symbols_PRD.md S7).

const post = (message: ImportIntoResponse): void => postMessage(message);

addEventListener('message', async (event: MessageEvent<ImportIntoRequest>) => {
  const { file, options, id, pointLabels } = event.data;
  try {
    const started = performance.now();
    const bytes = new Uint8Array(await file.arrayBuffer());
    // A Pythagoras drawing is built into the new-drawing template, as an upload builds it (styles PRD D49).
    const pyt = importFormatOfHead(new TextDecoder('latin1').decode(bytes.subarray(0, 8))) === 'pyt';
    const read = readCadFile(bytes, pyt ? { template: await newDrawingTemplate(), labelLayers: pointLabels } : {});
    const { payload, notes } = buildImportPayload(read.document, options, id, file instanceof File ? file.name : '');
    const readMs = Math.round(performance.now() - started);
    if (payload.count > 0) await writeImport(payload);
    post({
      ok: true,
      id,
      count: payload.count,
      extents: payload.extents,
      notes,
      problems: read.notifications.filter((n) => n.type === NotificationType.Error).length,
      readMs,
    });
  } catch (error) {
    post({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
});
