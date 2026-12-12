// The keymap engine. No DOM: an event is a structural type, never `KeyboardEvent`, so a worker or a server can use it.

export type Platform = 'windows' | 'mac' | 'linux';
export type BindingKind = 'key' | 'alias' | 'gesture';

/** A key chord or a double click, normalised. `key` is 'z', 'digit1', '>', 'f3', 'delete' or 'doubleclick'. */
export interface Stroke {
  readonly mod: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly key: string;
}

/** One binding in the stored form: `Mod+Shift+M`, `PL`, `Mod+Shift+DoubleClick`. */
export interface Binding {
  readonly command: string;
  readonly kind: BindingKind;
  readonly value: string;
}

/** One entry of a user's diff over a preset. */
export interface Change extends Binding {
  readonly op: 'add' | 'remove';
}

/** A preset is a layer over the base: its bindings are added, and win a clash with an earlier layer's. */
export interface Preset<Id extends string = string> {
  readonly id: Id;
  readonly bindings: readonly Binding[];
}

/** What the engine reads of a keyboard event. `KeyboardEvent` satisfies it. */
export interface KeyEventLike {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  getModifierState?(name: string): boolean;
}

/** Where the user is when a stroke comes in. */
export interface MatchContext {
  /** The focus is in a field that takes the typing itself. */
  readonly typing: boolean;
  /** A command waits for input. */
  readonly prompting: boolean;
  /** A dialog is open: nothing acts. */
  readonly modal: boolean;
  /** What a gesture was made on, by the app's own names. Without it, a gesture acts whatever its target is. */
  readonly target?: string;
}

/** Where a command's key acts: in a text field too, while a command prompts, or only while idle. */
export type When = 'field' | 'prompt' | 'idle';

/** What an app knows of its commands. */
export interface KeymapRules {
  /** Where a command's key acts. Without it, every command acts during a prompt, but not in a text field. */
  readonly whenOf?: (command: string) => When;
  /**
   * What a command's gesture is made on, by the app's own names. One gesture may serve a command per target. Without it,
   * a gesture acts anywhere, so it can serve one command.
   */
  readonly gestureTargetOf?: (command: string) => string;
}

/** A command's effective bindings, in the stored form (already mapped for the platform). */
export interface CommandBindings {
  readonly keys: readonly string[];
  readonly aliases: readonly string[];
  readonly gestures: readonly string[];
}

/** The effective bindings: what `resolve` gives. */
export interface Keymap {
  readonly platform: Platform;
  readonly bindings: readonly Binding[];
  of(command: string): CommandBindings;
  /** The command a stroke runs now, or null. */
  match(stroke: Stroke, context: MatchContext): string | null;
}

/** What label and refusal read of a binding; the command is not needed. */
export interface BindingValue {
  readonly kind: BindingKind;
  readonly value: string;
  readonly command?: string;
}

export type ParsedBinding =
  | { readonly ok: true; readonly kind: BindingKind; readonly value: string; readonly stroke: Stroke | null }
  | { readonly ok: false; readonly reason: string };

const NAMED: Readonly<Record<string, string>> = {
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  backspace: 'Backspace',
};
const NEVER_STORED = new Set(['escape', 'esc', 'enter', 'space', 'tab']);
const FUNCTION_KEY = /^F([1-9]|1[0-2])$/;
const ALIAS = /^[A-Z][A-Z0-9]{0,15}$/;

const isPunctuation = (token: string): boolean => Array.from(token).length === 1 && /^[^\p{L}\p{N}\s\p{C}]$/u.test(token);
const isLetterKey = (key: string): boolean => /^[a-z]$/.test(key);
const isBarePunctuationKey = (key: string): boolean => Array.from(key).length === 1 && !isLetterKey(key);

/** Takes `Mod+`, `Shift+`, `Alt+` in that fixed order; what is left is the key token. */
function takeModifiers(value: string): { mod: boolean; shift: boolean; alt: boolean; rest: string } {
  let rest = value;
  const taken = { mod: false, shift: false, alt: false };
  for (const [name, flag] of [['Mod', 'mod'], ['Shift', 'shift'], ['Alt', 'alt']] as const) {
    if (rest.startsWith(`${name}+`) && rest.length > name.length + 1) {
      taken[flag] = true;
      rest = rest.slice(name.length + 1);
    }
  }
  return { ...taken, rest };
}

/** The written form of a stroke's key: `M`, `Digit1`, `>`, `F3`, `PageUp`, `DoubleClick`. */
function keyToken(key: string): string {
  if (isLetterKey(key)) return key.toUpperCase();
  if (/^digit\d$/.test(key)) return `Digit${key.slice(5)}`;
  if (/^f\d+$/.test(key)) return key.toUpperCase();
  if (key === 'doubleclick') return 'DoubleClick';
  return NAMED[key] ?? key;
}

