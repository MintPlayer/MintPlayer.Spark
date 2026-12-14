import { TestBed } from '@angular/core/testing';
import { type StylePicture } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { StylePictureComponent } from './style-picture.component';

const picture: StylePicture = {
  kind: 'symbol',
  shapes: [{ draft: { kind: 'line', from: [0, 0], to: [4, 4] }, color: 0xff0000, filled: false }],
  points: [[0, 0]],
};

/** The picture a symbol row shows (docs/mercator_library_update_PRD.md D18). */
describe('StylePictureComponent', () => {
  const make = async (inputs: Record<string, unknown>) => {
    const fixture = TestBed.createComponent(StylePictureComponent);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  };

  it('draws the shape and the insertion point, and takes a shape\'s own colour', async () => {
    const element = await make({ picture, label: 'Tree' });
    expect(element.querySelectorAll('svg')).toHaveLength(1);
    expect(element.querySelectorAll('path:not(.mark)')).toHaveLength(1);
    expect(element.querySelectorAll('path.mark')).toHaveLength(1);
    expect(element.querySelector<SVGPathElement>('path:not(.mark)')!.style.color).toBe('rgb(255, 0, 0)');
    expect(element.getAttribute('role')).toBe('img');
    expect(element.getAttribute('aria-label')).toBe('Tree');
  });

  it('is hidden from a reader without a label, and draws nothing for no picture', async () => {
    const element = await make({ picture });
    expect(element.getAttribute('role')).toBeNull();
    expect(element.getAttribute('aria-hidden')).toBe('true');
    expect((await make({ picture: null })).querySelector('svg')).toBeNull();
  });
});
