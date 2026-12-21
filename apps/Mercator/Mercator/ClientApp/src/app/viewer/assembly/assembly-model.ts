import { signal } from '@angular/core';
import type { CadRecords } from '@mintplayer/mercator-cad';
import type { Model3D } from '@mintplayer/mercator-view3d';
import type { Board3DFacts, PcbModelFile } from '../annotate/annotation.protocol';
import type { NewsSource } from '../drawing-news';
import type { DrawingFilesService } from '../files/drawing-files.service';
import { FollowedDrawings } from '../links/followed-drawings';
import { ModelCache } from '../pcb/board3d-models';
import { recordsOfDrawing } from '../../import/drawing-records';
import { AssemblyClient } from './assembly-client';
import type { Assembly, AssemblyAsk } from './assembly.protocol';

// What a window shows in 3D, kept up to date (docs/mercator_multi_board_PRD.md §8.4): it reads the drawings that belong to it, follows their saves, and
// has the worker put them together again after each. The drawing that is open in the editor comes from the editor, with what isn't saved yet.

/** One of the user's drawings, as it is named. */
export interface NamedDrawing {
  readonly key: string;
  readonly id: string;
  readonly name: string;
}

/** The drawing that is open in this tab. `edits` moves with each of its changes. */
export interface OpenDrawing {
  readonly key: string;
  readonly edits: number;
  read(): Promise<CadRecords>;
}

export interface AssemblyWish extends Pick<AssemblyAsk, 'others' | 'implementations' | 'lit' | 'checks'> {
  readonly enclosures: readonly NamedDrawing[];
  readonly designs: readonly NamedDrawing[];
  readonly open: OpenDrawing | null;
}

export interface AssemblyReader {
  readonly live: NewsSource;
  /** A drawing as it is stored now. */
  recordsOf(key: string): Promise<{ readonly records: CadRecords; readonly version: string }>;
  /** A part's or a case's 3D file. */
  download(drawing: string, file: string): Promise<Blob>;
}

/** What a window needs of the drawing's viewer to show the open drawing with what isn't saved. */
export interface AssemblySource {
  readonly live: NewsSource;
  drawingKey(): string;
  wholeDrawing(): Promise<CadRecords>;
}

export const readerOf = (live: NewsSource, files: DrawingFilesService): AssemblyReader => ({ live, recordsOf: (key) => recordsOfDrawing(key), download: (drawing, file) => files.download(drawing, file) });

export class AssemblyModel {
  /** Undefined until the first time. */
  readonly assembly = signal<Assembly | undefined>(undefined);
  /** What went wrong the last time; null when nothing did, and empty when the worker's file could not be loaded: a browser says no more of that. */
  readonly failed = signal<string | null>(null);
  readonly busy = signal(false);
  /** The parts' files that were read so far: each time there are more, what is shown is made again. */
  readonly modelsRead = signal(0);

  private readonly client: AssemblyClient;
  private readonly models: ModelCache;
  private readonly followed: FollowedDrawings;
  /** The stored drawings as they were read last; one that was saved since is not in it. */
  private readonly stored = new Map<string, string>();
  private wish: AssemblyWish | null = null;
  private running: Promise<void> = Promise.resolve();
  /** The parts' files that are being read. */
  private reading: Promise<void> = Promise.resolve();
  private asked = 0;
  private stopped = false;

  constructor(
    private readonly reader: AssemblyReader,
    client = new AssemblyClient(),
  ) {
    this.client = client;
    this.models = new ModelCache((drawing, file) => reader.download(drawing, file));
    this.followed = new FollowedDrawings(reader.live, (key) => {
      this.stored.delete(key);
      void this.again();
    });
  }

  /** What is to be shown. The same question again reads only what has changed. */
  show(wish: AssemblyWish): Promise<void> {
    this.wish = wish;
    this.followed.follow(new Set([...wish.enclosures, ...wish.designs].map(({ key }) => key).filter((key) => key !== wish.open?.key)));
    return this.again();
  }

