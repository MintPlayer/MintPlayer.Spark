import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { HeightChoice } from '@mintplayer/mercator-snap';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HeightChoiceComponent } from './height-choice.component';

/** The list of heights at a click where points lie above each other (docs/mercator_leftovers_PRD.md D28). */
describe('HeightChoiceComponent', () => {
  const choice: HeightChoice = {
    point: [4, 0],
    heights: [
      { height: 20, id: 'A', number: '101', code: 'BOOM' },
      { height: 30.25, id: 'B' },
    ],
    link: true,
  };

  const mount = async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }],
    });
    const fixture = TestBed.createComponent(HeightChoiceComponent);
    document.body.append(fixture.nativeElement);
    fixture.componentRef.setInput('choice', choice);
    fixture.componentRef.setInput('x', 40);
    fixture.componentRef.setInput('y', 60);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  };
  // The list is in an overlay, outside the component.
  const items = () => [...document.querySelectorAll<HTMLElement>('[data-height-choice]')];

  beforeEach(() => TestBed.resetTestingModule());
  afterEach(() => document.querySelectorAll('[data-viewer-height-choice]').forEach((e) => e.remove()));

  it('opens by itself at the click, with each height and which survey point it is of', async () => {
    const fixture = await mount();
    const root = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[data-viewer-height-choice]')!;
    expect([root.style.left, root.style.top]).toEqual(['40px', '60px']);
    expect(items().map((item) => item.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['20.000 101 BOOM', '30.250']);
  });

  it('says which one was chosen', async () => {
    const fixture = await mount();
    const chosen: number[] = [];
    fixture.componentInstance.chosen.subscribe((index) => chosen.push(index));
    const item = items()[1];
    (item.querySelector<HTMLElement>('[role=menuitem]') ?? item).click();
    expect(chosen).toEqual([1]);
  });
});
