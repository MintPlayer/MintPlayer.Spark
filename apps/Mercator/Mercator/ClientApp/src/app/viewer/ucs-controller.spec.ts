import { describe, expect, it } from 'vitest';
import { WORLD_UCS, type Ucs } from '@mintplayer/mercator-core';
import { UcsController, sameUcs } from './ucs-controller';
import type { UcsRequest } from './worker/ucs-protocol';

const system: Ucs = { name: null, origin: [10, 20], angle: Math.PI / 6 };

const make = (editing = true) => {
  const posted: UcsRequest[] = [];
  const said: string[] = [];
  const controller = new UcsController((request) => posted.push(request), (message) => said.push(message), () => editing);
  return { controller, posted, said };
};

describe('UcsController', () => {
  it('starts in the World system', () => {
    expect(make().controller.active()).toEqual(WORLD_UCS);
  });

  it('stores a system in the header through the worker', () => {
    const { controller, posted } = make();
    controller.apply({ kind: 'ucs', ucs: system, temporary: false });
    expect(controller.active()).toEqual(system);
    expect(posted).toHaveLength(1);
    expect(posted[0].change).toMatchObject({ kind: 'activate' });
  });

  it('keeps a temporary system to itself and in front of the stored one', () => {
    const { controller, posted } = make();
    controller.apply({ kind: 'ucs', ucs: system, temporary: true });
    expect(controller.active()).toEqual(system);
    expect(controller.stored()).toEqual(WORLD_UCS);
    expect(posted).toHaveLength(0);
  });

  it('stores nothing without the lease', () => {
    const { controller, posted } = make(false);
    controller.apply({ kind: 'ucs', ucs: system, temporary: false });
    expect(controller.active()).toEqual(system);
    expect(posted).toHaveLength(0);
  });

  it('goes back to the system before the last change', () => {
    const { controller } = make();
    controller.apply({ kind: 'ucs', ucs: system, temporary: true });
    controller.apply({ kind: 'ucsPrevious' });
    expect(controller.active()).toEqual(WORLD_UCS);
  });

  it('says so when a name is unknown', () => {
    const { controller, said } = make();
    controller.apply({ kind: 'ucsRestore', name: 'nowhere' });
    expect(said).toEqual(['ucsUnknown']);
  });

  it('asks the page to turn the view when the setting follows the system', () => {
    const { controller } = make();
    controller.setPlanFollows(true);
    controller.apply({ kind: 'ucs', ucs: system, temporary: true });
    expect(controller.planRequest()?.angle).toBeCloseTo(Math.PI / 6);
    controller.setPlanFollows(false);
  });

  it('compares systems by name, origin and angle', () => {
    expect(sameUcs(system, { ...system })).toBe(true);
    expect(sameUcs(system, { ...system, angle: 0 })).toBe(false);
  });
});
