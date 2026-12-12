import { DestroyRef, inject, signal, type Signal } from '@angular/core';

/**
 * Whether the main pointer is a finger, following a change (a tablet's keyboard with a touchpad). Call it in an injection
 * context; the listener goes with the component.
 */
export function mainPointerIsFinger(): Signal<boolean> {
  const finger = signal(false);
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return finger.asReadonly();
  const fine = window.matchMedia('(pointer: fine)');
  const update = (): void => finger.set(!fine.matches);
  update();
  fine.addEventListener('change', update);
  inject(DestroyRef).onDestroy(() => fine.removeEventListener('change', update));
  return finger.asReadonly();
}