/** A stroke in the stored form: `Mod+Shift+M`, `Mod++`, `Shift+DoubleClick`. */
export function formatBinding(stroke: Stroke): string {
  return `${stroke.mod ? 'Mod+' : ''}${stroke.shift ? 'Shift+' : ''}${stroke.alt ? 'Alt+' : ''}${keyToken(stroke.key)}`;
}

/** Reads a stored value. Returns the normalised value and stroke, or the reason it is refused. */
export function parseBinding(kind: BindingKind, value: string): ParsedBinding {
  if (kind === 'alias') {
    return ALIAS.test(value)
      ? { ok: true, kind, value, stroke: null }
      : { ok: false, reason: 'An alias starts with a letter and has up to 16 letters and digits, in capitals.' };
  }
  const { mod, shift, alt, rest } = takeModifiers(value);
  if (kind === 'gesture') {
    return rest === 'DoubleClick'
      ? { ok: true, kind, value, stroke: { mod, shift, alt, key: 'doubleclick' } }
      : { ok: false, reason: 'A gesture is a double click, with Mod, Shift and Alt in that order.' };
  }
  if (NEVER_STORED.has(rest.toLowerCase())) {
    return { ok: false, reason: 'Escape, Enter, Space and Tab belong to the prompts and fields.' };
  }
  let key: string;
  let category: 'letter' | 'digit' | 'named' | 'punctuation';
  if (/^[A-Za-z]$/.test(rest)) {
    key = rest.toLowerCase();
    category = 'letter';
  } else if (/^Digit\d$/.test(rest)) {
    key = rest.toLowerCase();
    category = 'digit';
  } else if (FUNCTION_KEY.test(rest)) {
    key = rest.toLowerCase();
    category = 'named';
  } else if (NAMED[rest.toLowerCase()] === rest) {
    key = rest.toLowerCase();
    category = 'named';
  } else if (isPunctuation(rest)) {
    key = rest;
    category = 'punctuation';
  } else {
    return { ok: false, reason: `"${rest}" is not a key that can be bound.` };
  }
  if (category === 'punctuation' && shift) {
    return { ok: false, reason: 'Shift is part of a punctuation character, so it is not written.' };
  }
  if (!mod && !alt && (category === 'letter' || category === 'digit')) {
    return { ok: false, reason: 'A letter or a digit without Ctrl or Alt types into the command line.' };
  }
  const stroke: Stroke = { mod, shift, alt, key };
  return { ok: true, kind, value: formatBinding(stroke), stroke };
}

const CODE_PUNCTUATION: Readonly<Record<string, string>> = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Backslash: '\\',
};
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'OS', 'CapsLock', 'NumLock', 'Dead']);

/**
 * The stroke of a keydown, or null when the event is no shortcut: a modifier alone, AltGr (typing), Escape, Enter,
 * Space and Tab, the other platform's primary modifier, or a key the grammar has no name for.
 */
export function strokeOf(event: KeyEventLike, platform: Platform): Stroke | null {
  const { key, code } = event;
  if (MODIFIER_KEYS.has(key) || NEVER_STORED.has(key.toLowerCase()) || key === ' ') return null;
  if (event.getModifierState?.('AltGraph') === true) return null;
  if (
    platform === 'windows' &&
    event.ctrlKey &&
    event.altKey &&
    Array.from(key).length === 1 &&
    !/\p{L}/u.test(key)
  ) {
    return null;
  }
  // Ctrl is the Mac's own and the Windows key is the system's: neither is a chord here.
  if (platform === 'mac' ? event.ctrlKey : event.metaKey) return null;
  const mod = platform === 'mac' ? event.metaKey : event.ctrlKey;
  const shift = event.shiftKey;
  const alt = event.altKey;
  const make = (name: string, folded = false): Stroke => ({ mod, shift: shift && !folded, alt, key: name });

  const digit = /^Digit(\d)$/.exec(code) ?? (/^\d$/.test(key) ? /^Numpad(\d)$/.exec(code) : null);
  if (digit) return make(`digit${digit[1]}`);
  if (alt) {
    // Option rewrites `key` on a Mac, so an Alt chord is matched by the physical key.
    const letter = /^Key([A-Z])$/.exec(code);
    if (letter) return make(letter[1].toLowerCase());
    const punctuation = CODE_PUNCTUATION[code];
    if (punctuation) return make(punctuation, true);
  }
  const lower = key.toLowerCase();
  if (Array.from(key).length === 1) {
    if (isLetterKey(lower)) return make(lower);
    if (/\p{L}/u.test(key)) {
      const letter = /^Key([A-Z])$/.exec(code);
      return letter ? make(letter[1].toLowerCase()) : null;
    }
    return isPunctuation(key) ? make(key, true) : null;
  }
  if (FUNCTION_KEY.test(key)) return make(lower);
  return NAMED[lower] !== undefined ? make(lower) : null;
}

