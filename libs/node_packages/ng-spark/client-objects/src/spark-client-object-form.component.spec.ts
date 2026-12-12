import { Component, WritableSignal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { describe, expect, it, vi } from 'vitest';

import { SPARK_AUTH_STATE } from '@mintplayer/ng-spark';
import { SparkService, SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SPARK_ATTRIBUTE_RENDERERS } from '@mintplayer/ng-spark/renderers';
import {
  EntityAttributeDefinition,
  EntityType,
  PersistentObject,
  ShowedOn,
  SparkClientActions,
  attributeValue,
  scaffoldPersistentObject,
} from '@mintplayer/ng-spark/models';
import { SparkClientObjectFormComponent, type SparkClientSaveMode } from './spark-client-object-form.component';
import { SPARK_CLIENT_ACTIONS } from './client-actions-registry';
import { SparkClientCustomActions } from './client-custom-actions';

// The wrapper that runs a JSON-only virtual type's lifecycle in the browser (docs/spark_client_objects_PRD.md G1, D8,
// D11, D12): the type and rights come from the server once, the object from onLoad, a save goes to onSave.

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

const noteType: EntityType = {
  id: 't-note',
  name: 'Note',
  clrType: null,
  attributes: [
    attr({ id: 'a-title', name: 'Title', order: 1 }),
    attr({ id: 'a-body', name: 'Body', order: 2 }),
  ],
  tabs: [],
  groups: [],
} as any;

const storedType: EntityType = { ...noteType, id: 't-car', name: 'Car', clrType: 'Fleet.Entities.Car' } as any;

const allRights = { canQuery: true, canRead: true, canCreate: true, canEdit: true, canDelete: true };

@Component({
  imports: [SparkClientObjectFormComponent],
  template: `<spark-client-object-form [type]="type()" [context]="context()" [actions]="actions()" [saveOn]="saveOn()" (saved)="saved.push($event)" />`,
})
class HostComponent {
  readonly type = signal('Note');
  readonly context = signal<unknown>({ title: 'Kitchen', body: 'Tiles' });
  readonly actions = signal<Record<string, SparkClientActions>>({});
  readonly saveOn = signal<SparkClientSaveMode>('commit');
  readonly saved: PersistentObject[] = [];
}

/** Actions over a `{ title, body }` context; `onSave` records what it was given. */
function noteActions(overrides: Partial<SparkClientActions> = {}) {
  const saves: { changed: readonly string[]; object: PersistentObject }[] = [];
  const actions: SparkClientActions = {
    onLoad: vi.fn(({ entityType, context }) => scaffoldPersistentObject(entityType, { Title: context.title, Body: context.body }, 'note-1')),
    onSave: vi.fn(({ changed, object }) => {
      saves.push({ changed, object });
    }),
    ...overrides,
  };
  return { actions, saves };
}

function setup(options: {
  types?: EntityType[];
  rights?: Partial<typeof allRights>;
  registered?: Record<string, () => SparkClientActions>;
  authState?: WritableSignal<unknown>;
} = {}) {
  const types = options.types ?? [noteType];
  const service: any = {
    getEntityType: vi.fn(async (name: string) => types.find(t => t.name === name || t.id === name)),
    getPermissions: vi.fn().mockResolvedValue({ ...allRights, ...(options.rights ?? {}) }),
    getEntityTypes: vi.fn().mockResolvedValue(types),
    getLookupReference: vi.fn(),
    executeQueryByName: vi.fn().mockResolvedValue({ items: [], totalRecords: 0 }),
    getCustomActions: vi.fn().mockResolvedValue([]),
    refresh: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      provideNoopAnimations(),
      { provide: SparkService, useValue: service },
      { provide: SparkLanguageService, useValue: { t: (k: string) => k } },
      { provide: SPARK_ATTRIBUTE_RENDERERS, useValue: [] },
      ...(options.registered ? [{ provide: SPARK_CLIENT_ACTIONS, useValue: options.registered, multi: true }] : []),
      ...(options.authState ? [{ provide: SPARK_AUTH_STATE, useValue: options.authState }] : []),
    ],
  });
  const fixture = TestBed.createComponent(HostComponent);
  return { fixture, host: fixture.componentInstance, service };
}

async function settle(fixture: any): Promise<void> {
  for (let i = 0; i < 3; i++) {
    fixture.detectChanges();
    for (let j = 0; j < 8; j++) await new Promise<void>(r => setTimeout(r, 0));
  }
  fixture.detectChanges();
}

function input(fixture: any, name: string): HTMLInputElement {
  return fixture.nativeElement.querySelector(`[data-spark-attribute="${name}"] input`);
}

function type(fixture: any, name: string, value: string): void {
  const element = input(fixture, name);
  element.value = value;
  element.dispatchEvent(new Event('input'));
  element.dispatchEvent(new Event('change'));
}

