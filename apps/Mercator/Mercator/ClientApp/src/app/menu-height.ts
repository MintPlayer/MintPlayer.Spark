import { DestroyRef, inject, signal, type Signal } from '@angular/core';

/** What a menu leaves of the viewport's height, in CSS pixels: 6rem, for the bar above it and a margin below. */
const MENU_MARGIN = 96;
/** A menu is never shorter than this, so it still shows a few items on a phone held sideways. */
const MENU_MIN = 160;

/**
 * The greatest height of the toolbar's menus, in CSS pixels (§5.53): the viewport's height less 6rem, following a
 * resize. `bs-dropdown-menu` scrolls past its `maxHeight`; without one, a long menu runs off a phone's screen. Call it
 * in an injection context; the listener goes with the component.
 */
export function menuHeight(): Signal<number> {
  const height = signal(MENU_MIN);
  if (typeof window === 'undefined') return height.asReadonly();
  const update = (): void => height.set(Math.max(MENU_MIN, window.innerHeight - MENU_MARGIN));
  update();
  window.addEventListener('resize', update);
  inject(DestroyRef).onDestroy(() => window.removeEventListener('resize', update));
  return height.asReadonly();
}