/** What a double click is, as a stroke: with the platform's primary modifier as Mod (⌘ on a Mac). */
export function strokeOfDoubleClick(event: Pick<KeyEventLike, 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>, platform: Platform): Stroke {
  return {
    mod: platform === 'mac' ? event.metaKey : event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
    key: 'doubleclick',
  };
}

/** The platform of a browser's `navigator`. What it doesn't recognise counts as Linux, which has the fewest reserved keys. */
export function detectPlatform(navigator: { readonly userAgentData?: { readonly platform?: string }; readonly platform?: string }): Platform {
  const name = navigator.userAgentData?.platform ?? navigator.platform ?? '';
  if (/mac|iphone|ipad|ipod/i.test(name)) return 'mac';
  if (/win/i.test(name)) return 'windows';
  return 'linux';
}

// ---------------------------------------------------------------------------------------------------------------------
// The reserved keys: what a page never gets, per platform. Written in the stored form.

const BROWSER_RESERVED = [
  'Mod+N',
  'Mod+T',
  'Mod+W',
  'Mod+Shift+N',
  'Mod+Shift+T',
  'Mod+Shift+W',
  'Mod+PageUp',
  'Mod+PageDown',
  'Alt+F4',
  'Mod+Shift+P', // Firefox
];
const RESERVED: Readonly<Record<Platform, ReadonlySet<string>>> = {
  windows: new Set([...BROWSER_RESERVED, 'Mod+Shift+Q']),
  linux: new Set([...BROWSER_RESERVED, 'Mod+Q']),
  mac: new Set([
    'Mod+N',
    'Mod+T',
    'Mod+W',
    'Mod+Q',
    'Mod+H',
    'Mod+M',
    'Mod+Shift+N',
    'Mod+Shift+T',
    'Mod+Shift+W',
    'Mod+Shift+Q',
    'Mod+Shift+P', // Firefox
    'Mod+{',
    'Mod+}',
    'Mod+`',
    'Mod+Shift+Digit3',
    'Mod+Shift+Digit4',
    'Mod+Shift+Digit5',
  ]),
};

/** macOS keeps ⌘ with these letters for itself, so the Mac key is ⌘⇧ with them. */
const MAC_SHIFTED_LETTERS = new Set(['h', 'm', 'q', 'w', 'n', 't']);

/** The binding as it is on a platform: on a Mac, ⌘ with such a letter becomes ⌘⇧ with it. */
function forPlatform(parsed: ParsedBinding & { ok: true }, platform: Platform): string {
  const stroke = parsed.stroke;
  if (
    platform === 'mac' &&
    parsed.kind === 'key' &&
    stroke !== null &&
    stroke.mod &&
    !stroke.shift &&
    !stroke.alt &&
    MAC_SHIFTED_LETTERS.has(stroke.key)
  ) {
    return formatBinding({ ...stroke, shift: true });
  }
  return parsed.value;
}

/** An entry's value as it is on a platform. */
function platformValue(entry: Pick<Entry, 'kind' | 'value'>, platform: Platform): string {
  const parsed = parseBinding(entry.kind, entry.value);
  return parsed.ok ? forPlatform(parsed, platform) : entry.value;
}

/**
 * Why a binding cannot be recorded on a platform, or null. The grammar's refusals come first. A Mac's ⌘H is judged
 * as ⌘⇧H, which is what it will be.
 */
export function refusal(binding: BindingValue, platform: Platform): string | null {
  const parsed = parseBinding(binding.kind, binding.value);
  if (!parsed.ok) return parsed.reason;
  if (parsed.kind !== 'key') return null;
  const effective = forPlatform(parsed, platform);
  if (!RESERVED[platform].has(effective)) return null;
  return platform === 'mac' ? 'macOS keeps this key for itself.' : 'The browser keeps this key for itself.';
}

// ---------------------------------------------------------------------------------------------------------------------
// Resolving.

export interface ResolveInput {
  /** The app's commands: ids and their own aliases. */
  readonly commands: readonly { readonly id: string; readonly aliases: readonly string[] }[];
  /** The bindings every preset shares. */
  readonly base?: readonly Binding[];
  readonly preset: Preset;
  /** The user's diff over the preset. What the grammar refuses is ignored. */
  readonly changes?: readonly Change[];
  readonly platform: Platform;
  readonly rules?: KeymapRules;
}

