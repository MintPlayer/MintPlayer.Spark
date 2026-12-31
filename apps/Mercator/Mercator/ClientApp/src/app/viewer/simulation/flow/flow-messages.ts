import type { FlowMessages } from '@mintplayer/ng-bootstrap/flowchart';

/** The drawing library's own texts in the user's language: its toolbar, menus, hints and what it says to a screen reader. */
export function flowMessagesOf(t: (key: string) => string): Partial<FlowMessages> {
  const say = (name: string): string => t(`app.simFlowLib_${name}`);
  const fill = (name: string, ...values: readonly (string | number)[]): string =>
    values.reduce<string>((text, value, at) => text.replace(`{${at}}`, () => String(value)), say(name));
  const same = <K extends string>(...names: readonly K[]): Record<K, string> =>
    Object.fromEntries(names.map((name) => [name, say(name)])) as Record<K, string>;

  return {
    ...same(
      'chart', 'toolbar', 'instructions', 'empty', 'palette', 'zoomIn', 'zoomOut', 'fit', 'undo', 'redo', 'cut', 'copy', 'paste',
      'duplicate', 'remove', 'editText', 'move', 'size', 'width', 'height', 'connect', 'add', 'insert', 'selectMore', 'selectAll',
      'selectBefore', 'selectAfter', 'distributeAcross', 'distributeDown', 'group', 'groupLabel', 'ungroup', 'fold', 'unfold',
      'openSubchart', 'closeSubchart', 'newSubchart', 'tone', 'noTone', 'label', 'connections', 'lineTitle', 'addBend', 'removeBends',
      'moveStart', 'moveEnd', 'earlier', 'later', 'more', 'done', 'cancel', 'moveHint', 'bendHint', 'noTarget', 'nothingToUndo',
      'nothingToRedo', 'notAChart', 'copyByKey', 'pasteByKey', 'cancelled', 'active', 'error', 'selected',
    ),
    yes: t('app.simFlowExit_yes'),
    no: t('app.simFlowExit_no'),
    tones: {
      primary: say('primary'),
      secondary: say('secondary'),
      success: say('success'),
      danger: say('danger'),
      warning: say('warning'),
      info: say('info'),
    },
    line: { orthogonal: say('orthogonal'), straight: say('straight'), curved: say('curved') },
    align: {
      title: say('align'),
      left: say('alignLeft'),
      center: say('alignCenter'),
      right: say('alignRight'),
      top: say('alignTop'),
      middle: say('alignMiddle'),
      bottom: say('alignBottom'),
    },
    refused: {
      missing: say('refusedMissing'),
      direction: say('refusedDirection'),
      double: say('refusedDouble'),
      limit: say('refusedLimit'),
      loop: say('refusedLoop'),
    },
    block: (kind, text, exits) =>
      [kind === text ? '' : kind, text, ...exits.map(({ label, target }) => `${label} → ${target}`.trim())].filter(Boolean).join(', '),
    connection: (from, to, label) => [fill('connection', from, to), label].filter(Boolean).join(', '),
    port: (label, direction) => label || say(direction === 'in' ? 'entry' : 'exit'),
    connectFrom: (exit) => fill('connectFrom', exit),
    addNext: (exit) => (exit === '' ? say('addNext') : fill('addNextAfter', exit)),
    goTo: (text) => fill('goTo', text),
    placeHint: (what) => fill('placeHint', what),
    connectHint: (from) => fill('connectHint', from),
    target: (name, at, of) => fill('target', name, at, of),
    changed: () => say('changed'),
    undone: () => say('undone'),
    redone: () => say('redone'),
    copied: (count) => fill('copied', count),
  };
}
