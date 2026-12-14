import { ApplicationRef } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
// eslint-disable-next-line @typescript-eslint/no-deprecated -- bs-modal emits synthetic animation props
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { SPARK_ATTRIBUTE_RENDERERS } from '@mintplayer/ng-spark/renderers';
import { EntityAttributeDefinition, EntityType, PersistentObject, ShowedOn } from '@mintplayer/ng-spark/models';
import { AddNewReferenceRequest, SparkPoNewModalComponent } from './spark-po-new-modal.component';
import { SparkPoNewModalService } from './spark-po-new-modal.service';

function attr(partial: Partial<EntityAttributeDefinition>): EntityAttributeDefinition {
  return { id: partial.name, dataType: 'string', isRequired: false, isReadOnly: false, order: 1, showedOn: ShowedOn.PersistentObject, rules: [], ...partial } as EntityAttributeDefinition;
}

const artist: EntityType = {
  id: 't-artist',
  name: 'Artist',
  clrType: 'Demo.Artist',
  attributes: [attr({ name: 'Name', order: 1 }), attr({ name: 'Code', order: 2, isReadOnly: true })],
} as EntityType;

const owner = { id: 'songs/1', name: 'Song', objectTypeId: 't-song', attributes: [] } as unknown as PersistentObject;

const request: AddNewReferenceRequest = { target: artist, ownerType: 't-song', referenceAttribute: 'Artist', parent: owner, searchTerm: 'Queen' };

function blank(): PersistentObject {
  return {
    id: null, name: 'Artist', objectTypeId: 't-artist',
    attributes: [{ name: 'Name', value: 'Queen' }, { name: 'Code', value: 'Q' }],
  } as unknown as PersistentObject;
}

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((r) => setTimeout(r, 0)); };

function configure(overrides: Record<string, unknown> = {}) {
  const service = {
    getEntityTypes: vi.fn().mockResolvedValue([artist]),
    getEntityType: vi.fn().mockResolvedValue(artist),
    newObject: vi.fn().mockResolvedValue(blank()),
    create: vi.fn(),
    getPermissions: vi.fn().mockResolvedValue({ canQuery: true, canRead: true, canCreate: true, canEdit: true, canDelete: true }),
    ...overrides,
  };
  TestBed.configureTestingModule({
    providers: [
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      provideNoopAnimations(),
      { provide: SparkService, useValue: service },
      { provide: SparkLanguageService, useValue: { t: (k: string) => k } },
      { provide: SPARK_ATTRIBUTE_RENDERERS, useValue: [] },
    ],
  });
  return service;
}

async function open(overrides: Record<string, unknown> = {}, req: AddNewReferenceRequest = request) {
  const service = configure(overrides);
  const fixture = TestBed.createComponent(SparkPoNewModalComponent);
  fixture.componentRef.setInput('request', req);
  const closed: (PersistentObject | null)[] = [];
  fixture.componentInstance.closed.subscribe((r) => closed.push(r));
  fixture.detectChanges();
  await flush();
  fixture.detectChanges();
  return { fixture, component: fixture.componentInstance, service, closed };
}

const badRequest = (errors: unknown) => new HttpErrorResponse({ status: 400, error: { errors } });

describe('SparkPoNewModalComponent', () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks /po/new with the picker context and fills the form from what OnNewAsync returned', async () => {
    const { component, service } = await open();

    expect(service.getEntityType).toHaveBeenCalledWith('t-artist', 'new');
    expect(service.newObject).toHaveBeenCalledWith('t-artist', {
      parentType: 't-song', referenceAttribute: 'Artist', parent: owner, parameters: { searchTerm: 'Queen' },
    });
    expect(component.entityType()).toBe(artist);
    expect(component.formData()).toMatchObject({ Name: 'Queen' });
  });

  // #734: New withheld by the rule answers 200 with the object saying so; the popup shows why and offers no form.
  it('shows the notifications and no form when the blank object says New is disabled', async () => {
    const { component } = await open({
      newObject: vi.fn().mockResolvedValue({
        ...blank(),
        disabledActions: ['New'],
        notifications: [{ message: { en: 'No more artists today.' }, kind: 2 }],
      }),
    });

    expect(component.entityType()).toBeNull();
    expect(component.loadFailed()).toBe(true);
    expect(component.generalErrors().map(e => e.errorMessage.en)).toEqual(['No more artists today.']);
  });

  it('shows the server\'s own text when /po/new is refused with a 403', async () => {
    const { component } = await open({
      newObject: vi.fn().mockRejectedValue(new HttpErrorResponse({ status: 403, error: { result: { error: 'Not today.' } } })),
    });

    expect(component.entityType()).toBeNull();
    expect(component.generalErrors().map(e => e.errorMessage.en)).toEqual(['Not today.']);
  });

  it('without a search term sends no parameters', async () => {
    const { service } = await open({}, { ...request, searchTerm: undefined });
    expect(service.newObject.mock.calls[0][1].parameters).toBeUndefined();
  });

  it('creates with only the writable attributes and closes with the created object, once', async () => {
    const created = { ...blank(), id: 'artists/1' } as PersistentObject;
    const { component, service, closed } = await open({ create: vi.fn().mockResolvedValue(created) });

    await component.save();
    component.cancel();

    const sent = service.create.mock.calls[0][1] as PersistentObject;
    expect(service.create.mock.calls[0][0]).toBe('t-artist');
    expect(sent.name).toBe('Artist');
    expect(sent.attributes.map((a) => a.name)).toEqual(['Name']);
    expect(closed).toEqual([created]);
    expect(component.isOpen()).toBe(false);
  });

  it('stays open when an interceptor created nothing, and shows the refusal\'s errors beside the form', async () => {
    const create = vi.fn()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(badRequest([
        { attributeName: 'Name', errorMessage: { en: 'Required' }, ruleType: 'error' },
        { attributeName: '', errorMessage: { en: 'Not now' }, ruleType: 'error' },
      ]))
      .mockRejectedValueOnce(new HttpErrorResponse({ status: 500, statusText: 'boom' }));
    const { fixture, component, closed } = await open({ create });

    await component.save();
    expect(component.cancelledByServer()).toBe(true);
    expect(component.isOpen()).toBe(true);

    await component.save();
    fixture.detectChanges();
    expect(component.cancelledByServer()).toBe(false);
    expect(component.validationErrors()).toHaveLength(2);
    expect(component.generalErrors().map((e) => e.errorMessage)).toEqual([{ en: 'Not now' }]);

    await component.save();
    expect(component.generalErrors()).toHaveLength(1);
    expect(component.generalErrors()[0].errorMessage.en).toContain('500');
    expect(component.isSaving()).toBe(false);
    expect(closed).toEqual([]);
  });

  it('a /po/new that fails shows its error and cannot be saved', async () => {
    const { component, service } = await open({ newObject: vi.fn().mockRejectedValue(new Error('offline')) });

    expect(component.loadFailed()).toBe(true);
    expect(component.generalErrors()[0].errorMessage).toEqual({ en: 'offline' });
    await component.save();
    expect(service.create).not.toHaveBeenCalled();
  });
});