interface Entry {
  readonly command: string;
  readonly kind: BindingKind;
  readonly value: string;
  readonly stroke: Stroke | null;
}

const tripleOf = (entry: Pick<Entry, 'command' | 'kind' | 'value'>): string =>
  `${entry.kind}|${entry.command}|${entry.value}`;

/** The effective bindings: the base (the commands' own aliases and the base keys), the preset, the user's diff, then the platform. */
export function resolve(input: ResolveInput): Keymap {
  const { platform, rules = {} } = input;
  let entries: Entry[] = [];

  const entryOf = (binding: Binding): Entry | null => {
    const parsed = parseBinding(binding.kind, binding.value);
    return parsed.ok ? { command: binding.command, kind: binding.kind, value: parsed.value, stroke: parsed.stroke } : null;
  };
  const add = (binding: Binding, winsClashes: boolean): void => {
    const entry = entryOf(binding);
    if (entry === null) return;
    const triple = tripleOf(entry);
    entries = entries.filter((other) => tripleOf(other) !== triple);
    if (winsClashes) entries = entries.filter((other) => !sameSlot(other, entry, rules));
    entries.push(entry);
  };

  for (const command of input.commands) {
    for (const name of command.aliases) add({ command: command.id, kind: 'alias', value: name.toUpperCase() }, false);
  }
  for (const binding of input.base ?? []) add(binding, false);
  for (const binding of input.preset.bindings) add(binding, true);
  for (const change of input.changes ?? []) {
    if (change.op === 'add') {
      add(change, false);
      continue;
    }
    const removed = entryOf(change);
    if (removed === null) continue;
    // Compared as the platform shows them: on a Mac the page shows a preset's Mod+H as ⌘⇧H, so its removal reads Mod+Shift+H.
    const shown = (entry: Entry): string => tripleOf({ ...entry, value: platformValue(entry, platform) });
    const triple = shown(removed);
    entries = entries.filter((other) => tripleOf(other) !== tripleOf(removed) && shown(other) !== triple);
  }

  const mapped: Entry[] = [];
  for (const entry of entries) {
    const parsed = parseBinding(entry.kind, entry.value);
    if (!parsed.ok) continue;
    const value = forPlatform(parsed, platform);
    const next = value === entry.value ? entry : { ...entry, value, stroke: (parseBinding(entry.kind, value) as { stroke: Stroke }).stroke };
    if (!mapped.some((other) => tripleOf(other) === tripleOf(next))) mapped.push(next);
  }

  const byStroke = new Map<string, Entry[]>();
  for (const entry of mapped) {
    if (entry.kind === 'alias') continue;
    const list = byStroke.get(entry.value) ?? [];
    list.unshift(entry); // the latest layer first
    byStroke.set(entry.value, list);
  }

  return {
    platform,
    bindings: mapped.map(({ command, kind, value }) => ({ command, kind, value })),
    of: (command) => {
      const own = mapped.filter((entry) => entry.command === command);
      const values = (kind: BindingKind) => own.filter((entry) => entry.kind === kind).map((entry) => entry.value);
      return { keys: values('key'), aliases: values('alias'), gestures: values('gesture') };
    },
    match: (stroke, context) => {
      if (context.modal) return null;
      for (const entry of byStroke.get(formatBinding(stroke)) ?? []) {
        if (acts(entry, stroke, context, rules)) return entry.command;
      }
      return null;
    },
  };
}

/** Whether two entries fight for one slot: the same alias, the same key, or the same gesture on the same target. */
function sameSlot(a: Entry, b: Entry, { gestureTargetOf }: KeymapRules): boolean {
  if (a.command === b.command || a.kind !== b.kind || a.value !== b.value) return false;
  return a.kind !== 'gesture' || gestureTargetOf === undefined || gestureTargetOf(a.command) === gestureTargetOf(b.command);
}

