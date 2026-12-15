/** A PDF file cannot be used as an underlay. `reason` says which way it failed. (Kept apart from underlay.ts, which loads @cantoo/pdf-lib.) */
export class PdfImportError extends Error {
  public constructor(
    message: string,
    public readonly reason: 'damaged' | 'password' | 'page' | 'unsupported',
  ) {
    super(message);
    this.name = 'PdfImportError';
  }
}
