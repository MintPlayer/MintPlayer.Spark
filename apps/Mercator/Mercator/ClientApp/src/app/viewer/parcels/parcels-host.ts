import { computed, signal } from '@angular/core';
import { crsName, formatDrawingArea, formatDrawingLength, type LengthScale } from '@mintplayer/mercator-core';
import type { SelectedEntity } from '@mintplayer/mercator-snap';
import {
  areaReport,
  cadastralFile,
  cadastralMissing,
  letterName,
  reportHtml,
  reportText,
  ringMeasure,
  type AreaReportLabels,
  type CadastralCoordinateSystem,
  type CadastralField,
  type CadastralInput,
  type Report,
} from '@mintplayer/mercator-survey';
import type { ViewRequest, ViewResponse } from '../view.protocol';
import { loadParcelPreferences, saveParcelPreferences } from './parcel-preferences';
import type { ParcelCornerRead, ParcelsLeftOut } from './parcels.protocol';

// The page's side of the parcels form (docs/mercator_surveying_PRD.md D23, D24): the parcels the worker read, the names the user gives
// them, and the two files. Nothing leaves the browser: the files are made here and downloaded.

/** What the form needs of the viewer. */
export interface ParcelsPage {
  send(request: ViewRequest): void;
  scale(): LengthScale;
  /** The drawing's coordinate system, as its code ("EPSG:31370"); empty when it has none. */
  crs(): string;
  /** The user's language: the report's, and its HTML's `lang`. */
  language(): string;
  t(key: string): string;
  /** The drawing's name, which the files are named after. */
  drawingName(): string;
  /** Today, as `YYYY-MM-DD`: for the plan's date when the user asks for it. */
  today(): string;
}

/** One parcel in the form: its corners as the drawing has them (drawing units), the name the user gave, and its measure. */
export interface ParcelRow {
  readonly handle: string;
  readonly name: string;
  readonly corners: readonly ParcelCornerRead[];
  /** In drawing units squared, and in drawing units. */
  readonly area: number;
  readonly perimeter: number;
}

export const NOTHING_LEFT_OUT: ParcelsLeftOut = { open: 0, circles: 0, other: 0 };

/** The coordinate systems the decree names (F5), by the code the drawing keeps. */
const CADASTRAL_SYSTEMS: Readonly<Record<string, CadastralCoordinateSystem>> = { 'EPSG:31370': 'lambert72', 'EPSG:3812': 'lambert2008' };

export type ReportFormat = 'text' | 'html';

/** What is wrong with a field of the cadastral file's header or with a parcel, for the form to say at the field. */
export type FormProblem = 'missing' | 'system' | 'corners';

/** The words of the area report, by their translation keys (`app.parcelsReport<Key>`). */
const REPORT_LABELS: readonly (keyof AreaReportLabels)[] = ['title', 'parcels', 'corners', 'sides', 'corner', 'x', 'y', 'from', 'to', 'length', 'radius', 'arcLength', 'area', 'perimeter', 'total'];

