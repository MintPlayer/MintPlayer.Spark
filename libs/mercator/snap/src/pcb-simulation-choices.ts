import { PcbModelKind, type PcbComponent, type PcbDesign, type PcbSimulation } from '@mintplayer/mercator-cad';
import { find, parts } from '@mintplayer/circuit-models/catalog';
import { fitNodes, ModelSetting, sheetFor } from '@mintplayer/circuit-models/proposal';
import { Library } from '@mintplayer/circuit-spice/library';
import { problemsOf } from '@mintplayer/circuit-spice/offers';
import { Trouble, type Problem } from '@mintplayer/circuit-spice/problems';
import { digitalChoices, partPins, type Blocks, type SimulationSource } from './pcb-simulation';

// What the window for a part's simulation model offers (docs/mercator_simulation_PRD.md D16, D20): the models we have, and those in a text that
// the user added, each with a proposal for the pins that the user confirms.

type ModelPins = SimulationSource['pins'];

/** What a node of a model is called, after `app.simNode_`; empty for one that only its own text names. */
const NODE_LABELS: Record<string, string> = {
  'a k': 'anode cathode',
  'c b e': 'collector base emitter',
  'd g s': 'drain gate source',
  'p n vcc vee o': 'inPlus inMinus supplyPlus supplyMinus output',
  'p n o': 'inPlus inMinus output',
  'i r o': 'input reference output',
  'in fb sw gnd': 'input feedback switched ground',
  'in vdd gnd o': 'input supplyPlus ground output',
  'a k c e': 'anode cathode collector emitter',
  'gnd trig out reset cv thr dis vcc': 'ground trigger output reset control threshold discharge supplyPlus',
  'a b com no nc': 'coil1 coil2 common normallyOpen normallyClosed',
  'a b c d': 'primary1 primary2 secondary1 secondary2',
  'a w b': 'end1 wiper end2',
  'a b': 'end1 end2',
  // As the proposal names them, or the window would show a proposed switch without its pins.
  'com a b': 'common contact1 contact2',
  'p n': 'plus minus',
};
const labelsOf = (nodes: readonly string[]): string[] => NODE_LABELS[nodes.join(' ')]?.split(' ') ?? nodes.map(() => '');

/** A model of ours that a part can get. */
export interface ModelChoice {
  readonly kind: PcbModelKind;
  /** The part of the catalogue; empty for a resistor and the others that have only a value. */
  readonly part: string;
  readonly nodes: readonly string[];
  /** The names of the nodes, after `app.simNode_`. */
  readonly labels: readonly string[];
  /** The settings it takes. */
  readonly settings: readonly string[];
  readonly maker: string;
  /** The datasheet its numbers are from; empty for a generic model. */
  readonly link: string;
  readonly slow: boolean;
  /** Which pins its nodes would be on. */
  readonly pins: ModelPins;
}

const BASICS: readonly (readonly [kind: PcbModelKind, nodes: string, setting: string])[] = [
  [PcbModelKind.Resistor, 'a b', 'ohm'],
  [PcbModelKind.Capacitor, 'a b', 'farad'],
  [PcbModelKind.Inductor, 'a b', 'henry'],
  [PcbModelKind.Battery, 'p n', 'volt'],
  [PcbModelKind.Switch, 'a b', 'momentary'],
  [PcbModelKind.Switch, 'com a b', 'momentary'],
];
/** The generic models that are nothing without a number, beside those of the catalogue. */
const WITH_SETTINGS: Record<string, readonly string[]> = {
  'generic Schottky diode': [],
  'generic Zener diode': ['volt'],
  'generic regulator': ['volt'],
  'generic relay': ['volt'],
  'generic potentiometer': ['ohm', 'position'],
};
const SAMPLE = [new ModelSetting('volt', 5), new ModelSetting('ohm', 1000)];

/** The pins that a model's nodes would be on, for the user to confirm. `inOrder`: also when the names of the nodes say nothing. */
export function fittedPins(component: PcbComponent, blocks: Blocks, nodes: readonly string[], inOrder: boolean): ModelPins {
  return fitNodes(component.name, component.prefix, component.description, partPins(component, blocks), [...nodes], inOrder).map(({ unit, node, gate, number }) => ({ unit, node, gate, pin: number }));
}

