import { BlockRecord, PcbComponent, PcbGate } from '@mintplayer/mercator-cad';
import { modelChoices } from '@mintplayer/mercator-snap';
import { Trouble } from '@mintplayer/circuit-spice/problems';
import { describe, expect, it } from 'vitest';
import texts from '../../../../../App_Data/translations.json';
import { KIND } from './pcb-model-form';
import { modelName } from './pcb-model-facts.component';

// The keys that the window for a simulation model puts together: text-keys.spec.ts sees only those that are written whole.

const app = texts.app as unknown as Record<string, Record<string, string> | undefined>;
const missing = (keys: readonly string[]): string[] => keys.filter((key) => ['en', 'fr', 'nl'].some((language) => (app[key]?.[language] ?? '') === ''));

describe('the texts of the simulation models', () => {
  const component = Object.assign(new PcbComponent(), { gates: [Object.assign(new PcbGate(), { name: 'A', symbolBlock: 'sym' })] });
  const choices = modelChoices(component, { get: () => new BlockRecord() });

  it('are there for every kind, node, setting and generic model', () => {
    const names: string[] = [];
    for (const { part } of choices) modelName(part, { t: (key: string) => (names.push(key.slice('app.'.length)), '') } as never);
    expect(names.length).toBeGreaterThan(15);
    expect(
      missing([
        ...names,
        ...choices.flatMap(({ labels }) => labels.map((label) => `simNode_${label}`)),
        ...choices.flatMap(({ settings }) => settings.map((name) => `simSetting_${name}`)),
        ...Object.keys(KIND).filter((kind) => !['part', 'text', 'notSimulated'].includes(kind)).map((kind) => `simKind_${kind}`),
        'simKind_switchOver',
      ]),
    ).toEqual([]);
  });

  it('are there for what can be said of a model and of a text', () => {
    const origins = ['datasheet', 'generic', 'value', 'text', 'notSimulated', 'unknown'];
    expect(missing([...origins.map((origin) => `simOrigin_${origin}`), 'simIs_unknown', 'simIs_notSimulated', 'simIs_value', 'simNeeds_volt', 'simNeeds_ohm', 'simNeeds_value'])).toEqual([]);
    expect(missing([...Object.keys(Trouble), 'TooLong'].map((trouble) => `simTrouble_${trouble}`))).toEqual([]);
  });
});
