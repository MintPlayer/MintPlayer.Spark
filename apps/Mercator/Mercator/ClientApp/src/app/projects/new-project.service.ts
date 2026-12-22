import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { JobPoints } from '@mintplayer/mercator-formats';
import { dictToNestedPo } from '@mintplayer/ng-spark/models';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { CodeLibraryImportService } from '../codes/code-library-import.service';
import type { CodeLibrary } from '../codes/code-rows';
import { fillText } from '../fill-text';
import type { CloudFile, SeenCloud } from '../clouds/cloud.protocol';
import { PointCloudsService } from '../clouds/point-clouds.service';
import { DrawingUploadService } from '../import/drawing-upload.service';
import { rowTypeResolver } from '../pcb/pcb-component-rows';
import { addBody, projectKeyOf, type MemberType } from './project-page';

export interface NewProject {
  readonly name: string;
  /** How many boards its design has. */
  readonly boards: number;
  /** Whether it gets a drawing for the enclosure, which shows the boards. */
  readonly enclosure: boolean;
}

/** The cloud of a survey's scans (docs/mercator_field_scans_PRD.md D20): its name, the scans with their stations, and its drawing's system (D22). */
export interface SurveyCloud {
  readonly name: string;
  readonly scans: readonly CloudFile[];
  readonly crs: string;
  /** The job's source, which its drawing's points name (docs/mercator_field_notes_PRD.md D42): the drawing's corrections of it move the scans (D34). */
  readonly source: string;
}

export interface NewSurveyProject {
  readonly name: string;
  readonly survey: File;
  readonly codeFiles: readonly File[];
}

/** A project that was made of a survey: what the surveyor has to know of the drawing, a line each; empty when all is well. */
export interface SurveyProjectMade {
  readonly id: string;
  /** The project's key, for its members. */
  readonly key: string;
  readonly notes: readonly string[];
  /** What was read of the survey: a job's scans and stations too. */
  readonly survey: JobPoints | null;
  /** The survey's source, which its drawing's points name (D42); null for one read from a file without records. */
  readonly source: string | null;
  /** The drawing's key: the job's photographs are kept with it (field notes PRD D50). */
  readonly drawing: string | null;
}

/**
 * A project with something in it: a PCB design, its boards, and a drawing for the enclosure (docs/mercator_multi_board_PRD.md D29), or the drawing of a
 * survey (docs/mercator_field_data_PRD.md §5). All of it or nothing: what was made before a step failed is deleted again.
 */
@Injectable({ providedIn: 'root' })
export class NewProjectService {
  private readonly http = inject(HttpClient);
  private readonly spark = inject(SparkService);
  private readonly uploads = inject(DrawingUploadService);
  private readonly clouds = inject(PointCloudsService);
  private readonly codes = inject(CodeLibraryImportService);
  private readonly lang = inject(SparkLanguageService);

  /** Makes it, and answers the project's id. */
  async make({ name, boards, enclosure }: NewProject): Promise<string> {
    return this.allOrNothing(async (undo) => {
      const project = await this.makeProject(name);
      undo.unshift(project.remove);
      const design = await this.uploads.makeNewDesign(name, boards);
      undo.unshift(() => this.uploads.discard(design.key));
      const id = `drawings/${design.key}`;
      await this.addMembers(project.key, [{ type: 'drawing', id }]);
      // It goes into the project of its design.
      if (enclosure) await this.uploads.makeEnclosure(fillText(this.lang.t('app.enclosureName'), name), { id, boards: design.boards });
      return project.id;
    });
  }

  /**
   * A project of a survey: its drawing, with the lines of its codes, and the code library they were drawn with. A code file that was given is a library of
   * the user's from then on, also when the project failed: the next try finds it (field data PRD D3).
   */
  async makeOfSurvey({ name, survey, codeFiles }: NewSurveyProject): Promise<SurveyProjectMade> {
    const libraries: CodeLibrary[] = [];
    for (const file of codeFiles) libraries.push((await this.codes.import(file, {})).library);
    return this.allOrNothing(async (undo) => {
      // The drawing first: a survey that can't be read is the likeliest to fail, and leaves nothing behind.
      const { keys, notes, codes, survey: read, source } = await this.uploads.upload(survey, null, {
        signal: new AbortController().signal,
        progress: () => undefined,
        makeFolder: () => Promise.reject(new Error(this.lang.t('app.projectNewSurveyNone'))),
        libraries,
        withScans: true,
      });
      undo.unshift(() => Promise.all(keys.map((key) => this.uploads.discard(key))));
      const project = await this.makeProject(name);
      undo.unshift(project.remove);
      const members: { type: MemberType; id: string }[] = keys.map((key) => ({ type: 'drawing', id: `drawings/${key}` }));
      // The starters are everyone's: a project has none of them.
      if (codes && !codes.starter) members.push({ type: 'codeLibrary', id: codes.id });
      await this.addMembers(project.key, members);
      return { id: project.id, key: project.key, notes: notes ?? [], survey: read ?? null, source: source ?? null, drawing: keys[0] ?? null };
    });
  }

  /**
   * The cloud of a survey's scans, a member of its project (field scans PRD D20, D28), each scan placed by its station. Answers the files that were
   * refused, by name and why. Fails with the reason, and leaves the project as it is: the cloud can be made again from "Open a point cloud…".
   */
  async addSurveyCloud(project: string, { name, scans, crs, source }: SurveyCloud, progress: (part: number) => void): Promise<SeenCloud['refused']> {
    const files = this.clouds.files();
    try {
      const seen = await files.look(scans, source);
      if (seen.files.length === 0) throw new Error(this.lang.t('app.cloudNoFiles'));
      const { id } = await this.clouds.create(files, seen, { name, crs, unit: 1 }, progress);
      await this.addMembers(project, [{ type: 'pointCloud', id }]);
      return seen.refused;
    } finally {
      files.close();
    }
  }

  private async allOrNothing<T>(make: (undo: (() => Promise<unknown>)[]) => Promise<T>): Promise<T> {
    const undo: (() => Promise<unknown>)[] = [];
    try {
      return await make(undo);
    } catch (error) {
      for (const step of undo) await step().catch(() => undefined);
      throw error;
    }
  }

  private async addMembers(project: string, members: readonly { readonly type: MemberType; readonly id: string }[]): Promise<void> {
    await firstValueFrom(this.http.post(`/api/mercator/projects/${encodeURIComponent(project)}/members`, addBody(members)));
  }

  private async makeProject(name: string): Promise<{ id: string; key: string; remove: () => Promise<void> }> {
    const types = await this.spark.getEntityTypes();
    const type = types.find((one) => one.name === 'Project');
    if (type === undefined) throw new Error('The model has no Project.');
    const made = await this.spark.create(type.id, dictToNestedPo({ Name: name }, type, rowTypeResolver(type, types)));
    const key = projectKeyOf(made?.id ?? null);
    if (made === null || !made.id || key === null) throw new Error(this.lang.t('app.pcbNewCancelled'));
    const id = made.id;
    // Its members changed since: the version to delete is the one it has then.
    return { id, key, remove: async () => this.spark.delete(type.id, id, (await this.spark.get(type.id, id)).etag ?? '') };
  }
}