const form = (fixture: any): SparkClientObjectFormComponent =>
  fixture.debugElement.query((d: any) => d.componentInstance instanceof SparkClientObjectFormComponent).componentInstance;

describe('spark-client-object-form (#753)', () => {
  it('loads the object from the context through onLoad, and again for a new context', async () => {
    const { fixture, host, service } = setup();
    const { actions } = noteActions();
    host.actions.set({ Note: actions });
    await settle(fixture);

    expect(input(fixture, 'Title').value).toBe('Kitchen');
    expect(actions.onLoad).toHaveBeenCalledTimes(1);

    host.context.set({ title: 'Hall', body: 'Wood' });
    await settle(fixture);

    expect(input(fixture, 'Title').value).toBe('Hall');
    // The type and the rights were fetched once.
    expect(service.getEntityType).toHaveBeenCalledTimes(1);
    expect(service.getPermissions).toHaveBeenCalledTimes(1);
  });

  it('saves a committed field on its own, marked changed', async () => {
    const { fixture, host } = setup();
    const { actions, saves } = noteActions();
    host.actions.set({ Note: actions });
    await settle(fixture);

    type(fixture, 'Title', 'Bathroom');
    await settle(fixture);

    expect(saves.map(s => s.changed)).toEqual([['Title']]);
    const saved = saves[0].object;
    expect(attributeValue(saved, 'Title')).toBe('Bathroom');
    expect(saved.attributes.find(a => a.name === 'Title')!.isValueChanged).toBe(true);
    expect(saved.attributes.find(a => a.name === 'Body')!.isValueChanged).toBe(false);

    // Committed again with no change: nothing to save.
    input(fixture, 'Title').dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(saves).toHaveLength(1);
  });

  it('shows a refusal\'s errors and keeps the field changed, so committing it again saves again', async () => {
    const { fixture, host } = setup();
    let refuse = true;
    const { actions, saves } = noteActions({
      onSave: vi.fn(({ changed, object }) => {
        saves.push({ changed, object });
        if (refuse) return { validationErrors: [{ attributeName: 'Title', errorMessage: { en: 'Taken' }, ruleType: 'client' }] };
        return undefined;
      }),
    });
    host.actions.set({ Note: actions });
    await settle(fixture);

    type(fixture, 'Title', 'Bathroom');
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Taken');

    refuse = false;
    input(fixture, 'Title').dispatchEvent(new Event('change'));
    await settle(fixture);

    expect(saves.map(s => s.changed)).toEqual([['Title'], ['Title']]);
    expect(fixture.nativeElement.textContent).not.toContain('Taken');
  });

  it('applies and emits an object onSave answers', async () => {
    const { fixture, host } = setup();
    const { actions } = noteActions({
      onSave: vi.fn(({ entityType }) => scaffoldPersistentObject(entityType, { Title: 'BATHROOM', Body: 'Tiles' }, 'note-1')),
    });
    host.actions.set({ Note: actions });
    await settle(fixture);

    type(fixture, 'Title', 'Bathroom');
    await settle(fixture);

    expect(input(fixture, 'Title').value).toBe('BATHROOM');
    expect(host.saved.map(o => attributeValue(o, 'Title'))).toEqual(['BATHROOM']);
  });

  it('in manual mode saves nothing per field, and everything changed on save()', async () => {
    const { fixture, host } = setup();
    const { actions, saves } = noteActions();
    host.actions.set({ Note: actions });
    host.saveOn.set('manual');
    await settle(fixture);

    type(fixture, 'Title', 'Bathroom');
    type(fixture, 'Body', 'Marble');
    await settle(fixture);
    expect(saves).toHaveLength(0);

    await expect(form(fixture).save()).resolves.toBe(true);

    expect(saves.map(s => [...s.changed].sort())).toEqual([['Body', 'Title']]);
  });

  it('is dirty while a field differs from what was loaded or saved, and stays dirty after a refusal (#751, D76)', async () => {
    const { fixture, host } = setup();
    let refuse = true;
    const { actions } = noteActions({
      onSave: vi.fn(() => (refuse ? { validationErrors: [{ attributeName: 'Title', errorMessage: { en: 'Taken' }, ruleType: 'client' }] } : undefined)),
    });
    host.actions.set({ Note: actions });
    host.saveOn.set('manual');
    await settle(fixture);
    expect(form(fixture).dirty()).toBe(false);

    type(fixture, 'Title', 'Bathroom');
    await settle(fixture);
    expect(form(fixture).dirty()).toBe(true);

    await expect(form(fixture).save()).resolves.toBe(false);
    expect(form(fixture).dirty()).toBe(true);

    refuse = false;
    await expect(form(fixture).save()).resolves.toBe(true);
    expect(form(fixture).dirty()).toBe(false);

    // Typed back to what was saved: nothing to save.
    type(fixture, 'Title', 'Kitchen');
    await settle(fixture);
    expect(form(fixture).dirty()).toBe(true);
    type(fixture, 'Title', 'Bathroom');
    await settle(fixture);
    expect(form(fixture).dirty()).toBe(false);
  });

  it('is never dirty without Edit on the type', async () => {
    const { fixture, host } = setup({ rights: { canEdit: false } });
    const { actions } = noteActions();
    host.actions.set({ Note: actions });
    await settle(fixture);

    expect(form(fixture).dirty()).toBe(false);
  });

  it('is read-only without Edit on the type, and never saves', async () => {
    const { fixture, host } = setup({ rights: { canEdit: false } });
    const { actions, saves } = noteActions();
    host.actions.set({ Note: actions });
    await settle(fixture);

    expect(form(fixture).canEdit()).toBe(false);
    const fieldset = fixture.nativeElement.querySelector('[data-spark-attribute="Title"] fieldset') as HTMLFieldSetElement;
    expect(fieldset.disabled).toBe(true);
    await expect(form(fixture).save()).resolves.toBe(false);
    expect(saves).toHaveLength(0);
  });

  it('renders nothing without Read on the type, and never loads', async () => {
    const { fixture, host } = setup({ rights: { canRead: false } });
    const { actions } = noteActions();
    host.actions.set({ Note: actions });
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('spark-po-form')).toBeNull();
    expect(actions.onLoad).not.toHaveBeenCalled();
  });

  it('refuses a stored type: its lifecycle stays on the server (D11)', async () => {
    const { fixture, host } = setup({ types: [storedType] });
    const { actions } = noteActions();
    host.type.set('Car');
    host.actions.set({ Car: actions });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('.spark-client-object-refusal')!.textContent).toContain('Fleet.Entities.Car');
    expect(actions.onLoad).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('takes the actions withClientActions registered when the host hands none', async () => {
    const { actions } = noteActions();
    const { fixture } = setup({ registered: { Note: () => actions } });
    await settle(fixture);

    expect(input(fixture, 'Title').value).toBe('Kitchen');
  });
});

