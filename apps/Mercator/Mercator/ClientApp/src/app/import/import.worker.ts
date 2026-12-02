/// <reference lib="webworker" />
import { NotificationType, countEntities, gzipText, importLines, readCadFile } from '@mintplayer/mercator-cad';
import type { ImportRequest, ImportResponse } from './import.protocol';

// The import, off the main thread (D9, D13, D32): the file to a CadDocument, to records, to one gzip'd body. The records
// are encoded as the gzip stream pulls them, so they are never all held at once; the page sends the body.
const heap = (): number | null =>
  (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;

addEventListener('message', async ({ data }: MessageEvent<ImportRequest>) => {
  try {
    let started = performance.now();
    const { format, document, notifications } = readCadFile(new Uint8Array(data.bytes));
    const readMs = Math.round(performance.now() - started);
    const heapAfterReadBytes = heap();

    started = performance.now();
    let recordCount = -1;
    const lines = importLines(document, data.version);
    const counted = (function* () {
      for (const line of lines) {
        recordCount++;
        yield line;
      }
    })();
    const body = await new Response(gzipText(counted)).blob();
    const encodeMs = Math.round(performance.now() - started);

    postMessage({
      ok: true,
      format,
      body,
      bodyBytes: body.size,
      entityCount: countEntities(document),
      recordCount,
      errors: notifications.filter((n) => n.type === NotificationType.Error).length,
      notifications: notifications.length,
      readMs,
      encodeMs,
      heapAfterReadBytes,
      heapAfterBodyBytes: heap(),
    } satisfies ImportResponse);
  } catch (error) {
    postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) } satisfies ImportResponse);
  }
});
