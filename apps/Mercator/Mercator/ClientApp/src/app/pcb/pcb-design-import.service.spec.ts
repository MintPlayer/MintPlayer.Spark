import { TestBed } from '@angular/core/testing';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingUploadService } from '../import/drawing-upload.service';
import { PcbDesignImportService } from './pcb-design-import.service';

// "Import a design…" (docs/mercator_pcb_PRD.md §5.11 I6): which files it reads, the design's name, what it reports, and that a file it
// cannot read makes nothing. The design drawing itself is `importedDesignToDrawing`'s, tested in the pcb library.

/** An EAGLE board of our own: a 40 × 30 mm edge and one 0603 resistor on the net IN. */
const BOARD = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="9.6.2">
<drawing>
<layers>
<layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
<layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
<layer number="20" name="Dimension" color="24" fill="1" visible="yes" active="yes"/>
</layers>
<board>
<plain>
<wire x1="0" y1="0" x2="40" y2="0" width="0" layer="20"/>
<wire x1="40" y1="0" x2="40" y2="30" width="0" layer="20"/>
<wire x1="40" y1="30" x2="0" y2="30" width="0" layer="20"/>
<wire x1="0" y1="30" x2="0" y2="0" width="0" layer="20"/>
</plain>
<libraries>
<library name="own">
<packages>
<package name="R0603">
<smd name="1" x="-0.75" y="0" dx="0.9" dy="0.95" layer="1"/>
<smd name="2" x="0.75" y="0" dx="0.9" dy="0.95" layer="1"/>
</package>
</packages>
</library>
</libraries>
<elements>
<element name="R1" library="own" package="R0603" value="10k" x="20" y="15"/>
</elements>
<signals>
<signal name="IN">
<contactref element="R1" pad="1"/>
<wire x1="19.25" y1="15" x2="10" y2="15" width="0.25" layer="1"/>
</signal>
</signals>
</board>
</drawing>
</eagle>
`;

/** EasyEDA Standard's source, written by hand from its published format (no file of EasyEDA's is in the repository): 10 mil units, y down. */
const easyeda = (docType: string, shape: string[], para: Record<string, string> = {}) =>
  JSON.stringify({ editorVersion: '6.5.0', docType, head: { docType, c_para: para, x: 4000, y: 3000 }, canvas: 'CA~1000~1000~#FFFFFF~yes~#CCCCCC~10~1000~1000~line~10~pixel~5~400~300', shape });

/** A board: a 10 × 10 edge and one 0603 resistor, R1, its pad 1 on NET1. */
const EASYEDA_BOARD = easyeda('3', [
  'TRACK~1~10~~4000 3000 4100 3000 4100 3100 4000 3100 4000 3000~g1~0',
  'LIB~4030~3010~package`R0603`~0~~g6~0#@$PAD~RECT~4030~3010~10~12~1~NET1~1~0~~0~g7~0~~Y~0#@$PAD~RECT~4050~3010~10~12~1~~2~0~~0~g8~0~~Y~0' +
    '#@$TEXT~P~4040~2995~0.6~0~~3~~4.5~R1~M 0 0~~g10~0',
]);

/** A footprint of two pads. */
const EASYEDA_FOOTPRINT = easyeda('4', ['PAD~RECT~3990~3000~10~12~1~~1~0~~0~gge1~0~~Y~0', 'PAD~RECT~4010~3000~10~12~1~~2~0~~0~gge2~0~~Y~0'], { package: 'R0603', pre: 'R?' });

describe('PcbDesignImportService', () => {
  let makePcbDesign: ReturnType<typeof vi.fn>;
  let service: PcbDesignImportService;

  beforeEach(() => {
    TestBed.resetTestingModule();
    makePcbDesign = vi.fn(async (name: string) => ({ key: 'd1', name }));
    TestBed.configureTestingModule({
      providers: [
        { provide: DrawingUploadService, useValue: { makePcbDesign } },
        { provide: SparkLanguageService, useValue: { t: (key: string) => key } },
      ],
    });
    service = TestBed.inject(PcbDesignImportService);
  });

  it('makes a design of an EAGLE board alone, named after the file, and names a file it does not read', async () => {
    const made = await service.importDesign([new File([BOARD], 'Divider.brd'), new File(['hello'], 'notes.txt')]);

    expect(made).toEqual({ key: 'd1', name: 'Divider', skipped: ['app.pcbDesignImportNotRead'] });
    expect(makePcbDesign).toHaveBeenCalledTimes(1);
    expect(makePcbDesign.mock.calls[0][0]).toBe('Divider');
    expect(typeof makePcbDesign.mock.calls[0][1]).toBe('function');
  });

  it('refuses files that hold no design, and makes nothing', async () => {
    await expect(service.importDesign([new File(['hello'], 'notes.txt')])).rejects.toThrow('app.pcbDesignImportNone');
    expect(makePcbDesign).not.toHaveBeenCalled();
  });

  it("refuses a board EAGLE 5 wrote, with the reader's reason, and makes nothing", async () => {
    await expect(service.importDesign([new File(['\u0010\u0080\u0000\u0000binary'], 'Old.brd')])).rejects.toThrow('binary EAGLE file');
    expect(makePcbDesign).not.toHaveBeenCalled();
  });

  it("makes a design of an EasyEDA board, by what the file says it is, and sends a part's file to the parts import (§5.11 I4)", async () => {
    const made = await service.importDesign([new File([EASYEDA_FOOTPRINT], 'R0603.json'), new File([EASYEDA_BOARD], 'Divider.json')]);

    expect(made).toEqual({ key: 'd1', name: 'Divider', skipped: ['app.pcbDesignImportPart'] });
    expect(makePcbDesign.mock.calls[0][0]).toBe('Divider');
  });

  it("takes EAGLE's files over EasyEDA's in one import, and names the EasyEDA file it left", async () => {
    const made = await service.importDesign([new File([EASYEDA_BOARD], 'Other.json'), new File([BOARD], 'Divider.brd')]);

    expect(made).toEqual({ key: 'd1', name: 'Divider', skipped: ['app.pcbDesignImportNotRead'] });
  });

  it("names EasyEDA Pro's .epro as not read, and a JSON that is not EasyEDA's", async () => {
    await expect(service.importDesign([new File(['PK'], 'board.epro'), new File(['{"a":1}'], 'other.json')])).rejects.toThrow('app.pcbDesignImportNone');
    expect(makePcbDesign).not.toHaveBeenCalled();
    const made = await service.importDesign([new File(['PK'], 'board.epro'), new File([EASYEDA_BOARD], 'Divider.json')]);
    expect(made.skipped).toEqual(['app.pcbDesignImportEpro']);
  });
});
