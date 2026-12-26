import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { stripBox, stripOf, type BoxCut } from '@mintplayer/mercator-view3d';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SceneSection } from '../images/image-setup';
import { keptCut } from './scene-cuts';
import { STRIP_DRAWER, type StripDrawer } from './strip-drawer';
import { StripToolsComponent } from './strip-tools.component';

// The drawing of a strip of a point cloud, as buttons (docs/mercator_3d_views_PRD.md D43, D44).

const box = stripBox({ from: [0, 0], to: [4000, 0], front: 30, back: 30, low: 0, high: 3000 });
const elsewhere = stripBox({ from: [0, 500], to: [4000, 500], front: 30, back: 30, low: 0, high: 3000 });
const section: SceneSection = { id: 's1', name: 'A', board: null, drawing: true, cut: keptCut(box) };

describe('StripToolsComponent', () => {
  let fixture: ComponentFixture<StripToolsComponent>;
  let answer: (box: BoxCut | null) => void;
  const busy = signal<{ section: string; part: number } | null>(null);
  const error = signal<string | null>(null);
  const drawer = { busy, error, drawingOf: vi.fn(), make: vi.fn(), along: vi.fn(), stop: vi.fn() };
  const turned = vi.fn();

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const find = <T extends HTMLElement>(mark: string): T | null => (fixture.nativeElement as HTMLElement).querySelector<T>(`[data-${mark}]`);

  beforeEach(async () => {
    vi.resetAllMocks();
    busy.set(null);
    error.set(null);
    drawer.drawingOf.mockReturnValue(null);
    drawer.along.mockReturnValue(new Promise<BoxCut | null>((resolve) => (answer = resolve)));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: STRIP_DRAWER, useValue: drawer as unknown as StripDrawer },
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } },
      ],
    });
    fixture = TestBed.createComponent(StripToolsComponent);
    fixture.componentRef.setInput('strip', { ...stripOf(box), level: false });
    fixture.componentRef.setInput('keep', () => section);
    fixture.componentInstance.turned.subscribe(turned);
    await settle();
  });

  it('keeps the strip as a section, and makes the drawing of that', () => {
    find('strip-draw')!.click();
    expect(drawer.make).toHaveBeenCalledWith(section, expect.objectContaining({ level: false }));
  });

  it('gives the strip that was turned to the wall', async () => {
    find('strip-along')!.click();
    expect(drawer.along).toHaveBeenCalledWith(box);
    answer(elsewhere);
    await settle();
    expect(turned).toHaveBeenCalledExactlyOnceWith(elsewhere);
  });

  it('leaves a strip alone that was moved meanwhile, or that has no wall', async () => {
    find('strip-along')!.click();
    fixture.componentRef.setInput('strip', { ...stripOf(elsewhere), level: false });
    answer(box);
    await settle();
    drawer.along.mockResolvedValue(null);
    find('strip-along')!.click();
    await settle();
    expect(turned).not.toHaveBeenCalled();
  });

  it('turns no floor plan', async () => {
    fixture.componentRef.setInput('strip', { ...stripOf(box), level: true });
    await settle();
    expect(find('strip-along')).toBeNull();
    expect(find('strip-draw')).not.toBeNull();
  });

  it('opens the drawing that was made, says when the strip moved since, and shows how far it is', async () => {
    drawer.drawingOf.mockReturnValue({ link: ['/d', 'x'], outdated: true });
    fixture.componentRef.setInput('section', section);
    await settle();
    expect(find('strip-open')!.getAttribute('href')).toBe('/d/x');
    expect(find('strip-outdated')).not.toBeNull();
    busy.set({ section: 's1', part: 0.42 });
    await settle();
    expect(find('strip-busy')!.textContent).toContain('42 %');
    find('strip-stop')!.click();
    expect(drawer.stop).toHaveBeenCalledOnce();
    // Another section's work: this one's buttons wait.
    busy.set({ section: 's2', part: 0.42 });
    await settle();
    expect(find<HTMLButtonElement>('strip-draw')!.disabled).toBe(true);
  });
});
