import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDxf, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { isRefusal, newSheetPlan, pageSetup, pageSetupOf, pageSetupPlan, paperSides, paperSpec, sheetByName, type PaperSpec } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PAPER_FORM, OWN_SIZE, ownPaperLabel, paperAnswer, paperFormOf, setupChanges } from './paper-form';

// The paper part of the sheet forms (annotation PRD D10): the long sheet, the refused length, and a page setup that starts from the sheet.

const fresh = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', '..', '..', '..', '..', '..', '..', 'libs', 'mercator', 'cad', 'templates', 'new-drawing.dxf')))).document;

const must = (result: Command | { refused: string }): Command => {
  if (isRefusal(result)) throw new Error(`refused: ${result.refused}`);
  return result;
};

const paperOf = (answer: ReturnType<typeof paperAnswer>): PaperSpec => {
  if ('refused' in answer) throw new Error(`refused: ${answer.refused}`);
  return answer.paper;
};

describe('the long sheet (D10)', () => {
  it('makes a road of 600 m at 1:250 an A1-high sheet 2.6 m long, named as a user paper', () => {
    // 600 m at 1:250 is 2.4 m on paper; with the margins a length of 2600 mm.
    const paper = paperOf(paperAnswer({ size: 'A1', length: '2600', landscape: true }, null));
    expect(paper).toMatchObject({ size: 'A1', length: 2600, landscape: true });
    expect(paperSides(paper)).toEqual([2600, 594]);
    const document = fresh();
    must(newSheetPlan(document, 'Road', pageSetup({ paper })));
    const layout = sheetByName(document, 'Road')!;
    expect(layout.paperSize).toBe('User_(594.00_x_2600.00_MM)');
    expect([layout.paperWidth, layout.paperHeight]).toEqual([594, 2600]);
    // The setup form reads it again as an A1 with its length.
    expect(paperFormOf(pageSetupOf(layout).paper)).toEqual({ size: 'A1', length: '2600', landscape: true });
  });

  it('keeps the ISO name when the length is empty or the paper\'s own', () => {
    for (const length of ['', '  ', '841']) {
      const paper = paperOf(paperAnswer({ size: 'A1', length, landscape: true }, null));
      expect(paper.length).toBeNull();
      const document = fresh();
      must(newSheetPlan(document, 'Plan', pageSetup({ paper })));
      expect(sheetByName(document, 'Plan')!.paperSize).toBe('ISO_A1_(594.00_x_841.00_MM)');
    }
  });

  it('takes a decimal comma, as a surveyor types it', () => {
    expect(paperOf(paperAnswer({ size: 'A2', length: '1200,5', landscape: false }, null)).length).toBe(1200.5);
  });

  it('refuses a length that is not a number, one that is not positive, and one shorter than the paper', () => {
    expect(paperAnswer({ size: 'A1', length: 'long', landscape: true }, null)).toEqual({ refused: 'number' });
    expect(paperAnswer({ size: 'A1', length: '-5', landscape: true }, null)).toEqual({ refused: 'number' });
    expect(paperAnswer({ size: 'A1', length: '0', landscape: true }, null)).toEqual({ refused: 'number' });
    expect(paperAnswer({ size: 'A1', length: '700', landscape: true }, null)).toEqual({ refused: 'short', least: 841 });
  });
});

describe('the setup form starts from the sheet (D10)', () => {
  const sheetOf = (name: string, paper: PaperSpec): { document: CadDocument; setup: ReturnType<typeof pageSetupOf> } => {
    const document = fresh();
    must(newSheetPlan(document, name, pageSetup({ paper })));
    return { document, setup: pageSetupOf(sheetByName(document, name)!) };
  };

  it('shows an A1 sheet\'s own paper, and OK pressed unchanged changes nothing', () => {
    const { document, setup } = sheetOf('Big', paperSpec({ size: 'A1', landscape: true }));
    const form = paperFormOf(setup.paper);
    expect(form).toEqual({ size: 'A1', length: '', landscape: true });
    expect(form).not.toEqual(DEFAULT_PAPER_FORM);
    const changes = setupChanges(form, form, null);
    expect(changes).toEqual({});
    const command = must(pageSetupPlan(document, 'Big', changes as never));
    expect(command.operations).toHaveLength(0);
    expect(sheetByName(document, 'Big')!.paperSize).toBe('ISO_A1_(594.00_x_841.00_MM)');
  });

  it('shows a long sheet\'s length, and changes it when the user does', () => {
    const { document, setup } = sheetOf('Road', paperSpec({ size: 'A1', length: 2600, landscape: true }));
    const form = paperFormOf(setup.paper);
    expect(form).toEqual({ size: 'A1', length: '2600', landscape: true });
    expect(setupChanges(form, form, null)).toEqual({});
    const changes = setupChanges({ ...form, length: '3000' }, form, null);
    must(pageSetupPlan(document, 'Road', changes as never));
    expect(paperSides(pageSetupOf(sheetByName(document, 'Road')!).paper)).toEqual([3000, 594]);
  });

  it('follows another sheet when it is picked', () => {
    const document = fresh();
    must(newSheetPlan(document, 'Small', pageSetup({ paper: paperSpec({ size: 'A4', landscape: false }) })));
    must(newSheetPlan(document, 'Big', pageSetup({ paper: paperSpec({ size: 'A1', landscape: true }) })));
    const forms = Object.fromEntries(['Small', 'Big'].map((name) => [name, paperFormOf(pageSetupOf(sheetByName(document, name)!).paper)]));
    expect(forms['Small']).toEqual({ size: 'A4', length: '', landscape: false });
    expect(forms['Big']).toEqual({ size: 'A1', length: '', landscape: true });
  });

  it('shows a size the list does not know as itself, and keeps it unless the user changes it', () => {
    // A sheet of another program: 500 by 700 mm, no A size.
    const { document, setup } = sheetOf('Other', paperSpec({ size: null, width: 500, height: 700, landscape: true }));
    const form = paperFormOf(setup.paper);
    expect(form.size).toBe(OWN_SIZE);
    expect(ownPaperLabel(setup.paper)).toBe('700 x 500 mm');
    expect(setupChanges(form, form, setup.paper)).toEqual({});
    const turned = setupChanges({ ...form, landscape: false }, form, setup.paper);
    must(pageSetupPlan(document, 'Other', turned as never));
    expect(paperSides(pageSetupOf(sheetByName(document, 'Other')!).paper)).toEqual([500, 700]);
    // Choosing an A size instead replaces it.
    const chosen = setupChanges({ size: 'A3', length: '', landscape: true }, form, setup.paper);
    expect(chosen).toMatchObject({ paper: { size: 'A3', length: null } });
  });
});
