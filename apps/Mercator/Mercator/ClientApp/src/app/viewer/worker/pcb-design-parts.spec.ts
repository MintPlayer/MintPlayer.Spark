import { readDxf } from '@mintplayer/mercator-cad';
import { importedDesignToDrawing, readEagleDesign } from '@mintplayer/mercator-pcb';
import type { PlaceChoice } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { newDrawingBytes } from '../../repo-files-test-kit';
import type { PcbDesignParts } from '../annotate/annotation.protocol';
import { reopened, surveyHostOver } from '../points/survey-host.testing';
import { pcbAdvancedAnswer } from './pcb-advanced-query';

// What the Parts window reads of the open design (docs/mercator_command_ui_PRD.md D44). The design is an imported one: its components have no
// library id, so one is told from another by its id in the design alone. Before that, every one of them was taken for the first.

const part = (name: string, pads: number) => `<package name="${name}">${Array.from({ length: pads }, (_, at) => `<pad name="${at + 1}" x="${at * 2.54}" y="0" drill="0.9" diameter="1.8"/>`).join('')}</package>`;
const BOARD = `<?xml version="1.0" encoding="utf-8"?>
<eagle version="9.6.2"><drawing>
<grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
<layers><layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/><layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/></layers>
<board><plain></plain>
<libraries><library name="own"><packages>${part('LED5', 2)}${part('HEADER4', 4)}</packages></library></libraries>
<elements>
<element name="D1" library="own" package="LED5" value="" x="20" y="10"/>
<element name="D2" library="own" package="LED5" value="" x="30" y="10"/>
<element name="J1" library="own" package="HEADER4" value="" x="40" y="10"/>
</elements>
<signals></signals>
</board></drawing></eagle>`;

async function opened() {
  const { design, error } = readEagleDesign('', BOARD, 'Test');
  expect(error).toBe('');
  return reopened(surveyHostOver(importedDesignToDrawing(readDxf(newDrawingBytes()).document, design)).host);
}

describe('the open design\'s parts', () => {
  it('are its components, each with how many the design has, whatever their library id', async () => {
    const { components } = (await pcbAdvancedAnswer(await opened(), null, { q: 'parts' })) as PcbDesignParts;
    expect(components.map(({ uses }) => uses).sort()).toEqual([1, 2]);
    expect(new Set(components.map(({ component }) => component)).size).toBe(2);
  });

  it('are placed again by their id in the design: each is itself, with its own footprint', async () => {
    const host = await opened();
    const { components } = (await pcbAdvancedAnswer(host, null, { q: 'parts' })) as PcbDesignParts;
    const outlines: number[] = [];
    for (const { component } of components) {
      const choice = (await pcbAdvancedAnswer(host, null, { q: 'componentChoice', component })) as PlaceChoice;
      expect(choice.component).toBe(component);
      expect(choice.source).toBeUndefined();
      outlines.push(choice.footprintOutline?.length ?? 0);
    }
    expect(outlines[0]).not.toBe(outlines[1]);
    expect(await pcbAdvancedAnswer(host, null, { q: 'componentChoice', component: 9999 })).toBeNull();
  });
});
