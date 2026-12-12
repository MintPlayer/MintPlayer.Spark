import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { describe, expect, it, vi } from 'vitest';

import { SparkPoFormComponent } from './spark-po-form.component';
import { SparkService, SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SPARK_ATTRIBUTE_RENDERERS } from '@mintplayer/ng-spark/renderers';
import { EntityAttributeDefinition, EntityType, LookupReference, PersistentObject, ShowedOn } from '@mintplayer/ng-spark/models';

// What #753 added to spark-po-form for an object that lives in the browser (docs/spark_client_objects_PRD.md G2, G4,
// G5, G6): the refresh handler, the committed output, read-only fields shown, the compact layout, the bulk-edit display
// and options an action supplies.

function attr(partial: Partial<EntityAttributeDefinition>): EntityAttributeDefinition {
  return {
    id: partial.name || 'a',
    name: 'a',
    dataType: 'string',
    isRequired: false,
    isReadOnly: false,
    order: 1,
    showedOn: ShowedOn.PersistentObject,
    rules: [],
    ...partial,
  } as EntityAttributeDefinition;
}

const shapeType: EntityType = {
  id: 't-shape',
  name: 'Shape',
  clrType: null,
  attributes: [
    attr({ id: 'a-mode', name: 'Mode', order: 1, lookupReferenceType: 'Mode', triggersRefresh: 'ValueChanged', group: 'g-general' }),
    attr({ id: 'a-name', name: 'Name', order: 2, isRequired: true, group: 'g-general' }),
    attr({ id: 'a-area', name: 'Area', order: 3, dataType: 'decimal', isReadOnly: true, group: 'g-geometry' }),
    attr({ id: 'a-layer', name: 'Layer', order: 4, dataType: 'Reference', referenceType: 'Layer', query: 'Layers', group: 'g-general' }),
  ],
  tabs: [],
  groups: [
    { id: 'g-general', name: 'General', order: 1, label: { en: 'General' } },
    { id: 'g-geometry', name: 'Geometry', order: 2, label: { en: 'Geometry' } },
  ],
} as any;

const modeLookup: LookupReference = {
  name: 'Mode',
  isTransient: true,
  displayType: 0,
  values: [
    { key: 'A', values: { en: 'A' } as any, isActive: true },
    { key: 'B', values: { en: 'B' } as any, isActive: true },
  ],
} as any;

function answer(overrides: Record<string, Partial<any>> = {}): PersistentObject {
  return {
    id: 'selection',
    name: 'Shape',
    objectTypeId: 't-shape',
    attributes: shapeType.attributes.map(a => ({
      id: a.id,
      name: a.name,
      dataType: a.dataType,
      isRequired: a.isRequired,
      showedOn: a.showedOn,
      isReadOnly: a.isReadOnly,
      order: a.order,
      rules: [],
      value: null,
      ...(overrides[a.name] ?? {}),
    })),
  } as any;
}

function createComponent() {
  const service: any = {
    executeQueryByName: vi.fn().mockResolvedValue({ items: [], totalRecords: 0 }),
    getEntityTypes: vi.fn().mockResolvedValue([shapeType]),
    getPermissions: vi.fn().mockResolvedValue({ canQuery: true, canRead: true, canCreate: true, canEdit: true, canDelete: true }),
    getLookupReference: vi.fn().mockResolvedValue(modeLookup),
    refresh: vi.fn().mockResolvedValue(answer()),
  };

  TestBed.configureTestingModule({
    providers: [
      provideNoopAnimations(),
      { provide: SparkService, useValue: service },
      { provide: SparkLanguageService, useValue: { t: (k: string) => k } },
      { provide: SPARK_ATTRIBUTE_RENDERERS, useValue: [] },
    ],
  });

  const fixture = TestBed.createComponent(SparkPoFormComponent);
  return { fixture, component: fixture.componentInstance, service };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) await new Promise<void>(r => setTimeout(r, 0));
}

async function mount(fixture: any, inputs: Record<string, unknown> = {}, formData: Record<string, any> = {}) {
  fixture.componentRef.setInput('entityType', shapeType);
  fixture.componentRef.setInput('formData', formData);
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
  await flush();
  fixture.detectChanges();
}

const row = (fixture: any, name: string): HTMLElement | null => fixture.nativeElement.querySelector(`[data-spark-attribute="${name}"]`);

