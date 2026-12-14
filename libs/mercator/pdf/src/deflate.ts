// Compression for PDF's FlateDecode, which is zlib's format: that is what the browser's `CompressionStream('deflate')` writes.
// Node 18+ has it too; an environment without it injects its own (`PdfWriterOptions.deflate`, `.inflate`).

/** One compression run: feed it bytes, then ask for the result. */
export interface DeflateStream {
  /** Queues bytes. The returned promise ends when they were taken up; the caller needn't await it for every call. */
  write(data: Uint8Array): Promise<void> | void;
  /** Ends the stream and returns the compressed bytes (zlib format). */
  finish(): Promise<Uint8Array[]>;
}

/** Makes a fresh compression run. */
export type DeflateFactory = () => DeflateStream;

/** Inflates a whole zlib stream (only the PNG reader needs it). */
export type InflateFunction = (data: Uint8Array) => Promise<Uint8Array>;

/** The default: the platform's `CompressionStream`. */
export const defaultDeflate: DeflateFactory = () => {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('PDF: this environment has no CompressionStream; pass `deflate` in the writer options');
  }
  const stream = new CompressionStream('deflate');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  const pump = (async (): Promise<void> => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        return;
      }
      chunks.push(value);
    }
  })();
  // A failure shows when finish() is awaited; without this the runtime would also report it as unhandled.
  pump.catch(() => undefined);
  return {
    write: (data: Uint8Array): Promise<void> => {
      const written = writer.write(data as Uint8Array<ArrayBuffer>);
      written.catch(() => undefined);
      return written;
    },
    finish: async (): Promise<Uint8Array[]> => {
      await writer.close();
      await pump;
      return chunks;
    },
  };
};

/** The default: the platform's `DecompressionStream`. */
export const defaultInflate: InflateFunction = async (data: Uint8Array): Promise<Uint8Array> => {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('PDF: this environment has no DecompressionStream; pass `inflate` in the writer options');
  }
  const stream = new DecompressionStream('deflate');
  const writer = stream.writable.getWriter();
  writer.write(data as Uint8Array<ArrayBuffer>).catch(() => undefined);
  writer.close().catch(() => undefined);
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
};

/** Concatenates pieces. */
export function concat(parts: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) {
    length += part.length;
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Compresses a whole buffer. */
export async function deflateAll(factory: DeflateFactory, data: Uint8Array): Promise<Uint8Array> {
  const run = factory();
  await run.write(data);
  return concat(await run.finish());
}
