import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { dictToNestedPo } from '@mintplayer/ng-spark/models';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { fillText } from '../fill-text';
import { DrawingUploadService } from '../import/drawing-upload.service';
import { rowTypeResolver } from '../pcb/pcb-component-rows';
import { addBody, projectKeyOf } from './project-page';

export interface NewProject {
  readonly name: string;
  /** How many boards its design has. */
  readonly boards: number;
  /** Whether it gets a drawing for the enclosure, which shows the boards. */
  readonly enclosure: boolean;
}

/**
 * A project with a PCB design in it, its boards, and a drawing for the enclosure (docs/mercator_multi_board_PRD.md D29). All of it or nothing: what was
 * made before a step failed is deleted again.
 */
@Injectable({ providedIn: 'root' })
export class NewProjectService {
  private readonly http = inject(HttpClient);
  private readonly spark = inject(SparkService);
  private readonly uploads = inject(DrawingUploadService);
  private readonly lang = inject(SparkLanguageService);

  /** Makes it, and answers the project's id. */
  async make({ name, boards, enclosure }: NewProject): Promise<string> {
    const undo: (() => Promise<unknown>)[] = [];
    try {
      const project = await this.makeProject(name);
      undo.unshift(project.remove);
      const design = await this.uploads.makeNewDesign(name, boards);
      undo.unshift(() => this.uploads.discard(design.key));
      const id = `drawings/${design.key}`;
      await firstValueFrom(this.http.post(`/api/mercator/projects/${encodeURIComponent(project.key)}/members`, addBody([{ type: 'drawing', id }])));
      // It goes into the project of its design.
      if (enclosure) await this.uploads.makeEnclosure(fillText(this.lang.t('app.enclosureName'), name), { id, boards: design.boards });
      return project.id;
    } catch (error) {
      for (const step of undo) await step().catch(() => undefined);
      throw error;
    }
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