describe('client custom actions (G8)', () => {
  function custom(listed: any[], authState?: WritableSignal<unknown>) {
    const { service } = setup({ authState });
    service.getCustomActions.mockResolvedValue(listed);
    return { runner: TestBed.inject(SparkClientCustomActions), service };
  }

  const copyStyle = vi.fn(() => undefined);
  const actions: SparkClientActions = { onLoad: vi.fn(), customActions: { CopyStyle: copyStyle } };

  it('lists the actions the server lists as runsOn client and the app implements', async () => {
    const { runner } = custom([
      { name: 'CopyStyle', runsOn: 'client' },
      { name: 'PasteStyle', runsOn: 'client' },
      { name: 'Archive' },
    ]);

    const listed = await runner.list('Note', actions);

    expect(listed.map(a => a.name)).toEqual(['CopyStyle']);
  });

  it('runs a listed, implemented action with the object and context', async () => {
    const { runner } = custom([{ name: 'CopyStyle', runsOn: 'client' }]);
    const object = scaffoldPersistentObject(noteType);

    await runner.run('Note', 'CopyStyle', { object, context: 'ctx', actions });

    expect(copyStyle).toHaveBeenCalledWith({ entityType: noteType, context: 'ctx', object });
  });

  it('refuses an action the server does not list for this caller', async () => {
    const { runner } = custom([]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(runner.run('Note', 'CopyStyle', { actions })).resolves.toBe(false);
    warn.mockRestore();
  });

  it('asks the server for the list once per caller, and again after the caller changed (#751, D76)', async () => {
    const caller = signal<unknown>({ isAuthenticated: false });
    const { runner, service } = custom([{ name: 'CopyStyle', runsOn: 'client' }], caller);

    await runner.run('Note', 'CopyStyle', { actions });
    await runner.run('Note', 'CopyStyle', { actions });
    await runner.list('Note', actions);
    expect(service.getCustomActions).toHaveBeenCalledTimes(1);

    caller.set({ isAuthenticated: true, userName: 'surveyor' });
    service.getCustomActions.mockResolvedValue([]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(runner.run('Note', 'CopyStyle', { actions })).resolves.toBe(false);
    warn.mockRestore();
    expect(service.getCustomActions).toHaveBeenCalledTimes(2);
  });

  it('does not keep a failed list', async () => {
    const { runner, service } = custom([]);
    service.getCustomActions.mockRejectedValueOnce(new Error('offline'));

    await expect(runner.list('Note', actions)).rejects.toThrow('offline');
    service.getCustomActions.mockResolvedValue([{ name: 'CopyStyle', runsOn: 'client' }]);

    expect((await runner.list('Note', actions)).map(a => a.name)).toEqual(['CopyStyle']);
  });
});
