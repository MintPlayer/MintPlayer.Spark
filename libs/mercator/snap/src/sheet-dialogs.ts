import type { Vec2 } from '@mintplayer/mercator-core';
import type { AttributeSpec } from './attributes';
import type { TitleBlockField } from './title-block';
import type { PageSetup, PaperSpec } from './sheet-plans';
import type { SheetTemplate, TemplateText, TemplateTick } from './sheet-template';
import type { TextStyleInfo, TextStyleOp, TextStyleSpec } from './text-styles';
import type { ImageFileAnswer, PdfFileAnswer } from './sheet-ops';

// The forms the page shows for the Stage 4 commands (annotation PRD D9, D10, D11, D17, D24, D26): for each dialog, what the command gives it
// (`...Data`, the `data` of `io.dialog`) and what it answers (`...Answer`). The dialog's name is the key of `SHEET_DIALOGS`, which is also its
// prompt. The page builds each form from these; a number with a unit says it in its name (`Mm`, `Metres`), and the labels are the page's own
// (translated), never in the data.

/** The A sizes the paper form offers, portrait, in mm (D10). */
export type SheetPaperSizes = Readonly<Record<string, PaperSpec>>;

// ---- Blocks and text styles (round 1) ----

export interface AttributeDefinitionData {
  /** The definition being made (its tag, prompt, default, flags, style and height), or the handle of the one being changed. */
  readonly spec?: AttributeSpec;
  readonly handle?: string;
  readonly styles: readonly TextStyleInfo[];
  /** The block being edited, when the editor of a block is open. */
  readonly owner: string | null;
}
export type AttributeDefinitionAnswer = AttributeSpec;

export interface AttributeValuesData {
  /** The handle of the insert whose values are asked. */
  readonly handle: string;
}
/** Tag to value. */
export type AttributeValuesAnswer = Readonly<Record<string, string>>;

export interface AttributeTableData {
  /** The block whose attribute definitions are listed. */
  readonly block: string;
}
export type AttributeTableAnswer = null;

export interface TitleBlockTextsData {
  /** The sheet's entities, from which the page lists the texts with `titleBlockCandidates`. */
  readonly entities: readonly { readonly handle: string }[];
}
export interface TitleBlockTextsAnswer {
  readonly name: string;
  readonly fields: readonly TitleBlockField[];
}

export interface TextStylesData {
  readonly styles: readonly TextStyleInfo[];
  readonly current: string | null;
  /** The values a new style starts with. */
  readonly template: TextStyleSpec;
}
export type TextStylesAnswer = readonly TextStyleOp[];

// ---- Sheets (round 2) ----

export interface SheetNewData {
  readonly sizes: SheetPaperSizes;
  /** What the form starts with. */
  readonly template: PageSetup;
}
export interface SheetNewAnswer {
  readonly name: string;
  readonly setup: PageSetup;
}

export interface SheetFromTemplateData {
  /** The scales of the list; a typed one is allowed too. */
  readonly scales: readonly number[];
  /** The page adds the templates of the library and of the drawing. */
}
export interface SheetFromTemplateAnswer {
  readonly template: SheetTemplate;
  readonly name: string;
  /** The n of 1:n, or null to keep each view's own scale. */
  readonly scale: number | null;
}

export type SheetRenameData = null;
export interface SheetRenameAnswer {
  readonly name: string;
  readonly to: string;
}

export type SheetCopyData = null;
export interface SheetCopyAnswer {
  readonly name: string;
  readonly to: string;
}

export type SheetMoveData = null;
export interface SheetMoveAnswer {
  readonly name: string;
  /** The place among the sheets, counted from 0. */
  readonly index: number;
}

export type SheetDeleteData = null;
export interface SheetDeleteAnswer {
  readonly name: string;
}

export interface SheetSetupData {
  readonly sizes: SheetPaperSizes;
}
export interface SheetSetupAnswer {
  readonly name: string;
  readonly changes: Partial<PageSetup>;
}