describe('SparkPoNewModalComponent on a JSON-only virtual type (#753, G7)', () => {
  afterEach(() => vi.restoreAllMocks());

  const layer: EntityType = {
    id: 't-layer',
    name: 'Layer',
    clrType: null,
    attributes: [attr({ name: 'Name', order: 1, isRequired: true })],
  } as unknown as EntityType;

  const named = (name: string): PersistentObject => ({
    id: name, name: 'Layer', objectTypeId: 't-layer', breadcrumb: name,
    attributes: [{ name: 'Name', value: name }],
  } as unknown as PersistentObject);

  function clientRequest(actions: any, context: unknown = 'the drawing'): AddNewReferenceRequest {
    return { target: layer, ownerType: 't-shape', referenceAttribute: 'Layer', parent: owner, searchTerm: 'Walls', clientActions: actions, context };
  }

  const overrides = { getEntityType: vi.fn().mockResolvedValue(layer), getEntityTypes: vi.fn().mockResolvedValue([layer]) };

  it('fills the form from onNew, with the term and the context, and never asks the server for a new object', async () => {
    const actions = { onLoad: vi.fn(), onNew: vi.fn(({ searchTerm }: any) => named(searchTerm)), onSave: vi.fn() };
    const { component, service } = await open(overrides, clientRequest(actions));

    expect(actions.onNew).toHaveBeenCalledWith(expect.objectContaining({ searchTerm: 'Walls', context: 'the drawing', parent: owner }));
    expect(component.formData()['Name']).toBe('Walls');
    expect(service.newObject).not.toHaveBeenCalled();
  });

  it('saves through onSave, as new, and closes with what it answered', async () => {
    const actions = { onLoad: vi.fn(), onSave: vi.fn(({ object }: any) => named(object.attributes[0].value)) };
    const { component, service, closed } = await open(overrides, clientRequest(actions));
    component.formData.set({ Name: 'Doors' });

    await component.save();

    const args = actions.onSave.mock.calls[0][0];
    expect(args.isNew).toBe(true);
    expect(args.changed).toEqual(['Name']);
    expect(args.context).toBe('the drawing');
    expect(service.create).not.toHaveBeenCalled();
    expect(closed.map((o) => o?.id)).toEqual(['Doors']);
  });

  it('stays open with the refusal\'s errors', async () => {
    const refusal = { validationErrors: [{ attributeName: 'Name', errorMessage: { en: 'Taken' }, ruleType: 'client' }] };
    const actions = { onLoad: vi.fn(), onSave: vi.fn().mockResolvedValue(refusal) };
    const { component, closed } = await open(overrides, clientRequest(actions));
    component.formData.set({ Name: '0' });

    await component.save();

    expect(component.isOpen()).toBe(true);
    expect(component.validationErrors().map((e) => e.errorMessage)).toEqual([{ en: 'Taken' }]);
    expect(closed).toEqual([]);
  });

  it('cannot add one without New on the type or without an onSave', async () => {
    const withoutRight = await open({ ...overrides, getPermissions: vi.fn().mockResolvedValue({ canCreate: false }) }, clientRequest({ onLoad: vi.fn(), onSave: vi.fn() }));
    expect(withoutRight.component.validationErrors()[0].errorMessage['en']).toContain('may not add');
    TestBed.resetTestingModule();

    const withoutSave = await open(overrides, clientRequest({ onLoad: vi.fn() }));
    expect(withoutSave.component.validationErrors()[0].errorMessage['en']).toContain('may not add');
  });
});

describe('SparkPoNewModalService', () => {
  it('renders a popup per call and resolves with null when it is cancelled', async () => {
    configure();
    const modals = TestBed.inject(SparkPoNewModalService);
    const app = TestBed.inject(ApplicationRef);

    const result = modals.open(request);
    await flush();
    app.tick();
    const host = document.body.querySelector('spark-po-new-modal');
    expect(host).not.toBeNull();

    (document.body.querySelector('.spark-po-new-cancel') as HTMLButtonElement).click();
    await expect(result).resolves.toBeNull();
    expect(document.body.contains(host)).toBe(false);
  });
});

// Keeps the ComponentFixture type import used when the file is type-checked on its own.
export type _Fixture = ComponentFixture<SparkPoNewModalComponent>;