describe('spark-po-form — objects that live in the browser (#753)', () => {
  describe('the refresh handler (G2)', () => {
    it('answers a trigger instead of the server, and its answer reshapes the form', async () => {
      const { fixture, component, service } = createComponent();
      const handler = vi.fn().mockResolvedValue(answer({ Name: { isRequired: false, value: 'from the handler' } }));
      await mount(fixture, { refreshHandler: handler });

      component.formData.set({ ...component.formData(), Mode: 'B' });
      // A discrete editor's ValueChanged trigger refreshes at once.
      component.onFieldChange(shapeType.attributes[0]);
      await flush();

      expect(handler).toHaveBeenCalledTimes(1);
      const [object, triggeredBy] = handler.mock.calls[0];
      expect(triggeredBy).toBe('Mode');
      expect(object.attributes.find((a: any) => a.name === 'Mode').value).toBe('B');
      expect(service.refresh).not.toHaveBeenCalled();
      expect(component.formData()['Name']).toBe('from the handler');
      expect(component.editableAttributes().find(a => a.name === 'Name')!.isRequired).toBe(false);
    });

    it('lets a form without an objectTypeId refresh at all', async () => {
      const { fixture, component } = createComponent();
      await mount(fixture);
      const canRefresh = () => (component as any).canRefresh(shapeType.attributes[0]) as boolean;
      expect(canRefresh()).toBe(false);

      fixture.componentRef.setInput('refreshHandler', vi.fn().mockResolvedValue(answer()));
      expect(canRefresh()).toBe(true);
    });
  });

  describe('committed (D12)', () => {
    it('is emitted when a free-text field is committed by its change event or by Enter, not per keystroke', async () => {
      const { fixture } = createComponent();
      const committed: string[] = [];
      fixture.componentInstance.committed.subscribe((name: string) => committed.push(name));
      await mount(fixture);

      const input = row(fixture, 'Name')!.querySelector('input') as HTMLInputElement;
      input.value = 'Wall';
      input.dispatchEvent(new Event('input'));
      expect(committed).toEqual([]);

      input.dispatchEvent(new Event('change'));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

      expect(committed).toEqual(['Name', 'Name']);
    });

    it('is not emitted by an Enter that only closes an input method\'s composition', async () => {
      const { fixture } = createComponent();
      const committed: string[] = [];
      fixture.componentInstance.committed.subscribe((name: string) => committed.push(name));
      await mount(fixture);

      const input = row(fixture, 'Name')!.querySelector('input') as HTMLInputElement;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));

      expect(committed).toEqual([]);
    });
  });

  describe('showReadOnly (G4)', () => {
    it('leaves a read-only field out by default, and with it shows the field disabled', async () => {
      const hidden = createComponent();
      await mount(hidden.fixture);
      expect(hidden.component.editableAttributes().map(a => a.name)).not.toContain('Area');
      TestBed.resetTestingModule();

      const { fixture, component } = createComponent();
      await mount(fixture, { showReadOnly: true });

      expect(component.editableAttributes().map(a => a.name)).toContain('Area');
      const fieldset = row(fixture, 'Area')!.querySelector('fieldset') as HTMLFieldSetElement;
      expect(fieldset.disabled).toBe(true);
    });

    it('never fails a read-only field\'s rules: the user cannot change it', async () => {
      const { fixture, component } = createComponent();
      await mount(fixture, { showReadOnly: true, refreshOverlay: { Area: { isRequired: true, isReadOnly: true } } });

      expect(component.clientRuleFailures().map(f => f.attributeName)).not.toContain('Area');
    });
  });

  describe('the compact layout (G6)', () => {
    it('draws a single tab without a tab strip, and each group as a headed section', async () => {
      const { fixture } = createComponent();
      await mount(fixture, { layout: 'compact', showReadOnly: true });

      const element = fixture.nativeElement as HTMLElement;
      expect(element.querySelector('bs-tab-control')).toBeNull();
      expect(element.querySelector('bs-card')).toBeNull();
      const sections = [...element.querySelectorAll('section[data-spark-group]')].map(s => s.getAttribute('data-spark-group'));
      expect(sections).toEqual(['General', 'Geometry']);
      expect(element.querySelector('section[data-spark-group="Geometry"] .spark-compact-section-heading')!.textContent).toContain('Geometry');
    });

    it('keeps the cards by default', async () => {
      const { fixture } = createComponent();
      await mount(fixture);

      expect((fixture.nativeElement as HTMLElement).querySelector('bs-card')).not.toBeNull();
    });
  });

  describe('bulk edit (D15)', () => {
    it('shows a differing field as "Varies", without its required star, and never fails it while empty', async () => {
      const { fixture, component } = createComponent();
      await mount(fixture, { refreshOverlay: { Name: { isRequired: true, differsInBulkEditMode: true } } }, { Name: null });

      const field = row(fixture, 'Name')!;
      expect(field.classList).toContain('spark-attribute-varies');
      expect((field.querySelector('input') as HTMLInputElement).placeholder).toBe('common.varies');
      expect(field.querySelector('.text-danger')).toBeNull();
      expect(component.clientRuleFailures().map(f => f.attributeName)).not.toContain('Name');
    });

    it('still checks a differing field once the user gives it a value', async () => {
      const { fixture, component } = createComponent();
      await mount(fixture, {
        refreshOverlay: { Name: { differsInBulkEditMode: true, rules: [{ type: 'maxLength', value: 2 }] } },
      }, { Name: 'Too long' });

      expect(component.clientRuleFailures().map(f => f.attributeName)).toContain('Name');
    });
  });

  describe('options an action supplies (G2)', () => {
    it('are the Reference\'s candidates, and its query is never run', async () => {
      const { fixture, component, service } = createComponent();
      await mount(fixture, { refreshOverlay: { Layer: { options: [{ key: '0' }, { key: 'Walls', label: { en: 'Walls' } }] } } });

      expect(service.executeQueryByName).not.toHaveBeenCalledWith('Layers', expect.anything());
      expect((component as any).referenceOptions()['Layer'].map((o: any) => [o.id, o.breadcrumb])).toEqual([['0', '0'], ['Walls', 'Walls']]);
    });
  });
});
