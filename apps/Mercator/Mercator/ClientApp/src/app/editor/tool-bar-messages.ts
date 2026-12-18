import type { ButtonBarMessages } from '@mintplayer/ng-bootstrap/button-bar';
import type { Translate } from './tool-tree';

/** What a sortable list says of a move: the parts of it these texts use. */
interface Move {
  readonly item: string;
  readonly position: number;
  readonly count: number;
  readonly list: string | null;
}

/** The bars' own words in the page's language: their menus, and what a screen reader hears. */
export function barMessages(t: Translate): Partial<ButtonBarMessages> {
  const fill = (key: string, ...values: readonly (string | number)[]): string => t(key).replace(/\{(\d)\}/g, (_, at: string) => String(values[Number(at)] ?? ''));
  const move = (key: string) => (m: Move): string => fill(key, m.item, m.position, m.count, m.list ?? '');
  return {
    more: t('app.barMore'),
    flyoutHint: t('app.barFlyoutHint'),
    flyoutName: (command) => (command === '' ? t('app.barFlyoutEmpty') : fill('app.barFlyoutName', command)),
    makeFlyout: t('app.barMakeFlyout'),
    removeFlyout: t('app.barRemoveFlyout'),
    flyoutAdded: (command) => fill('app.barFlyoutAdded', command),
    flyoutRemoved: (command) => fill('app.barFlyoutRemoved', command),
    instructions: t('app.barInstructions'),
    confirmReset: t('app.barConfirmReset'),
    // A window's only group is called what the window is.
    moveTo: (group, bar) => (bar === null || bar === group ? fill('app.barMoveTo', group) : fill('app.barMoveToWindow', group, bar)),
    moveWithKeys: t('app.barMoveWithKeys'),
    remove: t('app.shortcutsRemove'),
    rename: t('app.fmRename'),
    groupName: t('app.barGroupName'),
    emptyName: t('app.barEmptyName'),
    removeGroup: t('app.barRemoveGroup'),
    confirmRemoveGroup: (group, count) => fill('app.barConfirmRemoveGroup', group, count),
    confirm: t('app.shortcutsRemove'),
    cancel: t('common.cancel'),
    addCommand: (group) => fill('app.barAddCommand', group),
    addGroup: t('app.barAddGroup'),
    reset: t('app.barReset'),
    done: t('app.textDone'),
    filter: t('app.barFilter'),
    noCommands: t('app.barNoCommands'),
    added: (command, group) => fill('app.barAdded', command, group),
    removed: (command, group) => fill('app.barRemoved', command, group),
    groupAdded: (group) => fill('app.barGroupAdded', group),
    groupRenamed: (group) => fill('app.barGroupRenamed', group),
    groupRemoved: (group) => fill('app.barGroupRemoved', group),
    wasReset: t('app.barWasReset'),
    sortable: {
      pickedUp: move('app.barMovePickedUp'),
      moving: move('app.barMoving'),
      moved: move('app.barMoved'),
      cancelled: move('app.barMoveCancelled'),
      refused: move('app.barMoveRefused'),
    },
  };
}