  /** Resolves once what was asked for last is there, with its parts' files; rejects when it couldn't be put together. */
  async whole(): Promise<void> {
    for (let seen: Promise<void> | null = null; seen !== this.running; ) {
      seen = this.running;
      await seen;
    }
    const failed = this.failed();
    if (failed !== null) throw new Error(failed || 'The program that puts the boards together could not be loaded.');
    await this.reading;
  }

  lookOf(look: string): Board3DFacts | undefined {
    return this.client.lookOf(look);
  }

  modelsOf(facts: Board3DFacts): ReadonlyMap<string, Model3D> {
    return this.models.ready(facts.models);
  }

  /** The parts whose file couldn't be read: they show their box. */
  missing(): string[] {
    const failed = (this.assembly()?.units ?? [])
      .flatMap(({ boards }) => boards)
      .flatMap(({ look }) => {
        const facts = this.client.lookOf(look);
        const keys = new Set(facts === undefined ? [] : this.models.failed(facts.models));
        return (facts?.board?.items ?? []).flatMap((item) => (item.kind === 'model' && keys.has(item.key) ? [item.designator] : []));
      });
    return [...new Set(failed)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  }

  stop(): void {
    this.stopped = true;
    this.followed.stop();
    this.client.stop();
  }

  /** One after the other: what changed while the drawings were read is read by the next one. */
  private again(): Promise<void> {
    const turn = ++this.asked;
    this.running = this.running.then(async () => {
      if (turn !== this.asked || this.stopped || this.wish === null) return;
      this.busy.set(true);
      try {
        await this.work(this.wish);
        this.failed.set(null);
      } catch (error) {
        if (!this.stopped) this.failed.set(error instanceof Error ? error.message : String(error));
      }
      if (turn === this.asked) this.busy.set(false);
    });
    return this.running;
  }

  private async work(wish: AssemblyWish): Promise<void> {
    const { enclosures, designs, open, others, implementations, lit, checks } = wish;
    for (const { key, id, name } of [...designs, ...enclosures]) {
      if (key === open?.key) {
        const version = `open-${open.edits}`;
        if (!this.client.has(key, version)) this.client.give({ key, id, name, version, records: await open.read() });
        continue;
      }
      const known = this.stored.get(key);
      if (known !== undefined && this.client.has(key, known)) continue;
      const { records, version } = await this.reader.recordsOf(key);
      this.stored.set(key, version);
      this.client.give({ key, id, name, version, records });
    }
    const ask = { enclosures: enclosures.map(({ key }) => key), designs: designs.map(({ key }) => key), others, implementations, lit, ...(checks === undefined ? {} : { checks }) };
    let assembly = await this.client.ask(ask);
    if (assembly === null || this.stopped) return;
    this.assembly.set(assembly);

    // A bought case is read here, by the page, and then put round its boards (D47).
    const wanted = assembly.units.flatMap(({ enclosure }) => (enclosure?.model?.state === 'wanted' ? [enclosure.model.file] : []));
    if (wanted.length > 0) {
      const files = wanted.map((file): PcbModelFile => ({ key: `${file.drawing}/${file.file}`, drawing: file.drawing, file: file.file, format: file.format }));
      await this.models.read(files);
      const ready = this.models.ready(files);
      for (const { key } of files) this.client.giveModel(key, ready.get(key) ?? null);
      assembly = await this.client.ask(ask);
      if (assembly === null || this.stopped) return;
      this.assembly.set(assembly);
    }

    const files = assembly.units.flatMap(({ boards }) => boards.flatMap(({ look }) => this.client.lookOf(look)?.models ?? []));
    if (this.models.settled(files)) return;
    // The boards show their parts as boxes meanwhile.
    this.reading = this.models.read(files).then(() => {
      if (!this.stopped) this.modelsRead.update((times) => times + 1);
    });
  }
}
