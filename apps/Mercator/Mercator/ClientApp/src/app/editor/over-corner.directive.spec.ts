import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OverCornerDirective } from './over-corner.directive';

@Component({
  template: `<div class="message" [appOverCorner]="under()"></div>`,
  imports: [OverCornerDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class HostComponent {
  readonly under = signal<HTMLElement | null>(null);
}

describe('OverCornerDirective (library update PRD D22)', () => {
  let resized: (() => void)[];
  let message: HTMLElement;
  let height: number;

  /** An element at a place on the page; jsdom lays nothing out. */
  const at = (left: number, top: number, width: number): HTMLElement => {
    const element = document.createElement('div');
    element.getBoundingClientRect = () => new DOMRect(left, top, width, 500);
    return element;
  };

  const show = (under: HTMLElement) => {
    const fixture = TestBed.createComponent(HostComponent);
    message = fixture.nativeElement.querySelector('.message');
    Object.defineProperty(message, 'offsetHeight', { get: () => height });
    // 8 px of margin.
    message.getBoundingClientRect = () => new DOMRect(0, parseFloat(message.style.top) + 8, 300, height);
    fixture.componentInstance.under.set(under);
    fixture.detectChanges();
    return fixture;
  };

  beforeEach(() => {
    resized = [];
    height = 60;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly call: () => void) {
          resized.push(call);
        }
        observe() {}
        disconnect() {
          resized = resized.filter((call) => call !== this.call);
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('stands at the corner, knows the width there, and tells what it covers', () => {
    const under = at(240, 110, 900);
    show(under);
    expect([message.style.left, message.style.top]).toEqual(['240px', '110px']);
    expect(message.style.getPropertyValue('--under-width')).toBe('900px');
    expect(under.style.getPropertyValue('--covered-top')).toBe('68px');
  });

  it('covers nothing while it is empty, its margin neither', () => {
    const under = at(240, 110, 900);
    height = 0;
    show(under);
    expect(under.style.getPropertyValue('--covered-top')).toBe('0px');
    height = 60;
    resized.forEach((call) => call());
    expect(under.style.getPropertyValue('--covered-top')).toBe('68px');
  });

  it('goes along to another element, and leaves the first as it was', () => {
    const first = at(240, 110, 900);
    const second = at(700, 110, 400);
    const fixture = show(first);
    fixture.componentInstance.under.set(second);
    fixture.detectChanges();
    expect(message.style.left).toBe('700px');
    expect(first.style.getPropertyValue('--covered-top')).toBe('');
    expect(resized).toHaveLength(1);
    fixture.destroy();
    expect(second.style.getPropertyValue('--covered-top')).toBe('');
    expect(resized).toHaveLength(0);
  });
});