export interface SheetSaveTemplateData {
  /** The sheet's texts and attribute values, from `sheetTemplateTexts`: the user ticks those that differ per plan. */
  readonly texts: readonly TemplateText[];
}
export interface SheetSaveTemplateAnswer {
  /** The sheet that is kept. */
  readonly name: string;
  /** The name of the template. */
  readonly templateName: string;
  /** The lines ticked, each with the name it gets; they are emptied in the template. */
  readonly ticked: readonly TemplateTick[];
}

export interface ViewModelBoxData {
  readonly kind: string;
}
export type ViewModelBoxAnswer = { readonly min: Vec2; readonly max: Vec2 } | { readonly center: Vec2; readonly height: number };

// ---- Images and PDF underlays (round 2) ----

export interface ImageFileData {
  /** The kinds of file the picker accepts, as their extensions. */
  readonly kinds?: readonly string[];
  /** The handle of the image whose file is replaced. */
  readonly replacing?: string;
}

/** One point of a fit by points: how far the fit leaves it from where it was picked, along x and y and in all (drawing units). */
export interface ImageResidual {
  readonly name: string;
  readonly dx: number;
  readonly dy: number;
  readonly length: number;
}

export interface ImageResidualsData {
  /** The fit's residual of each point. */
  readonly residuals: readonly ImageResidual[];
  /** The unit weight's standard deviation; null for two points, which fit exactly. */
  readonly sigma0: number | null;
  readonly suggestion: string | null;
}
/** `accept` takes the fit; anything else drops it. */
export type ImageResidualsAnswer = string;

export type ImageManagerData = null;
export interface ImageManagerAnswer {
  /** The image whose file is replaced, or null when the form only looked. */
  readonly replace: { readonly name: string } | null;
}

export interface PdfFileData {
  readonly replacing?: string;
}

/** The PDF layers form: which underlays, by handle; the page knows the layers of their PDF. It answers the names that are off. */
export interface PdfLayersFormData {
  readonly handles: readonly string[];
}

/** Every dialog by its name: its data and its answer. */
export interface SheetDialogs {
  readonly attributeDefinition: { data: AttributeDefinitionData; answer: AttributeDefinitionAnswer };
  readonly attributeValues: { data: AttributeValuesData; answer: AttributeValuesAnswer };
  readonly attributeTable: { data: AttributeTableData; answer: AttributeTableAnswer };
  readonly titleBlockTexts: { data: TitleBlockTextsData; answer: TitleBlockTextsAnswer };
  readonly textStyles: { data: TextStylesData; answer: TextStylesAnswer };
  readonly sheetNew: { data: SheetNewData; answer: SheetNewAnswer };
  readonly sheetFromTemplate: { data: SheetFromTemplateData; answer: SheetFromTemplateAnswer };
  readonly sheetRename: { data: SheetRenameData; answer: SheetRenameAnswer };
  readonly sheetCopy: { data: SheetCopyData; answer: SheetCopyAnswer };
  readonly sheetMove: { data: SheetMoveData; answer: SheetMoveAnswer };
  readonly sheetDelete: { data: SheetDeleteData; answer: SheetDeleteAnswer };
  readonly sheetSetup: { data: SheetSetupData; answer: SheetSetupAnswer };
  readonly sheetSaveTemplate: { data: SheetSaveTemplateData; answer: SheetSaveTemplateAnswer };
  readonly viewModelBox: { data: ViewModelBoxData; answer: ViewModelBoxAnswer };
  readonly imageFile: { data: ImageFileData; answer: ImageFileAnswer };
  readonly imageResiduals: { data: ImageResidualsData; answer: ImageResidualsAnswer };
  readonly imageManager: { data: ImageManagerData; answer: ImageManagerAnswer };
  readonly pdfFile: { data: PdfFileData; answer: PdfFileAnswer };
  readonly pdfLayers: { data: PdfLayersFormData; answer: readonly string[] };
}

/** The names of the dialogs. */
export type SheetDialogName = keyof SheetDialogs;
