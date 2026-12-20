import { describe, expect, it } from 'vitest';
import { addBody, editCommands, groupMembers, linkKindLabel, linkStateLabel, openCommands, projectKeyOf, removeBody, type ProjectMember } from './project-page';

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
    expect(openCommands(member({ type: 'component', id: 'pcbcomponents/1' }))).toEqual(['/po', 'PcbComponent', 'pcbcomponents/1']);
    expect(openCommands(member({ type: 'codeLibrary', id: 'codelibraries/1' }))).toEqual(['/po', 'CodeLibrary', 'codelibraries/1']);
    expect(editCommands('projects/p')).toEqual(['/po', 'Project', 'projects/p', 'edit']);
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
