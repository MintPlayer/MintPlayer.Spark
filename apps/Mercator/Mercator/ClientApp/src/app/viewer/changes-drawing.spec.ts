import { describe, expect, it } from 'vitest';
import { changesDrawing } from './changes-drawing';
import type { ViewRequest } from './view.protocol';

// Which requests make the page read "unsaved" the moment they go: the commands, not the reads, a copy or a paste's outlines that follow
// the cursor, nor the frames of an animation the timeline plays.

describe('changesDrawing', () => {
  const request = (value: object): ViewRequest => value as ViewRequest;

  it('says a command changes the drawing', () => {
    for (const type of ['draw', 'modify', 'undo', 'redo', 'pasteShapes', 'plane', 'viewEdit']) expect(changesDrawing(request({ type })), type).toBe(true);
  });

  it('says a read, a copy and the outlines of a paste change nothing', () => {
    for (const type of ['grips', 'properties', 'findPoints', 'copyShapes', 'pastePreview', 'viewports', 'save']) expect(changesDrawing(request({ type })), type).toBe(false);
  });

  it('says an animation changes the drawing by its clips and keys, not by the frame the timeline shows', () => {
    expect(changesDrawing(request({ type: 'animation', op: { kind: 'keys', change: {} } }))).toBe(true);
    expect(changesDrawing(request({ type: 'animation', op: { kind: 'clip', change: {} } }))).toBe(true);
    expect(changesDrawing(request({ type: 'animation', op: { kind: 'frame', time: 1 } }))).toBe(false);
    expect(changesDrawing(request({ type: 'animation', op: { kind: 'open', clip: null } }))).toBe(false);
  });
});
