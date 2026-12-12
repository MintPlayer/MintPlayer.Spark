import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SPARK_AUTH_STATE } from '@mintplayer/ng-spark';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DisplayPreferencesService, lineWeightsOf } from './display-preferences.service';

class FakeChannel {
  static readonly all: FakeChannel[] = [];
  onmessage: ((event: unknown) => void) | null = null;
  readonly posted: unknown[] = [];
  constructor(readonly name: string) {
    FakeChannel.all.push(this);
  }
  postMessage(message: unknown): void {
    this.posted.push(message);
  }
}

describe('lineWeightsOf', () => {
  it('takes a known display and falls back to "as printed" for anything else', () => {
    expect(lineWeightsOf({ lineWeightDisplay: 'fixed' })).toBe('fixed');
    expect(lineWeightsOf({ lineWeightDisplay: 'off' })).toBe('off');
    expect(lineWeightsOf({ lineWeightDisplay: 'thick' })).toBe('printed');
    expect(lineWeightsOf({})).toBe('printed');
    expect(lineWeightsOf(null)).toBe('printed');
  });
});

describe('DisplayPreferencesService', () => {
  const auth = signal<unknown>({ isAuthenticated: false });
  let stored: Record<string, string> = { lineWeightDisplay: 'off' };
  const http = {
    get: vi.fn(() => of(stored)),
    put: vi.fn((_url: string, body: Record<string, string>) => {
      stored = { ...stored, ...body };
      return of(stored);
    }),
  };

  const create = (): DisplayPreferencesService => {
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: SPARK_AUTH_STATE, useValue: auth },
      ],
    });
    const service = TestBed.inject(DisplayPreferencesService);
    TestBed.tick();
    return service;
  };
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  beforeEach(() => {
    FakeChannel.all.length = 0;
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    auth.set({ isAuthenticated: false });
    stored = { lineWeightDisplay: 'off' };
    http.get.mockClear();
    http.put.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows a visitor the weights as printed and never asks the server', async () => {
    const service = create();
    await settled();
    expect(http.get).not.toHaveBeenCalled();
    expect(service.lineWeights()).toBe('printed');
  });

  it('loads a signed-in user\'s choice, and keeps the default when the load fails', async () => {
    auth.set({ isAuthenticated: true });
    const service = create();
    await settled();
    expect(service.lineWeights()).toBe('off');
    http.get.mockReturnValueOnce(throwError(() => new Error('500')));
    await service.reload();
    expect(service.lineWeights()).toBe('printed');
  });

  it('saves a choice, takes what the server stored, and tells the other tabs', async () => {
    auth.set({ isAuthenticated: true });
    const service = create();
    await settled();
    await service.saveLineWeights('fixed');
    expect(http.put).toHaveBeenCalledWith('/api/mercator/settings', { lineWeightDisplay: 'fixed' });
    expect(service.lineWeights()).toBe('fixed');
    expect(FakeChannel.all.find((c) => c.name === 'mercator-display')?.posted).toEqual(['saved']);
  });

  it('keeps the length and angle units, metres and gon until chosen, and saves each alone', async () => {
    auth.set({ isAuthenticated: true });
    const service = create();
    await settled();
    expect(service.lengthUnit()).toBe('m');
    expect(service.angleUnit()).toBe('gon');
    stored = { lineWeightDisplay: 'off', lengthUnit: 'ft', angleUnit: 'deg' };
    await service.reload();
    expect(service.lengthUnit()).toBe('ft');
    expect(service.angleUnit()).toBe('deg');
    await service.setLengthUnit('mm');
    expect(http.put).toHaveBeenCalledWith('/api/mercator/settings', { lengthUnit: 'mm' });
    await service.setAngleUnit('dms');
    expect(http.put).toHaveBeenLastCalledWith('/api/mercator/settings', { angleUnit: 'dms' });
  });
});