/** Whether an entry acts where the user is. */
function acts(entry: Entry, stroke: Stroke, context: MatchContext, { whenOf, gestureTargetOf }: KeymapRules): boolean {
  if (entry.kind === 'gesture') {
    if (context.typing || context.prompting) return false;
    return context.target === undefined || gestureTargetOf === undefined || gestureTargetOf(entry.command) === context.target;
  }
  if (!stroke.mod && !stroke.alt && isBarePunctuationKey(stroke.key) && (context.typing || context.prompting)) return false;
  // A field has no use for a function key, so F3 or F8 still act while one has the focus.
  const typing = context.typing && !FUNCTION_KEY.test(stroke.key.toUpperCase());
  switch (whenOf?.(entry.command) ?? 'prompt') {
    case 'field':
      return true;
    case 'prompt':
      return !typing;
    case 'idle':
      return !typing && !context.prompting;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Clashes.

export interface Clash {
  readonly kind: BindingKind;
  /** The shared key, alias or gesture. */
  readonly value: string;
  /** The commands that claim it, always more than one. */
  readonly commands: readonly string[];
}

/**
 * The conflicts among bindings: one key (or one gesture on one target) on two commands, and an alias that equals another
 * command's id or alias. Every key's contexts overlap (a field's contains a prompt's, which contains the idle's), so any
 * shared key clashes. `ids` adds the commands that carry no binding.
 */
export function clashes(bindings: readonly Binding[], ids: Iterable<string> = [], rules: KeymapRules = {}): Clash[] {
  const slots = new Map<string, { kind: BindingKind; value: string; commands: Set<string> }>();
  const claim = (slot: string, kind: BindingKind, value: string, command: string): void => {
    const found = slots.get(slot) ?? { kind, value, commands: new Set<string>() };
    found.commands.add(command);
    slots.set(slot, found);
  };
  const commandIds = new Set<string>(ids);
  for (const binding of bindings) {
    commandIds.add(binding.command);
    const parsed = parseBinding(binding.kind, binding.value);
    if (!parsed.ok) continue;
    if (parsed.kind === 'alias') claim(`alias|${parsed.value}`, 'alias', parsed.value, binding.command);
    else if (parsed.kind === 'key') claim(`key|${parsed.value}`, 'key', parsed.value, binding.command);
    else claim(`gesture|${rules.gestureTargetOf?.(binding.command) ?? ''}|${parsed.value}`, 'gesture', parsed.value, binding.command);
  }
  for (const id of commandIds) {
    const slot = slots.get(`alias|${id.toUpperCase()}`);
    if (slot !== undefined) slot.commands.add(id);
  }
  return [...slots.values()]
    .filter((slot) => slot.commands.size > 1)
    .map((slot) => ({ kind: slot.kind, value: slot.value, commands: [...slot.commands] }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Labels.

const MODIFIER_WORDS: Readonly<Record<string, { ctrl: string; shift: string; alt: string }>> = {
  en: { ctrl: 'Ctrl', shift: 'Shift', alt: 'Alt' },
  nl: { ctrl: 'Ctrl', shift: 'Shift', alt: 'Alt' },
  fr: { ctrl: 'Ctrl', shift: 'Maj', alt: 'Alt' },
};
const DOUBLE_CLICK_WORDS: Readonly<Record<string, string>> = {
  en: 'double click',
  fr: 'double-clic',
  nl: 'dubbelklik',
};
const KEY_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  fr: { Delete: 'Suppr' },
  nl: { Delete: 'Del' },
};
const ARROWS: Readonly<Record<string, string>> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };

/**
 * The text a user reads for a binding: `Ctrl+Shift+M` (`Ctrl+Maj+M` in French) on Windows and Linux, `⌘⇧M` on a Mac
 * (with `⌥` for Alt), `Ctrl+Shift+double click` / `⌘⇧ double click` for a gesture. A digit shows as itself. An alias or a
 * value the grammar refuses shows as stored.
 */
export function label(binding: BindingValue, platform: Platform, language: string): string {
  const parsed = parseBinding(binding.kind, binding.value);
  if (!parsed.ok || parsed.stroke === null) return binding.value;
  const { mod, shift, alt, key } = parsed.stroke;
  const words = MODIFIER_WORDS[language] ?? MODIFIER_WORDS['en'];
  const mac = platform === 'mac';
  const modifiers = [mod ? (mac ? '⌘' : words.ctrl) : null, shift ? (mac ? '⇧' : words.shift) : null, alt ? (mac ? '⌥' : words.alt) : null].filter(
    (part): part is string => part !== null,
  );
  if (key === 'doubleclick') {
    const word = DOUBLE_CLICK_WORDS[language] ?? DOUBLE_CLICK_WORDS['en'];
    if (modifiers.length === 0) return word;
    return mac ? `${modifiers.join('')} ${word}` : `${modifiers.join('+')}+${word}`;
  }
  const token = keyToken(key);
  const text = /^Digit\d$/.test(token) ? token.slice(5) : (ARROWS[token] ?? KEY_WORDS[language]?.[token] ?? token);
  return mac ? `${modifiers.join('')}${text}` : [...modifiers, text].join('+');
}