const fileSafe = (text: string): string => text.replace(/\.(dwg|dxf)$/iu, '').replace(/[\\/:*?"<>|]/gu, '_').trim() || 'drawing';

export class ParcelsHost {
  readonly rows = signal<readonly ParcelRow[]>([]);
  readonly leftOut = signal<ParcelsLeftOut>(NOTHING_LEFT_OUT);
  readonly reading = signal(false);
  readonly failed = signal(false);

  // The cadastral file's header: the author and the number are remembered in this browser (and nowhere else).
  readonly author = signal('');
  readonly surveyorId = signal('');
  readonly planDate = signal('');
  readonly lotNumber = signal('');
  /** The user pressed "Save the coordinate file": what is missing is then named at its field. */
  readonly attempted = signal(false);

  private asked = 0;

  constructor(private readonly page: ParcelsPage) {
    const kept = loadParcelPreferences();
    this.author.set(kept.author);
    this.surveyorId.set(kept.surveyorId);
  }

  /** Reads the shapes that were chosen: the form shows the parcels when they come. */
  load(entities: readonly SelectedEntity[]): void {
    this.rows.set([]);
    this.leftOut.set(NOTHING_LEFT_OUT);
    this.attempted.set(false);
    this.failed.set(false);
    this.reading.set(true);
    this.page.send({ type: 'readParcels', seq: ++this.asked, entities: [...entities] });
  }

  receive(message: Extract<ViewResponse, { type: 'parcelsRead' }>): void {
    // An answer to an earlier question is of no use: the form was opened again.
    if (message.seq !== this.asked) return;
    this.reading.set(false);
    this.leftOut.set(message.leftOut);
    if (message.parcels === null) {
      this.failed.set(true);
      return;
    }
    this.rows.set(
      message.parcels.map((parcel, i) => {
        const { area, perimeter } = ringMeasure(parcel.corners);
        return { handle: parcel.handle, name: letterName(i).toUpperCase(), corners: parcel.corners, area, perimeter };
      }),
    );
  }

  rename(index: number, name: string): void {
    this.rows.update((rows) => rows.map((row, i) => (i === index ? { ...row, name } : row)));
  }

  readonly totalArea = computed(() => this.rows().reduce((sum, row) => sum + row.area, 0));

  /** The unit areas stand in, as written beside a heading: `m²`. */
  areaUnit(): string {
    return `${this.page.scale().unit}²`;
  }

  /** An area as the form shows it: two decimals, which is more than the plan prints. */
  area(value: number): string {
    return formatDrawingArea(value, this.page.scale(), { decimals: 2 });
  }

  length(value: number): string {
    return formatDrawingLength(value, this.page.scale());
  }

  /** The cadastral coordinate system the drawing is in, or none. */
  readonly system = computed<CadastralCoordinateSystem | undefined>(() => CADASTRAL_SYSTEMS[this.page.crs()]);

  /** The name of the drawing's coordinate system, as the readout has it; empty when the drawing has none. */
  systemName(): string {
    const code = this.page.crs();
    return code === '' ? '' : crsName(code);
  }

  /** The input the cadastral file is made from: the corners in metres, whatever the drawing's unit is (D24). */
  private cadastralInput(): CadastralInput {
    const metres = this.page.scale().metresPerDrawingUnit;
    return {
      author: this.author(),
      surveyorId: this.surveyorId(),
      planDate: this.planDate(),
      lotNumber: this.lotNumber(),
      coordinateSystem: this.system(),
      parcels: this.rows().map((row) => ({ name: row.name, corners: row.corners.map((c) => ({ name: c.name, x: c.x * metres, y: c.y * metres })) })),
    };
  }

  /** What stops the file, by field: the form names it where the user fills it in. Empty until the user has tried to save. */
  readonly problems = computed(() => {
    const fields = new Map<CadastralField, FormProblem>();
    const parcels = new Map<number, FormProblem>();
    if (!this.attempted()) return { fields, parcels };
    const rows = this.rows();
    for (const item of cadastralMissing(this.cadastralInput())) {
      if (item.field === 'coordinateSystem') fields.set('coordinateSystem', 'system');
      else if (item.field === 'parcelName' || item.field === 'corners') {
        // The name of the parcel is what names it, so a missing name is the first empty one.
        const at = item.field === 'corners' ? rows.findIndex((row) => row.name === item.parcel && row.corners.length < 3) : rows.findIndex((row) => row.name.trim() === '');
        if (at >= 0) parcels.set(at, item.field === 'corners' ? 'corners' : 'missing');
      } else fields.set(item.field, 'missing');
    }
    return { fields, parcels };
  });

  /**
   * The area report, in the user's language and units. Its areas are the form's, to the hundredth: a plan rounds them to the m², and
   * rounded parts don't add up to the rounded whole.
   */
  report(): Report {
    const scale = this.page.scale();
    const labels = Object.fromEntries(REPORT_LABELS.map((key) => [key, this.page.t(`app.parcelsReport${key.charAt(0).toUpperCase()}${key.slice(1)}`)])) as unknown as AreaReportLabels;
    const report = areaReport(
      this.rows().map((row) => ({ name: row.name, corners: row.corners })),
      labels,
      {
        coordinate: (value) => formatDrawingLength(value, scale),
        length: (value) => formatDrawingLength(value, scale),
        perimeter: (value) => formatDrawingLength(value, scale, { suffix: true }),
        area: (value) => formatDrawingArea(value, scale, { decimals: 2, suffix: true }),
      },
    );
    const system = this.systemName();
    return system === '' ? report : { ...report, facts: [[this.page.t('app.parcelsReportSystem'), system], ...report.facts] };
  }

  saveReport(format: ReportFormat): void {
    if (this.rows().length === 0) return;
    const report = this.report();
    const base = fileSafe(this.page.drawingName());
    if (format === 'html') download(reportHtml(report, this.page.language()), `${base}-parcels.html`, 'text/html');
    else download(reportText(report), `${base}-parcels.txt`, 'text/plain');
  }

  /**
   * The cadastral coordinate file (D24). With something missing nothing is made, and the form says what at its field; the author and the
   * number are then kept in this browser for the next plan.
   */
  saveCadastral(): boolean {
    this.attempted.set(true);
    if (this.rows().length === 0) return false;
    const result = cadastralFile(this.cadastralInput());
    if (!result.ok) return false;
    saveParcelPreferences({ author: this.author().trim(), surveyorId: this.surveyorId().trim() });
    download(result.text, `${fileSafe(this.page.drawingName())}-coordinates.txt`, 'text/plain');
    return true;
  }

  /** Today's date for the plan's date. */
  setToday(): void {
    this.planDate.set(this.page.today());
  }
}

/** Hands a text to the browser as a file to save. */
function download(text: string, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
