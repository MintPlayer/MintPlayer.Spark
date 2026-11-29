/** An entity id: 16 lowercase hex digits. The server splits a drawing into chunks by the leading digits (S3). */
export const ENTITY_ID = /^[a-f0-9]{16}$/;

/**
 * A new entity id from 64 random bits. Every leading digit is equally likely, so the server's chunks fill evenly;
 * S3 found that ids from a signed 63-bit source only ever start with 0-7 and use half the chunks.
 */
export function newEntityId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let id = '';
  for (const b of bytes) id += b.toString(16).padStart(2, '0');
  return id;
}
