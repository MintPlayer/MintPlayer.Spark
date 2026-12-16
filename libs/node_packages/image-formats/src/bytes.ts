/** Joins byte arrays into one. */
export function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** The four ASCII bytes of a chunk or form id. */
export function fourcc(text: string): Uint8Array {
  return new Uint8Array([...text].map(c => c.charCodeAt(0)));
}

export function readFourcc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

export function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** A RIFF chunk: id, little-endian size, data, and a pad byte when the size is odd (the size itself excludes the pad). */
export function riffChunk(id: string, data: Uint8Array): Uint8Array {
  const pad = data.length & 1;
  const out = new Uint8Array(8 + data.length + pad);
  out.set(fourcc(id), 0);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

/** A RIFF `LIST` chunk of one list type. */
export function riffList(type: string, chunks: Uint8Array[]): Uint8Array {
  return riffChunk('LIST', concat([fourcc(type), ...chunks]));
}

/** A whole RIFF file of one form type (`ACON`, `WEBP`). */
export function riffFile(form: string, chunks: Uint8Array[]): Uint8Array {
  const body = concat([fourcc(form), ...chunks]);
  const out = new Uint8Array(8 + body.length);
  out.set(fourcc('RIFF'), 0);
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}

export interface RiffChunk {
  id: string;
  /** The chunk's data, without header or pad byte. */
  data: Uint8Array;
}

/** The chunks one level down in a run of RIFF data (a form's body after its type, or a LIST's after its type). */
export function readRiffChunks(bytes: Uint8Array, start: number, end = bytes.length): RiffChunk[] {
  const view = viewOf(bytes);
  const chunks: RiffChunk[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    const size = view.getUint32(offset + 4, true);
    chunks.push({ id: readFourcc(bytes, offset), data: bytes.subarray(offset + 8, offset + 8 + size) });
    offset += 8 + size + (size & 1);
  }
  return chunks;
}

/** A frame's delay: one number for every frame, or one per frame. */
export function delayOf(delays: number | readonly number[], index: number): number {
  return typeof delays === 'number' ? delays : delays[Math.min(index, delays.length - 1)];
}
