import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { describe, expect, it, beforeEach, vi } from 'vitest';

import { SparkRetryActionModalComponent } from './spark-retry-action-modal.component';
import { RetryActionService, SparkService, SparkLanguageService } from '@mintplayer/ng-spark/services';
import { EntityType, PersistentObject, RetryActionPayload } from '@mintplayer/ng-spark/models';

const confirmDeleteCarType: EntityType = {
  id: 't/confirm-delete-car',
  name: 'ConfirmDeleteCar',
  clrType: 'Fleet.VirtualObjects.ConfirmDeleteCar',
  breadcrumb: '{Confirmation}',
  attributes: [
    { id: 'a-plate', name: 'LicensePlate', dataType: 'string', order: 1, isRequired: false, isReadOnly: true, rules: [] },
    { id: 'a-conf',  name: 'Confirmation', dataType: 'string', order: 2, isRequired: true,  isReadOnly: false, rules: [] },
  ],
};

const scaffoldedPo: PersistentObject = {
  id: '',
  name: 'ConfirmDeleteCar',
  objectTypeId: 't/confirm-delete-car',
  attributes: [
    { id: 'a-plate', name: 'LicensePlate', dataType: 'string', value: 'ABC123', isRequired: false, isReadOnly: true, order: 1, rules: [] },
    { id: 'a-conf',  name: 'Confirmation', dataType: 'string', value: null,     isRequired: true,  isReadOnly: false, order: 2, rules: [] },
  ],
};

const samplePayload: RetryActionPayload = {
  type: 'retry-action',
  step: 0,
  title: 'Overwrite the existing record?',
  message: 'This will replace the current values.',
  options: ['Overwrite'],
  defaultOption: 'Overwrite',
  cancellable: true,
  persistentObject: { id: 'p/1', name: 'Person', objectTypeId: 't/1', attributes: [] } as any,
};

function setupWithTypes(types: EntityType[]) {
  const sparkService: any = {
    getEntityTypes: vi.fn().mockResolvedValue(types),
  };
  TestBed.configureTestingModule({
    imports: [SparkRetryActionModalComponent],
    providers: [
      provideNoopAnimations(),
      { provide: SparkService, useValue: sparkService },
      { provide: SparkLanguageService, useValue: { t: (k: string) => k === 'common.cancel' ? 'Annuleren' : k } },
    ],
  });
  const service = TestBed.inject(RetryActionService);
  const fixture = TestBed.createComponent(SparkRetryActionModalComponent);
  const component = fixture.componentInstance;
  return { service, component, fixture, sparkService };
}

describe('SparkRetryActionModalComponent', () => {
  let service: RetryActionService;
  let component: SparkRetryActionModalComponent;

  beforeEach(() => {
    const s = setupWithTypes([]);
    service = s.service;
    component = s.component;
  });

  it('isOpen() is false when no payload is set', () => {
    expect(component.isOpen()).toBe(false);
  });

  it('isOpen() becomes true once the service publishes a payload', () => {
    service.show(samplePayload);

    expect(component.isOpen()).toBe(true);
  });

  it('onOption() forwards the choice to RetryActionService and clears the payload', async () => {
    const promise = service.show(samplePayload);

    component.onOption('Overwrite');

    const result = await promise;
    expect(result.option).toBe('Overwrite');
    expect(result.step).toBe(0);
    expect(service.payload()).toBeNull();
  });

  it('onOption() does nothing when no payload is active (no throw, no resolution)', () => {
    expect(() => component.onOption('Cancel')).not.toThrow();
  });
});

