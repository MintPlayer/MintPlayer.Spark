import { emptyNotes } from '@mintplayer/mercator-plot';
import { describe, expect, it } from 'vitest';
import { fill, hasWarnings, noteLines } from './plot-notes';

describe('the notes of a plot', () => {
  it('says nothing for a plot that left nothing out', () => {
    expect(noteLines(emptyNotes())).toEqual([]);
    expect(hasWarnings(emptyNotes())).toBe(false);
  });

  it('turns every kind of note into a line, with what a surveyor must read first', () => {
    const notes = emptyNotes();
    notes.replacedFonts = [
      { asked: 'Verdana', used: 'Liberation Sans', sameWidths: false },
      { asked: 'Arial', used: 'Liberation Sans', sameWidths: true },
    ];
    notes.fontsNotEmbedded = ['Fancy', 'Fancy'];
    notes.missingImages = ['aerial.tif', 'aerial.tif'];
    notes.missingUnderlays = ['cadastre.pdf'];
    notes.missingReferences = ['XREF-1'];
    notes.viewsWithoutScale = [
      { layout: 'Plan', index: 0 },
      { layout: 'Plan', index: 2 },
    ];
    notes.skipped = { notPlotted: 12, invisible: 3, viewportsOff: 1, viewportFrames: 0 };
    notes.unsupported = ['underlay-in-svg', 'something-new'];
    const lines = noteLines(notes);
    expect(lines.map((l) => l.key)).toEqual([
      'app.plotNoteImageMissing',
      'app.plotNoteUnderlayMissing',
      'app.plotNoteReferenceMissing',
      'app.plotNoteNotPlotted',
      'app.plotNoteInvisible',
      'app.plotNoteViewsOff',
      'app.plotNoteViewNoScale',
      'app.plotNoteFontReplacedWidths',
      'app.plotNoteFontReplaced',
      'app.plotNoteFontNotEmbedded',
      'app.plotNoteUnsupportedUnderlaySvg',
      'app.plotNoteUnsupportedOther',
    ]);
    // A missing picture appears once, however often the drawing asks for it; the shapes are counted.
    expect(lines[0].params).toEqual(['aerial.tif']);
    expect(lines.find((l) => l.key === 'app.plotNoteNotPlotted')?.params).toEqual(['12']);
    expect(lines.find((l) => l.key === 'app.plotNoteViewNoScale')?.params).toEqual(['2', 'Plan']);
    expect(lines.find((l) => l.key === 'app.plotNoteUnsupportedOther')?.params).toEqual(['something-new']);
    expect(hasWarnings(notes)).toBe(true);
  });

  it('puts the words into a text', () => {
    expect(fill('{0} of {1}, {0}', ['a', 'b'])).toBe('a of b, a');
  });
});