/** Every model of ours, with the pins of this component on it. Those with a datasheet come before the generic ones. */
export function modelChoices(component: PcbComponent, blocks: Blocks): ModelChoice[] {
  const basics = BASICS.map(([kind, names, setting]): ModelChoice => {
    const nodes = names.split(' ');
    return { kind, part: '', nodes, labels: labelsOf(nodes), settings: [setting], maker: '', link: '', slow: false, pins: fittedPins(component, blocks, nodes, names === 'a b') };
  });
  const names = new Set([...parts().map(({ name }) => name), ...Object.keys(WITH_SETTINGS)]);
  const ours = [...names].flatMap((part): ModelChoice[] => {
    const nodes = sheetFor(part, SAMPLE)?.pins();
    if (nodes === undefined) return [];
    const known = find(part);
    return [
      {
        kind: PcbModelKind.Part,
        part,
        nodes: [...nodes],
        labels: labelsOf(nodes),
        settings: WITH_SETTINGS[part] ?? [],
        maker: known?.maker ?? '',
        link: known?.link ?? '',
        slow: (known?.misses.length ?? 0) > 0,
        pins: fittedPins(component, blocks, nodes, false),
      },
    ];
  });
  return [...basics, ...ours, ...digitalChoices(component, blocks)];
}

/** A model of the design as the window and the library take it, its text with it. */
export function sourceOf(design: PcbDesign, { kind, part, model, settings, pins }: PcbSimulation): SimulationSource {
  const text = design.models.find(({ id }) => id === model);
  return {
    kind,
    part,
    settings: settings.map(({ name, value }) => ({ name, value })),
    pins: pins.map(({ unit, node, gate, pin }) => ({ unit, node, gate, pin })),
    text: kind !== PcbModelKind.Text || text === undefined ? null : { name: text.name, entry: text.entry, text: text.text, libraryId: text.libraryId },
  };
}

/** The longest text that a design and the library keep: PcbSimulationText.MaxModelText of the server. A maker's model of a whole chip is some tens of kilobytes. */
export const LONGEST_MODEL_TEXT = 200_000;

export interface ModelProblem {
  /** What is wrong, after `app.simTrouble_`. */
  readonly trouble: string;
  readonly subject: string;
  /** The line in the text; 0 when it is about no line. */
  readonly line: number;
}

/** What a SPICE text has for a part. */
export interface ModelTextFacts {
  readonly offers: readonly { readonly name: string; readonly kind: string }[];
  /** What the reader left out of the text as a whole. With no offers it says why. */
  readonly problems: readonly ModelProblem[];
  /** The model that was asked for, or the first one; null without offers. */
  readonly picked: {
    readonly name: string;
    readonly nodes: readonly string[];
    readonly labels: readonly string[];
    readonly pins: ModelPins;
    /** Why the engine can't run it. Empty when it can. */
    readonly problems: readonly ModelProblem[];
  } | null;
}

const troubleNames = new Map(Object.entries(Trouble).map(([name, value]) => [value as Trouble, name]));
const MOST_PROBLEMS = 5;
const shown = (problems: readonly Problem[]): ModelProblem[] => {
  const once = new Map(problems.map(({ kind, subject, line }) => [`${kind} ${subject}`, { trouble: troubleNames.get(kind) ?? '', subject: subject.slice(0, 80), line }]));
  return [...once.values()].slice(0, MOST_PROBLEMS);
};

/** Reads a text that the user added. It is data: nothing it names is fetched or run (D26). */
export function readModelText(component: PcbComponent, blocks: Blocks, text: string, entry = ''): ModelTextFacts {
  if (text.length > LONGEST_MODEL_TEXT) return { offers: [], problems: [{ trouble: 'TooLong', subject: '', line: 0 }], picked: null };
  const library = Library.read(text);
  const offer = library.offers.find(({ name }) => name === entry.toLowerCase()) ?? library.offers[0];
  return {
    offers: library.offers.map(({ name, kind }) => ({ name, kind })),
    problems: shown(library.problems),
    picked:
      offer === undefined
        ? null
        : {
            name: offer.name,
            nodes: [...offer.nodes],
            // A sub-circuit's own names say more, even when they happen to be "a b".
            labels: offer.kind === 'subckt' ? offer.nodes.map(() => '') : labelsOf(offer.nodes),
            pins: fittedPins(component, blocks, offer.nodes, true),
            problems: shown(problemsOf(library, offer)),
          },
  };
}