// The message is HTML: the server's own <br>/<ul>/<li> render as markup, and the sanitizer drops a script.
describe('SparkRetryActionModalComponent message', () => {
  it('renders the message as sanitized HTML', async () => {
    const { service, fixture } = setupWithTypes([]);
    service.show({
      ...samplePayload,
      message: 'Features:<ul><li>Merge queue</li><li>Size &lt;labels&gt;</li></ul>Rulesets<br>now<script>alert(1)</script><img src=x onerror="alert(1)">',
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const message = document.querySelector('.spark-retry-message')!;
    expect(Array.from(message.querySelectorAll('li')).map(li => li.textContent)).toEqual(['Merge queue', 'Size <labels>']);
    expect(message.querySelectorAll('br').length).toBe(1);
    expect(message.querySelector('script')).toBeNull();
    expect(message.querySelector('img')?.getAttribute('onerror') ?? null).toBeNull();
  });
});

// The prompt's Cancel is the client's: labelled in the user's language, answering the identifier
// 'Cancel' whatever it reads. The server asks for it with `cancellable`, never with an option.
describe('SparkRetryActionModalComponent Cancel', () => {
  const settle = async (fixture: { detectChanges(): void; whenStable(): Promise<unknown> }) => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('adds a translated Cancel that answers Cancel when the prompt is cancellable', async () => {
    const { service, fixture } = setupWithTypes([]);
    const promise = service.show(samplePayload);
    await settle(fixture);

    // The modal renders in the overlay container, outside the component.
    const labels = Array.from(document.querySelectorAll('button')).map(b => b.textContent?.trim());
    expect(labels).toContain('Overwrite');
    expect(labels).toContain('Annuleren');
    expect(labels).not.toContain('Cancel');

    (document.querySelector('button.spark-retry-cancel') as HTMLButtonElement).click();
    expect((await promise).option).toBe('Cancel');
  });

  it('offers no Cancel of its own when the prompt is not cancellable', async () => {
    const { service, fixture } = setupWithTypes([]);
    const promise = service.show({ ...samplePayload, cancellable: false });
    await settle(fixture);

    expect(document.querySelector('button.spark-retry-cancel')).toBeNull();
    service.respond({ step: 0, option: 'Overwrite' });
    await promise;
  });
});

describe('SparkRetryActionModalComponent with PersistentObject', () => {
  it('seeds formData from the scaffolded PO and synthesizes an EntityType from its attributes', async () => {
    // Note: the synthesized EntityType is built from the PO's attributes rather than
    // looked up via getEntityTypes() — Virtual POs used for retry prompts typically
    // have no security grant and would be filtered out of the types list otherwise.
    const { component, service, fixture } = setupWithTypes([confirmDeleteCarType]);
    const promise = service.show({
      type: 'retry-action',
      step: 1,
      title: 'Delete car',
      options: ['Delete'],
      cancellable: true,
      persistentObject: scaffoldedPo,
    });
    fixture.detectChanges();
    // Allow the effect + getEntityTypes promise to resolve.
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(component.entityType()?.id).toBe('t/confirm-delete-car');
    expect(component.entityType()?.attributes.map(a => a.name)).toEqual(['LicensePlate', 'Confirmation']);
    expect(component.formData()).toEqual({ LicensePlate: 'ABC123', Confirmation: null });

    component.onOption('Cancel'); // drain the promise
    await promise;
  });

  // #554: one prompt per repository; the PO's parent scopes the form's Reference pickers.
  it('hands the PO parent to the form as the pickers\' query parent, and nothing without one', async () => {
    const { component, service, fixture } = setupWithTypes([]);
    const parented: PersistentObject = { ...scaffoldedPo, parent: { id: 'Repositories/github/1', name: 'Repository', objectTypeId: '', attributes: [] } as any };
    const promise = service.show({ type: 'retry-action', step: 0, title: 'Rulesets', options: ['Next'], cancellable: true, persistentObject: parented });
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect((component as any).referenceParent()).toMatchObject({ id: 'Repositories/github/1', name: 'Repository' });

    component.onOption('Cancel');
    await promise;
    service.show({ type: 'retry-action', step: 1, title: 'Delete car', options: ['Delete'], cancellable: true, persistentObject: scaffoldedPo });
    expect((component as any).referenceParent()).toBeNull();
    component.onOption('Cancel');
  });

  it('keeps each attribute description, so the form shows its (i) hint', async () => {
    const { component, service, fixture } = setupWithTypes([]);
    const described: PersistentObject = {
      ...scaffoldedPo,
      attributes: scaffoldedPo.attributes.map(a => a.name === 'Confirmation' ? { ...a, description: { en: 'Type the plate again' } } : a),
    };
    const promise = service.show({ type: 'retry-action', step: 1, title: 'Delete car', options: ['Delete'], cancellable: true, persistentObject: described });
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(component.entityType()?.attributes.find(a => a.name === 'Confirmation')?.description).toEqual({ en: 'Type the plate again' });
    expect(component.entityType()?.attributes.find(a => a.name === 'LicensePlate')?.description).toBeUndefined();

    component.onOption('Cancel');
    await promise;
  });

  it('keeps each attribute lookup and gives one without an id a key, so the form offers the choices', async () => {
    const { component, service, fixture } = setupWithTypes([]);
    void service.show({
      ...samplePayload,
      persistentObject: {
        id: '',
        name: 'SongInvite',
        objectTypeId: 't/invite',
        attributes: [
          { name: 'Role', dataType: 'string', lookupReferenceType: 'SongRole', value: null, isRequired: true, isReadOnly: false, order: 1, rules: [] } as any,
          { name: 'Email', dataType: 'string', value: null, isRequired: true, isReadOnly: false, order: 2, rules: [] } as any,
        ],
      },
    });
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));

    const attributes = component.entityType()!.attributes;
    expect(attributes.map(a => a.lookupReferenceType)).toEqual(['SongRole', undefined]);
    expect(new Set(attributes.map(a => a.id)).size).toBe(2);
  });

  it('populates the submitted PO with formData values on option click', async () => {
    const { component, service, fixture } = setupWithTypes([confirmDeleteCarType]);
    const promise = service.show({
      type: 'retry-action',
      step: 1,
      title: 'Delete car',
      options: ['Delete'],
      cancellable: true,
      persistentObject: scaffoldedPo,
    });
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));

    component.formData.set({ LicensePlate: 'ABC123', Confirmation: 'ABC123' });
    component.onOption('Delete');

    const result = await promise;
    expect(result.option).toBe('Delete');
    expect(result.persistentObject).toBeDefined();
    const confirmationAttr = result.persistentObject!.attributes.find(a => a.name === 'Confirmation');
    expect(confirmationAttr?.value).toBe('ABC123');
    expect(confirmationAttr?.isValueChanged).toBe(true);
    // Preserve server-issued metadata (id).
    expect(confirmationAttr?.id).toBe('a-conf');
  });

  it('round-trips scaffold values unchanged when the user does not edit the form', async () => {
    // Even when the types endpoint returns nothing (typical for Virtual POs that lack
    // an explicit security grant), the modal synthesizes an EntityType from the PO's
    // own attributes — so the PO is always rebuilt via dictToNestedPo, and scaffold
    // values flow through formData → back onto the outgoing PO.
    const { component, service, fixture } = setupWithTypes([]);
    const promise = service.show({
      type: 'retry-action',
      step: 1,
      title: 'Delete car',
      options: ['Delete'],
      cancellable: true,
      persistentObject: scaffoldedPo,
    });
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));

    component.onOption('Delete');

    const result = await promise;
    const confirmationAttr = result.persistentObject?.attributes.find(a => a.name === 'Confirmation');
    expect(confirmationAttr?.value).toBeNull();
    expect(result.persistentObject?.attributes.find(a => a.name === 'LicensePlate')?.value).toBe('ABC123');
  });
});
