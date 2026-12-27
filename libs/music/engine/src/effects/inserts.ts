import type { TrackEffects } from '@mintplayer/music-model';
import type { StereoOutput } from '../instrument';
import type { EngineTrack } from '../protocol';
import { ChorusUnit } from './chorus';
import { DistortionUnit } from './distortion';
import type { IInsert } from './effect';
import { PhaserUnit } from './phaser';

/** The effects that a track's sound goes through, one after the other, behind its compressor and before the mixer. */
export type TrackInserts = Pick<TrackEffects, 'distortion' | 'chorus' | 'phaser'>;

type Unit<K extends keyof TrackInserts> = IInsert<NonNullable<TrackInserts[K]>>;
const UNITS: { readonly [K in keyof TrackInserts]: new (sampleRate: number) => Unit<K> } = { distortion: DistortionUnit, chorus: ChorusUnit, phaser: PhaserUnit };
/** As on a guitarist's floor: what makes new tones goes before what moves them. */
const ORDER = ['distortion', 'chorus', 'phaser'] as const;

type Chain = { [K in keyof TrackInserts]: Unit<K> | null };

export class Inserts {
  private chains = new Map<number, Chain>();

  constructor(private readonly sampleRate: number) {}

  setTracks(tracks: readonly EngineTrack[]): void {
    const before = this.chains;
    this.chains = new Map();
    for (const { output, inserts } of tracks) {
      if (ORDER.every((what) => inserts[what] === null)) continue;
      // Turning a knob while it plays goes on with the sound that is in it.
      const chain = before.get(output) ?? { distortion: null, chorus: null, phaser: null };
      for (const what of ORDER) this.fit(chain, what, inserts);
      this.chains.set(output, chain);
    }
  }

  private fit<K extends keyof TrackInserts>(chain: Chain, what: K, { [what]: settings }: TrackInserts): void {
    const unit: Unit<K> | null = settings === null ? null : (chain[what] ?? new UNITS[what](this.sampleRate));
    if (settings !== null) unit?.set(settings);
    (chain as Record<K, Unit<K> | null>)[what] = unit;
  }

  process(outputs: readonly StereoOutput[], offset: number, count: number): void {
    for (const [output, chain] of this.chains) for (const what of ORDER) chain[what]?.process(outputs[output], offset, count);
  }
}
