import { describe, expect, it } from 'vitest';
import { LIN_MAX_ELEMENTS, parseLin, writeLin, type LinType } from './index';

// styles PRD D3, F11, M14: AutoCAD's .lin format: `*NAME,description`, then `A,d1,d2,…` where a positive number is a dash,
// a negative one a gap and 0 a dot; at most 12 elements; and complex elements, `["text",style,…]` and `[shape,file.shx,…]`.
// The files below are our own.

const own = `
; A line type file of our own: a comment, blank lines, and every kind of element.
*DASHED,Dashed __ __ __
A,12,-6

*DOTS_AND_DASH, dot dash dot
A,0,-3,9,-3,0,-3

*FENCE,Fence with crosses -x-x-x-
A,15,-5,["x",STANDARD,S=2.5,R=0,X=-1,Y=-1.25],-5

*MARKER,Marker -|-|-
A,10,-4,[BOX,marks.shx,S=1,A=90,X=0,Y=0.5],-4
`;

describe('parseLin', () => {
  it('reads names, descriptions and the lengths of dashes, gaps and dots', () => {
    const { types, errors } = parseLin(own);
    expect(errors).toEqual([]);
    expect(types.map((type) => type.name)).toEqual(['DASHED', 'DOTS_AND_DASH', 'FENCE', 'MARKER']);
    expect(types[0]).toEqual({ name: 'DASHED', description: 'Dashed __ __ __', elements: [{ kind: 'dash', length: 12 }, { kind: 'dash', length: -6 }] });
    expect(types[1].description).toBe('dot dash dot');
    expect(types[1].elements.map((element) => (element.kind === 'dash' ? element.length : NaN))).toEqual([0, -3, 9, -3, 0, -3]);
  });

  it('reads a text element: its text, style and settings, kept as a structure', () => {
    const fence = parseLin(own).types[2];
    expect(fence.elements).toHaveLength(4);
    expect(fence.elements[2]).toEqual({
      kind: 'text',
      text: 'x',
      style: 'STANDARD',
      scale: 2.5,
      rotation: { mode: 'relative', angle: 0 },
      x: -1,
      y: -1.25,
    });
  });

  it('reads a shape element: its name, file and settings, with an absolute rotation', () => {
    const marker = parseLin(own).types[3];
    expect(marker.elements[2]).toEqual({ kind: 'shape', shape: 'BOX', file: 'marks.shx', scale: 1, rotation: { mode: 'absolute', angle: 90 }, x: 0, y: 0.5 });
  });

  it('reads upright rotation, and leaves out a setting the file leaves out', () => {
    const { types, errors } = parseLin('*UP,up\nA,5,["a,b",STANDARD,U=0],-5\n');
    expect(errors).toEqual([]);
    expect(types[0].elements[1]).toEqual({ kind: 'text', text: 'a,b', style: 'STANDARD', rotation: { mode: 'upright', angle: 0 } });
  });

  it('reads a description that holds commas, and none', () => {
    const { types } = parseLin('*A,one, two, three\nA,1,-1\n*B\nA,1,-1\n');
    expect(types[0].description).toBe('one, two, three');
    expect(types[1].description).toBe('');
  });

  it('refuses a line type with more than 12 elements, and names it by its line', () => {
    const { types, errors } = parseLin(`*LONG,too long\nA,${Array.from({ length: LIN_MAX_ELEMENTS + 1 }, (_, i) => (i % 2 === 0 ? 1 : -1)).join(',')}\n*OK,fine\nA,1,-1\n`);
    expect(errors).toEqual([{ line: 2, code: 'tooManyElements' }]);
    expect(types.map((type) => type.name)).toEqual(['OK']);
    expect(LIN_MAX_ELEMENTS).toBe(12);
  });

  it('accepts exactly 12', () => {
    const { types, errors } = parseLin(`*TWELVE,ok\nA,${Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? 1 : -1)).join(',')}\n`);
    expect(errors).toEqual([]);
    expect(types[0].elements).toHaveLength(12);
  });

  it('reports a pattern line without a header, an alignment other than A, a number that is none, and a complex element it cannot read', () => {
    const { types, errors } = parseLin('A,1,-1\n*B,b\nB,1,-1\n*C,c\nA,1,x\n*D,d\nA,[BOX,-1]\n*E,e\n*F,f\nA,1,-1\n');
    expect(types.map((type) => type.name)).toEqual(['F']);
    expect(errors).toEqual([
      { line: 1, code: 'noHeader' },
      { line: 3, code: 'badAlignment' },
      { line: 5, code: 'badNumber' },
      { line: 7, code: 'badComplex' },
      { line: 8, code: 'noPattern' },
    ]);
  });

  it('reads CRLF files and ignores trailing comments', () => {
    const { types, errors } = parseLin('*A,a ; not a comment inside a description\r\nA,1,-1 ; a comment\r\n');
    expect(errors).toEqual([]);
    expect(types[0].description).toBe('a ; not a comment inside a description');
    expect(types[0].elements).toHaveLength(2);
  });
});

describe('writeLin', () => {
  it('writes what parseLin reads, whatever the elements', () => {
    const { types } = parseLin(own);
    const again = parseLin(writeLin(types));
    expect(again.errors).toEqual([]);
    expect(again.types).toEqual(types);
  });

  it('writes the file\'s own shape: a header, then the A line', () => {
    const type: LinType = { name: 'DASHED', description: 'Dashed', elements: [{ kind: 'dash', length: 12 }, { kind: 'dash', length: -6 }] };
    expect(writeLin([type])).toBe('*DASHED,Dashed\nA,12,-6\n');
  });

  it('writes a complex element as AutoCAD does', () => {
    const [fence] = parseLin(own).types.slice(2);
    expect(writeLin([fence])).toBe('*FENCE,Fence with crosses -x-x-x-\nA,15,-5,["x",STANDARD,S=2.5,R=0,X=-1,Y=-1.25],-5\n');
  });

  it('refuses to write a line type with more than 12 elements', () => {
    const type: LinType = { name: 'LONG', description: '', elements: Array.from({ length: 13 }, (_, i) => ({ kind: 'dash' as const, length: i % 2 === 0 ? 1 : -1 })) };
    expect(() => writeLin([type])).toThrow();
  });

  it('refuses a text with a quote in it, which the format has no way to hold', () => {
    const type: LinType = { name: 'Q', description: '', elements: [{ kind: 'dash', length: 5 }, { kind: 'text', text: 'a"b', style: 'STANDARD' }, { kind: 'dash', length: -5 }] };
    expect(() => writeLin([type])).toThrow();
  });
});
