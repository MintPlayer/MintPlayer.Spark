import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandStripFlash, FLASH_MS } from './command-strip-flash';

/** D11, docs/mercator_shortcuts_PRD.md §4.8: a message opens the hidden strip briefly. */
describe('CommandStripFlash', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is closed until a message arrives, opens for it and hides about 4 s later', () => {
    const flash = new CommandStripFlash();
    expect(flash.open()).toBe(false);
    flash.message();
    expect(flash.open()).toBe(true);
    vi.advanceTimersByTime(FLASH_MS - 1);
    expect(flash.open()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(flash.open()).toBe(false);
  });

  it('resets its one timer on each message of a burst', () => {
    const flash = new CommandStripFlash();
    flash.message();
    vi.advanceTimersByTime(FLASH_MS - 100);
    flash.message();
    vi.advanceTimersByTime(FLASH_MS - 100);
    expect(flash.open()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(100);
    expect(flash.open()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stays open while held, and starts the timer again when the hold ends', () => {
    const flash = new CommandStripFlash();
    flash.message();
    flash.hold(true);
    vi.advanceTimersByTime(FLASH_MS * 3);
    expect(flash.open()).toBe(true);
    flash.message();
    vi.advanceTimersByTime(FLASH_MS * 3);
    expect(flash.open()).toBe(true);
    flash.hold(false);
    vi.advanceTimersByTime(FLASH_MS - 1);
    expect(flash.open()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(flash.open()).toBe(false);
  });

  it('starts no timer when a hold ends and no flash is open', () => {
    const flash = new CommandStripFlash();
    flash.hold(true);
    flash.hold(false);
    expect(flash.open()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancel closes it and drops the timer', () => {
    const flash = new CommandStripFlash();
    flash.message();
    flash.cancel();
    expect(flash.open()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('dispose drops the timer', () => {
    const flash = new CommandStripFlash();
    flash.message();
    flash.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
