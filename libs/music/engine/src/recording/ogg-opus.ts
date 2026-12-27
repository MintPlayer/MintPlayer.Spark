// Opus packets of the browser's AudioEncoder in an Ogg file (RFC 3533, RFC 7845). The start and end are trimmed by the numbers in it, so that a decoder
// gives back exactly the frames that went in.

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let r = n << 24;
  for (let i = 0; i < 8; i++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
  return r >>> 0;
});

function page(packets: readonly Uint8Array[], granule: number, sequence: number, flags: number): Uint8Array {
  const lacing: number[] = [];
  for (const p of packets) {
    for (let left = p.length; ; left -= 255) {
      lacing.push(Math.min(255, left));
      if (left < 255) break;
    }
  }
  const size = packets.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(27 + lacing.length + size);
  const view = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53, 0, flags]);
  view.setBigUint64(6, BigInt(granule), true);
  view.setUint32(14, 0x4d42, true);
  view.setUint32(18, sequence, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const p of packets) {
    out.set(p, at);
    at += p.length;
  }
  let crc = 0;
  for (const b of out) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ b) & 0xff]) >>> 0;
  view.setUint32(22, crc, true);
  return out;
}

export interface OpusPacket {
  readonly data: Uint8Array;
  /** In frames of 48 kHz. */
  readonly frames: number;
}

export function oggOpus(head: Uint8Array, packets: readonly OpusPacket[], frames: number): Blob {
  const preSkip = head[10] | (head[11] << 8);
  const vendor = new TextEncoder().encode('mintbeats');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(new TextEncoder().encode('OpusTags'));
  tags[8] = vendor.length;
  tags.set(vendor, 12);

  const pages = [page([head], 0, 0, 2), page([tags], 0, 1, 0)];
  // Without the packets that hold only the silence after the sound: a last page of nothing else would end before the page that goes before it, which no
  // Ogg file may do.
  let needed = 0;
  for (let total = 0; needed < packets.length && total < preSkip + frames; needed++) total += packets[needed].frames;
  let granule = 0;
  // A page has at most 255 lacing values, and a packet of 20 ms at 128 kbit/s takes two of them.
  for (let i = 0; i < needed; i += 40) {
    const group = packets.slice(i, Math.min(i + 40, needed));
    granule += group.reduce((sum, p) => sum + p.frames, 0);
    const last = i + 40 >= needed;
    pages.push(page(group.map((p) => p.data), last ? Math.min(granule, preSkip + frames) : granule, pages.length, last ? 4 : 0));
  }
  return new Blob(pages as BlobPart[], { type: 'audio/ogg; codecs=opus' });
}
