import { describe, expect, it, vi } from 'vitest';
import { paddedBox, StyleDrawingHost } from './style-drawing-host';
import type { StyleResult, StyleRow } from './style-protocol';
import type { ViewRequest } from './view.protocol';

/** Styles PRD D5, D23, M3, M14: the page's side of a style drawing, against a worker that answers at once. */
function host(answer: (op: Extract<ViewRequest, { type: 'styles' }>['op']) => StyleResult) {
  const sent: ViewRequest[] = [];
  const said: string[] = [];
  const page = {
    send: (request: ViewRequest) => {
      sent.push(request);
      if (request.type === 'styles') queueMicrotask(() => styles.receive({ seq: request.seq, result: answer(request.op) }));
    },
    setCurrentLayer: vi.fn(),
    zoomToBox: vi.fn(),
    say: (text: string) => said.push(text),
    t: (key: string) => key,
  };
  const styles = new StyleDrawingHost(page);
  return { styles, sent, said, page };
}

const ROW: StyleRow = {
  key: 'Survey$Tree',
  name: 'Tree',
  layer: '2A',
  kind: 'symbol',
  size: 'print',
  display: 'printed',
  rotatable: false,
  north: false,
  hotspots: 1,
  snapPoints: 0,
  shapes: 3,
  invalid: null,
  box: [0, 0, 2, 4],
};

describe('a style drawing\'s host', () => {
  it('is an ordinary drawing until the worker says otherwise, and lists the items when it is a style drawing', async () => {
    const { styles, sent } = host(() => ({ op: 'items', name: 'Survey', rows: [ROW] }));
    expect(styles.isStyleDrawing()).toBe(false);
    styles.opened('Drawing');
    expect(sent).toHaveLength(0);
    styles.opened('StyleDrawing');
    await Promise.resolve();
    await Promise.resolve();
    expect(styles.rows()).toEqual([ROW]);
  });

  it('keeps the Add layer dialog open on a refusal, and resolves when the layer is added', async () => {
    let refused: 'duplicate' | null = 'duplicate';
    const { styles } = host((op) => (op.op === 'addLayer' ? { op: 'addLayer', refused } : { op: 'items', name: 'S', rows: [] }));
    styles.opened('StyleDrawing');
    const asked = styles.askLayer('Tree');
    expect(styles.dialog()?.name).toBe('Tree');
    const settings = { kind: 'symbol', size: 'print', display: 'printed', rotatable: true, north: false } as const;
    await styles.confirmLayer('Tree', settings);
    expect(styles.dialogRefusal()).toBe('duplicate');
    expect(styles.dialog()).not.toBeNull();
    refused = null;
    await styles.confirmLayer('Tree 2', settings);
    expect(await asked).toBeNull();
    expect(styles.dialog()).toBeNull();
  });

  it('resolves cancelled when the dialog is closed', async () => {
    const { styles } = host(() => ({ op: 'items', name: 'S', rows: [] }));
    const asked = styles.askLayer('');
    styles.cancelLayer();
    expect(await asked).toBe('cancelled');
  });

  it('makes a clicked item\'s layer current and zooms to a padded box', () => {
    const { styles, page } = host(() => ({ op: 'items', name: 'S', rows: [] }));
    styles.select(ROW);
    expect(page.setCurrentLayer).toHaveBeenCalledWith('Tree');
    expect(page.zoomToBox).toHaveBeenCalledWith(paddedBox([0, 0, 2, 4]));
    expect(paddedBox([1, 1, 1, 1])).toEqual([0, 0, 2, 2]);
  });

  it('says what an imported file gave', async () => {
    const { styles, said } = host((op) => (op.op === 'importFile' ? { op: 'importFile', added: 3, unreadable: 1, refused: 1, dropped: 2 } : { op: 'items', name: 'S', rows: [] }));
    styles.opened('StyleDrawing');
    await styles.importFile('fences.LIN', '*A\nA,1,-1\n');
    expect(said[0]).toBe('app.styleImportAdded: 3 · app.styleImportSkipped: 2 · app.styleImportDropped: 2');
  });
});
