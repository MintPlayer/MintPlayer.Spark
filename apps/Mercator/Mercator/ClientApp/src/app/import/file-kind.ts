// What kind of file was given, by its content first (docs/mercator_survey_upload_PRD.md D3): a name can be wrong, or have no extension.
// Apart from everything else, because My drawings needs it before any of the readers is loaded.

/** The bytes a file is told by. */
export const HEAD_BYTES = 4096;

/** Whether the first bytes, as Latin-1, are those of a DWG, a Pythagoras drawing or a DXF: binary, or text that can start with comments. */
export const isDrawingContent = (head: string): boolean => /^AC\d{4}|^SFS_ADW|^AutoCAD Binary DXF|^(?:\u00ef\u00bb\u00bf)?(?:\s*999\r?\n[^\n]*\n)*\s*0\s*\r?\n\s*SECTION\b/u.test(head);

/** Whether a file is a drawing (DWG, DXF or Pythagoras) by its first bytes or by its name; another may hold points. */
export const isDrawingFile = (name: string, head: string): boolean => /\.(?:dwg|dxf|pyt)$/iu.test(name) || isDrawingContent(head);

/** The first bytes of a file. */
export const headOf = async (file: Blob): Promise<Uint8Array> => new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());

/** Bytes as the text a file is told by. */
export const latin1 = (bytes: Uint8Array): string => new TextDecoder('latin1').decode(bytes);
