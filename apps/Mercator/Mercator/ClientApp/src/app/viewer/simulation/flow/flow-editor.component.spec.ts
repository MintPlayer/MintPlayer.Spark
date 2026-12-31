import { NO_ERRORS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BsFlowchartComponent, BsFlowchartPaletteComponent } from '@mintplayer/ng-bootstrap/flowchart';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it } from 'vitest';
import { NO_SETTINGS, type FlowChart } from './flow-chart';
import { FlowEditorComponent } from './flow-editor.component';

/** The form and the list of faults; the drawing itself is the library's, and is left out. */
describe('FlowEditorComponent', () => {
  const chart: FlowChart = {
    blocks: [
      { id: 'start', kind: 'start', ...NO_SETTINGS, x: 0, y: 0 },
      { id: 'b1', kind: 'wait', ...NO_SETTINGS, x: 0, y: 100 },
    ],
    arrows: [{ from: 'start', exit: 'out', to: 'b1' }],
  };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { t: (key: string) => key } }] });
    TestBed.overrideComponent(FlowEditorComponent, {
      remove: { imports: [BsFlowchartComponent, BsFlowchartPaletteComponent, SparkIconComponent] },
      add: { schemas: [NO_ERRORS_SCHEMA] },
    });
  });

  const create = async (locked = false) => {
    const fixture = TestBed.createComponent(FlowEditorComponent);
    fixture.componentRef.setInput('chart', chart);
    fixture.componentRef.setInput('locked', locked);
    const changes: FlowChart[] = [];
    fixture.componentInstance.changed.subscribe((next) => changes.push(next));
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const one = <T extends HTMLElement>(selector: string) => element.querySelector<T>(selector);
    return { fixture, one, changes };
  };

  it('selects the block of a fault, and gives the chart after a setting', async () => {
    const { fixture, one, changes } = await create();
    one<HTMLButtonElement>('[data-flow-fault="BadDuration"] button')!.click();
    await fixture.whenStable();
    const duration = one<HTMLInputElement>('[data-flow-field="duration"]')!;
    duration.value = '2 s';
    duration.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    expect(changes.at(-1)?.blocks[1].duration).toBe('2 s');
    expect(changes.at(-1)?.arrows).toEqual(chart.arrows);
    expect(one('[data-flow-no-faults]')).not.toBeNull();
  });

  it('offers nothing to change while locked', async () => {
    const { one } = await create(true);
    expect(one('[data-flow-palette]')).toBeNull();
    expect(one('[data-flow-delete]')).toBeNull();
  });
});
