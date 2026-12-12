import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { SPARK_ATTRIBUTE_RENDERER_SETS, SPARK_ATTRIBUTE_RENDERERS, provideAttributeRenderers, sparkCoreRenderers } from './spark-attribute-renderer-registry';

@Component({ selector: 'spec-swatch', template: '' })
class SwatchComponent {}

@Component({ selector: 'spec-reader', template: '' })
class ReaderComponent {
  readonly renderers = inject(SPARK_ATTRIBUTE_RENDERERS);
}

@Component({
  selector: 'spec-scoped',
  imports: [ReaderComponent],
  providers: [provideAttributeRenderers([{ name: 'swatch', editComponent: SwatchComponent }, { name: 'app-wide', editComponent: SwatchComponent }])],
  template: '<spec-reader />',
})
class ScopedComponent {}

const appWide = { name: 'app-wide', detailComponent: ReaderComponent };

describe('provideAttributeRenderers (#753)', () => {
  function renderersSeenInside(): { inside: string[]; outside: string[]; appWideInside: unknown } {
    TestBed.configureTestingModule({ providers: [{ provide: SPARK_ATTRIBUTE_RENDERER_SETS, useValue: [appWide], multi: true }] });
    const fixture = TestBed.createComponent(ScopedComponent);
    fixture.detectChanges();
    const reader = fixture.debugElement.children[0].componentInstance as ReaderComponent;
    return {
      inside: reader.renderers.map(r => r.name),
      outside: TestBed.inject(SPARK_ATTRIBUTE_RENDERERS).map(r => r.name),
      appWideInside: reader.renderers.find(r => r.name === 'app-wide'),
    };
  }

  it('adds a component\'s renderers for what it renders, ahead of the app\'s and the core ones', () => {
    const { inside, outside } = renderersSeenInside();

    expect(inside).toEqual(['swatch', 'app-wide', 'app-wide', ...sparkCoreRenderers.map(r => r.name)]);
    expect(outside).toEqual(['app-wide', ...sparkCoreRenderers.map(r => r.name)]);
  });

  it('lets the component\'s renderer win over the app\'s of the same name, as lookups take the first', () => {
    const { appWideInside } = renderersSeenInside();

    expect((appWideInside as any).editComponent).toBe(SwatchComponent);
  });
});
