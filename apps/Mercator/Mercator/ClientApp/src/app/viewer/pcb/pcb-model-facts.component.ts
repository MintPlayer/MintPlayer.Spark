import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { PcbPartModel } from '../annotate/annotation.protocol';

/** The name of one of our models: a generic one in the user's language, a part's as it is. */
export function modelName(name: string, lang: Pick<SparkLanguageService, 't'>): string {
  // PINS_MODEL of the simulation's own project: a chip of which the user says what each pin does.
  if (name === 'pins') return lang.t('app.simModel_pins', name);
  if (!name.startsWith('generic ')) return name;
  const key = name.slice('generic '.length).replace(/[^A-Za-z0-9]+(.)?/g, (_, next: string | undefined) => next?.toUpperCase() ?? '');
  return lang.t(`app.simModel_${key}`, name);
}

/** What a part is in a simulation and where its numbers are from (docs/mercator_simulation_PRD.md D35), for Properties and the model's window. */
@Component({
  selector: 'app-pcb-model-facts',
  imports: [TranslateKeyPipe],
  template: `
    @let model = facts();
    <p class="line" data-pcb-model-name>{{ name() }}</p>
    <p class="line small" [attr.data-pcb-model-origin]="model.origin">
      {{ 'app.simOrigin_' + model.origin | t }}
      @if (model.link !== '') {
        <a [href]="model.link" target="_blank" rel="noopener noreferrer" data-pcb-model-datasheet>{{ 'app.simDatasheet' | t }} ({{ model.maker }})</a>
      }
    </p>
    @if (model.slow) {
      <p class="line small" data-pcb-model-slow>{{ 'app.simSlow' | t }}</p>
    }
    @if (model.needs !== '') {
      <p class="line small" data-pcb-model-needs>{{ 'app.simNeeds_' + model.needs | t }}</p>
    }
    @if (model.idle.length > 0) {
      <p class="line small" data-pcb-model-idle>{{ 'app.simIdle' | t }} {{ model.idle.join(', ') }}</p>
    }
  `,
  styles: `
    .line {
      margin: 0 0 0.25rem;
      overflow-wrap: anywhere;
    }

    .small {
      font-size: 0.875rem;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbModelFactsComponent {
  readonly facts = input.required<PcbPartModel>();
  private readonly lang = inject(SparkLanguageService);
  protected readonly name = computed(() => modelName(this.facts().name, this.lang) || this.lang.t(`app.simIs_${this.facts().origin}`));
}
