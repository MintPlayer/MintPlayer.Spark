# @mintplayer/keymap

Keyboard shortcuts your users can change. You ship a preset (or several), you store only what a user changed, and the
effective keys are computed from both, for their platform and their keyboard layout.

It has no dependencies and no user interface. It reads events by their shape, so it also runs in a worker or on a server.

```ts
import { label, resolve, strokeOf, detectPlatform, type Preset } from '@mintplayer/keymap';

const commands = [
  { id: 'move', aliases: ['M'] },
  { id: 'undo', aliases: [] },
  { id: 'palette', aliases: [] },
];
const preset: Preset = {
  id: 'default',
  bindings: [
    { command: 'move', kind: 'key', value: 'Mod+M' },
    { command: 'undo', kind: 'key', value: 'Mod+Z' },
    { command: 'palette', kind: 'key', value: 'Mod+K' },
  ],
};

const platform = detectPlatform(navigator);
const keymap = resolve({ commands, preset, changes: stored, platform });

document.addEventListener('keydown', (event) => {
  const stroke = strokeOf(event, platform);
  const command = stroke && keymap.match(stroke, { typing: isField(event.target), prompting: false, modal: false });
  if (!command) return;
  event.preventDefault();
  run(command);
});

label({ kind: 'key', value: 'Mod+Shift+M' }, platform, 'fr'); // Ctrl+Maj+M, or ⌘⇧M on a Mac
```

## Bindings

| Kind | Stored as | Notes |
|---|---|---|
| `key` | `Mod+Shift+M`, `Mod+Digit1`, `F3`, `>` | `Mod` is Ctrl, and ⌘ on a Mac. Modifiers come in the order Mod, Shift, Alt. |
| `alias` | `PL` | A word to type in a command line. |
| `gesture` | `Shift+DoubleClick` | A double click with modifiers. |

- **A letter is the one the key prints**, so Ctrl+Z works on AZERTY and QWERTZ. A digit is the key's position, because
  AZERTY needs Shift for it.
- AltGr always types. Escape, Enter, Space and Tab can't be bound, and neither can a letter without Ctrl or Alt.
- `parseBinding` checks a value, and `formatBinding` writes one.

## Layers

`resolve` lays these over each other, and on one key the later one wins:

1. the commands' own aliases, and `base`: what all your presets share;
2. `preset`: one of yours;
3. `changes`: the user's, as `{ op: 'add' | 'remove', command, kind, value }`.

On a Mac, ⌘ with H, M, N, Q, T or W belongs to the system, so a preset's `Mod+M` becomes ⌘⇧M there.

## Rules

Not every key should always act. Tell `resolve` what you know of your commands:

```ts
const rules: KeymapRules = {
  // 'field': also while typing in a field. 'prompt': also while a command waits for input (the default). 'idle': only otherwise.
  whenOf: (command) => (command === 'palette' ? 'field' : 'prompt'),
  // One double click can serve a command per target. `match` gets the target it was made on.
  gestureTargetOf: (command) => (command === 'zoomExtents' ? 'nothing' : 'shape'),
};
```

For a double click, pass `strokeOfDoubleClick(event, platform)` to `match`, with the `target`.

## A settings page

The page edits a draft, and the diff is computed from it:

```ts
const base = draftOf(resolve({ commands, preset, platform }), ids); // the preset alone
let draft = draftOf(keymap, ids);                                   // what the user has

refusal({ kind: 'key', value }, platform);       // why this key can't be bound here (Ctrl+T is the browser's), or null
ownersOf(draft, ids, 'move', 'key', value);      // the commands that already have it
draft = withBinding(draft, 'move', 'key', value);
draft = withRowReset(draft, base, 'undo');       // one command back to the preset

const changes = [...unknownChanges(stored, ids), ...diffOf(draft, base)]; // store this
```

- `unknownChanges` keeps what a newer version of your app stored for a command this one doesn't have.
- `isChange` checks one entry of what your storage returned.
- `clashes(bindings, ids, rules)` lists every shared key, alias and gesture.
