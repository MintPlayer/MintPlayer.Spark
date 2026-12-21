import { describe, expect, it } from 'vitest';
import type { AssembledUnit, Assembly } from '../viewer/assembly/assembly.protocol';
import { choicesOf, movesOf, placesAfter, wishOf } from './project-3d';
import type { ProjectLink, ProjectMember, ProjectOverview } from './project-page';

// The project in 3D (docs/mercator_multi_board_PRD.md D36): which documents it reads, and where its enclosures stand.

const built = (...implementations: readonly (readonly [number, string])[]) => ({
  boards: implementations.map(([implementation, implementationName], at) => ({ id: at + 1, name: '', implementation, implementationName, width: 0, height: 0, parts: 0, unplaced: 0, frozen: false })),
  connections: [],
}) as unknown as NonNullable<ProjectMember['design']>;
const member = (key: string, kind: string, over: Partial<ProjectMember> = {}): ProjectMember => ({ type: 'drawing', kind, id: `drawings/${key}`, key, name: key, modified: null, available: true, ...over }) as ProjectMember;
const link = (holder: string, source: string, kind: ProjectLink['kind'] = 'reference'): ProjectLink => ({ holderId: `drawings/${holder}`, sourceId: `drawings/${source}`, kind }) as ProjectLink;
const project = (members: readonly ProjectMember[], links: readonly ProjectLink[] = []): ProjectOverview => ({ id: 'projects/p', key: 'p', name: 'Job', description: null, members, links, places: [] });

describe('what a project shows in 3D', () => {
  const members = [
    member('amp', 'pcbDesign', { design: built([2, ''], [2, ''], [9, 'Euro-card']) }),
    member('psu', 'pcbDesign', { design: built([1, '']) }),
    member('old', 'pcbDesign', { available: false }),
    member('box', 'drawing'),
    member('front', 'drawing'),
    member('plan', 'drawing'),
    member('note', 'codeLibrary'),
  ];
  const links = [link('box', 'amp'), link('amp', 'front', 'boardOutline'), link('plan', 'front'), link('plan', 'old')];

  it('are its designs, with the drawings that show a board or give one its edge', () => {
    const wish = wishOf(project(members, links), new Map());
    expect(wish.designs.map(({ key }) => key)).toEqual(['amp', 'psu']);
    expect(wish.enclosures.map(({ key }) => key)).toEqual(['box', 'front']);
    expect([wish.others, wish.open, wish.checks]).toEqual([['amp', 'psu'], null, ['amp', 'psu']]);
  });

  it('is one implementation of each design: the first, until the user takes another', () => {
    const overview = project(members, links);
    expect(wishOf(overview, new Map()).implementations).toEqual({ amp: 2, psu: 1 });
    expect(wishOf(overview, new Map([['amp', 9]])).implementations).toEqual({ amp: 9, psu: 1 });
    // One that was taken away since.
    expect(wishOf(overview, new Map([['amp', 12]])).implementations).toEqual({ amp: 2, psu: 1 });
    const [choice, ...others] = choicesOf(overview, (key) => key);
    expect(others).toEqual([]);
    expect([choice.key, choice.implementations.map(({ id }) => id), choice.implementations[1].name]).toEqual(['amp', [2, 9], 'Euro-card']);
  });
});

describe('where the things of a project stand', () => {
  const unit = (key: string): AssembledUnit => ({ key, name: key, box: [5, 5, 105, 55], enclosure: null, boards: [], problems: [] });
  const end = (key: string) => ({ unit: key, board: '', at: [0, 0, 0], up: [0, 0, 1], along: [1, 0, 0] });
  const assembly = { units: [unit('a'), unit('b'), unit('c')], cables: [{ name: '', width: 1, thickness: 1, length: 0, lit: false, ends: [end('a'), end('c')] }], looks: new Map() } as unknown as Assembly;

  it('is a row, with what a cable joins beside each other', () => {
    expect([...movesOf(assembly, []).keys()]).toEqual(['a', 'c', 'b']);
  });

  it('stays what it was for the others when one is moved, also after the project is read again', () => {
    const before = movesOf(assembly, []);
    const places = placesAfter(assembly, before, 'c', [400, 300]);
    expect(places.find((place) => place.unit === 'c')).toEqual({ unit: 'c', x: 405, y: 305 });
    const after = movesOf(assembly, places);
    expect(after.get('c')).toEqual([400, 300]);
    for (const key of ['a', 'b']) expect(after.get(key)).toEqual(before.get(key));
  });
});
