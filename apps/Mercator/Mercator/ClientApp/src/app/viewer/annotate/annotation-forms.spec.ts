import { attributeSpec, textStyleSpec } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { addsWithoutShapes, isAnnotationChange } from './annotation-kinds';
import { editorFontChoices } from './editor-fonts';
import { attributeFormProblem, entriesOf, formOfAttribute, newEntry, specChanges, specOfForm, styleOps, typedNumber } from './annotation-forms';

describe('the attribute definition form (annotation PRD D11)', () => {
  const base = attributeSpec();

  it('reads a number with a comma, and nothing else', () => {
    expect(typedNumber('2,5')).toBe(2.5);
    expect(typedNumber(' 3 ')).toBe(3);
    expect(typedNumber('')).toBeNull();
    expect(typedNumber('abc')).toBeNull();
  });

  it('refuses a tag with spaces or none, and a height of 0', () => {
    const form = { ...formOfAttribute(base), tag: 'NR' };
    expect(attributeFormProblem({ ...form, height: '2' })).toBeNull();
    expect(attributeFormProblem({ ...form, tag: '' })).toBe('tag');
    expect(attributeFormProblem({ ...form, tag: 'A B' })).toBe('tag');
    expect(attributeFormProblem({ ...form, height: '0' })).toBe('height');
    expect(attributeFormProblem({ ...form, height: 'x' })).toBe('height');
  });

  it('answers only what changed for an edit', () => {
    const form = { ...formOfAttribute(base), tag: 'OWNER', height: '3,5', invisible: true };
    const next = specOfForm(base, form);
    expect(specChanges(base, next)).toEqual({ tag: 'OWNER', height: 3.5, invisible: true });
    expect(specChanges(base, specOfForm(base, formOfAttribute(base)))).toEqual({});
  });

  it('makes a field of the chosen kind, or none', () => {
    const form = { ...formOfAttribute(base), field: 'scale' as const };
    expect(specOfForm(base, form).field?.kind).toBe('scale');
    expect(specOfForm({ ...base, field: { kind: 'scale', format: null } }, { ...form, field: 'none' }).field).toBeNull();
  });
});

describe('the text styles form (annotation PRD D1)', () => {
  const standard = { ...textStyleSpec(), name: 'Standard' };
  const notes = { ...textStyleSpec(), name: 'Notes' };

  it('answers no ops when nothing changed', () => {
    expect(styleOps(entriesOf([standard, notes]), { was: 'Standard', now: 'Standard' })).toEqual([]);
  });

  it('removes, renames, creates, changes and sets the current style, in that order', () => {
    const entries = entriesOf([standard, notes]);
    const fresh = newEntry(entries, standard);
    const all = [...entries.map((e) => (e.spec.name === 'Notes' ? { ...e, removed: true } : { ...e, spec: { ...e.spec, widthFactor: 0.8 } })), fresh];
    const ops = styleOps(all, { was: 'Standard', now: fresh.spec.name });
    expect(ops.map((op) => op.op)).toEqual(['remove', 'create', 'change', 'current']);
  });

  it('drops a style that was made and removed in the same form', () => {
    const entries = entriesOf([standard]);
    const fresh = { ...newEntry(entries, standard), removed: true };
    expect(styleOps([...entries, fresh], { was: 'Standard', now: 'Standard' })).toEqual([]);
  });

  it('gives a new style a name no style has', () => {
    const entries = entriesOf([{ ...standard, name: 'Style1' }]);
    expect(newEntry(entries, standard).spec.name).toBe('Style2');
  });
});

describe('the kinds of annotation change', () => {
  it('knows the three kinds, and which work without a selected shape', () => {
    const style = { kind: 'textStyle', ops: [] } as never;
    expect(isAnnotationChange(style)).toBe(true);
    expect(addsWithoutShapes(style)).toBe(true);
    expect(isAnnotationChange({ kind: 'style' } as never)).toBe(false);
    expect(addsWithoutShapes({ kind: 'style' } as never)).toBe(false);
  });

  it('lets a design’s changes and a drawing’s references through without a selected shape (PCB PRD §5.8)', () => {
    // The page drops a change that names no shape unless it is one of these: XREF's attach was, before P5's hand check.
    for (const op of ['attach', 'update', 'freeze', 'detach', 'tie']) expect(addsWithoutShapes({ kind: 'link', op: { op } } as never), op).toBe(true);
    expect(addsWithoutShapes({ kind: 'pcb', op: { op: 'outlineUpdate' } } as never)).toBe(true);
  });
});

describe('the text editor’s fonts (annotation PRD D3)', () => {
  it('lists the shipped typefaces, then the typefaces of the drawing, once, with no shape font', () => {
    const styles = [
      { ...textStyleSpec(), name: 'A', typeface: 'Verdana', font: 'verdana.ttf' },
      { ...textStyleSpec(), name: 'B', typeface: 'Arial', font: 'arial.ttf' },
      { ...textStyleSpec(), name: 'C', typeface: null, font: 'txt.shx' },
      { ...textStyleSpec(), name: 'D', typeface: null, font: 'Tahoma.ttf' },
    ];
    const choices = editorFontChoices(styles, ['My Own']);
    expect(choices.filter((c) => c.group === 'drawing').map((c) => c.name)).toEqual(['Verdana', 'Tahoma']);
    expect(choices.filter((c) => c.group === 'own').map((c) => c.name)).toEqual(['My Own']);
    expect(choices.filter((c) => c.name === 'Arial')).toHaveLength(1);
  });
});
