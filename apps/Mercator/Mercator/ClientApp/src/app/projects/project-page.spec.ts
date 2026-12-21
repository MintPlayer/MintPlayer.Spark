import { describe, expect, it } from 'vitest';
import { addBody, editCommands, groupMembers, has3d, linkKindLabel, linkStateLabel, openCommands, projectKeyOf, removeBody, type ProjectMember } from './project-page';

const member = (over: Partial<ProjectMember>): ProjectMember => ({
  type: 'drawing',
  kind: 'drawing',
  id: 'drawings/a',
  key: 'a',
  name: 'A',
  modified: null,
  available: true,
  ...over,
});

describe('the project page', () => {
  it('groups the members by kind in the page order, by name, a document that is gone last, and leaves empty groups out', () => {
    const groups = groupMembers(
      [
        member({ id: 'pcbcomponents/1', type: 'component', kind: 'component', name: 'Op-amp' }),
        member({ id: 'drawings/z', name: 'Zeta' }),
        member({ id: 'drawings/gone', name: null, available: false }),
        member({ id: 'drawings/b', name: 'Beta' }),
        member({ id: 'drawings/d', kind: 'pcbDesign', name: 'Board' }),
        member({ id: 'codelibraries/1', type: 'codeLibrary', kind: 'codeLibrary', name: 'Codes' }),
      ].map((one) => ({ member: one })),
    );

    expect(groups.map((g) => g.group.kind)).toEqual(['drawing', 'pcbDesign', 'component', 'codeLibrary']);
    expect(groups[0].members.map((m) => m.member.name)).toEqual(['Beta', 'Zeta', null]);
  });

  it('opens a drawing in the editor and the others on their own pages', () => {
    expect(openCommands(member({}))).toEqual(['/d', 'drawings/a']);
    expect(openCommands(member({ type: 'component', id: 'pcbcomponents/1' }))).toEqual(['/po', 'pcbcomponent', 'pcbcomponents/1']);
    expect(openCommands(member({ type: 'codeLibrary', id: 'codelibraries/1' }))).toEqual(['/po', 'codelibrary', 'codelibraries/1']);
    expect(openCommands(member({ type: 'pointCloud', id: 'pointclouds/1' }))).toEqual(['/po', 'pointcloud', 'pointclouds/1']);
    expect(editCommands('projects/p')).toEqual(['/po', 'project', 'projects/p', 'edit']);
  });

  it('has something in 3D when it has a design, a drawing or a point cloud', () => {
    const project = (...members: ProjectMember[]) => ({ id: 'projects/p', key: 'p', name: 'P', description: null, members, links: [], places: [], origin: null });
    expect([member({ kind: 'pcbDesign' }), member({}), member({ type: 'pointCloud', kind: 'pointCloud' })].map((one) => has3d(project(one)))).toEqual([true, true, true]);
    expect([member({ kind: 'pcbSymbol' }), member({ available: false })].map((one) => has3d(project(one)))).toEqual([false, false]);
  });

  it('names the translation of a link state and kind', () => {
    expect(linkStateLabel('updatesWaiting')).toBe('app.projectLinkUpdatesWaiting');
    expect(linkStateLabel('unavailable')).toBe('app.projectLinkUnavailable');
    expect(linkKindLabel('boardOutline')).toBe('app.projectLinkBoardOutline');
    expect(linkKindLabel('reference')).toBe('app.projectLinkReference');
  });

  it('takes the key from the route id', () => {
    expect(projectKeyOf('projects/abc')).toBe('abc');
    expect(projectKeyOf('abc')).toBe('abc');
    expect(projectKeyOf(null)).toBeNull();
    expect(projectKeyOf('projects/')).toBeNull();
  });

  it('sends a change of members as documents to add or to take out', () => {
    expect(addBody([{ type: 'drawing', id: 'drawings/a' }, { type: 'component', id: 'pcbcomponents/1' }])).toEqual({
      add: [{ type: 'drawing', id: 'drawings/a' }, { type: 'component', id: 'pcbcomponents/1' }],
    });
    expect(removeBody(member({}))).toEqual({ remove: [{ type: 'drawing', id: 'drawings/a' }] });
  });
});
