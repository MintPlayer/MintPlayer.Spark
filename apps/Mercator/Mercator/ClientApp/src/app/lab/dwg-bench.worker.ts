/// <reference lib="webworker" />
import { NotificationType, readDwg } from '@mintplayer/mercator-cad';
import type { DwgBenchRequest, DwgBenchResponse } from './dwg-bench.protocol';

// Spike S13 (docs/mercator_PRD.md §5): our TypeScript DWG reader in a Web Worker, off the main thread as the import
// will run.
addEventListener('message', ({ data }: MessageEvent<DwgBenchRequest>) => {
  try {
    const bytes = new Uint8Array(data.bytes);
    const readMs: number[] = [];
    let response: DwgBenchResponse | undefined;
    for (let run = 0; run < Math.max(1, data.runs); run++) {
      const started = performance.now();
      const { document, notifications } = readDwg(bytes);
      readMs.push(Math.round(performance.now() - started));
      let entities = 0;
      for (const record of document.blockRecords.entries()) entities += record.entities.length;
      const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      // Measured while the document is still held.
      response = {
        ok: true,
        readMs,
        entities,
        blockRecords: document.blockRecords.entries().length,
        layers: document.layers.entries().length,
        errors: notifications.filter((n) => n.type === NotificationType.Error).length,
        notifications: notifications.length,
        usedHeapBytes: memory?.usedJSHeapSize ?? null,
      };
    }
    postMessage(response);
  } catch (error) {
    postMessage({ ok: false, error: error instanceof Error ? `${error.message}\n${error.stack}` : String(error) } satisfies DwgBenchResponse);
  }
});
