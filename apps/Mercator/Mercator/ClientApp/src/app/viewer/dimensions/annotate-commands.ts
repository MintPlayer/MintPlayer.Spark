import { DIMENSION_COMMANDS, LEADER_COMMANDS, TABLE_COMMANDS } from '@mintplayer/mercator-snap';

// The commands of dimensions, leaders, labels and tables (annotation PRD D4 to D8), as the viewer's registry and the tool windows list them.

/** Every one of them. */
export const ANNOTATE_COMMANDS = [...DIMENSION_COMMANDS, ...LEADER_COMMANDS, ...TABLE_COMMANDS];

export const ANNOTATE_COMMAND_IDS: ReadonlySet<string> = new Set(ANNOTATE_COMMANDS.map((command) => command.id));

/** The commands that read what the drawing uses before they start (the legend's items are asked of the worker). */
export const LEGEND_COMMAND_IDS: ReadonlySet<string> = new Set(['legend']);

/**
 * The commands that change nothing and open a window of their own: they run without the edit lease, as a tab that only looks may look at
 * the typed numbers and run the check. What the typed numbers panel does to the drawing needs the lease again (`typedNumbersChange`).
 */
export const READING_ANNOTATE_IDS: readonly string[] = ['typedNumbers', 'plotCheck'];

/** The forms that draw a sample with the builder (they get the context). */
export const ANNOTATE_FORMS: ReadonlySet<string> = new Set(['dimStyles', 'dimOverrides', 'leaderStyle']);

/** The ids of the tool windows' groups (`tool-presets.ts`), by what the groups hold. Each id is in one group only. */
export const DIMENSION_GROUP: readonly string[] = ['dimLinear', 'dimAligned', 'dimBaseline', 'dimContinue', 'dimRadius', 'dimDiameter', 'dimAngular', 'dimOrdinate', 'dimArc', 'quickDim'];
export const DIMENSION_EDIT_GROUP: readonly string[] = ['dimText', 'dimTextEdit', 'dimFlip', 'dimStyle', 'dimApplyStyle', 'dimOverride', 'dimDissociate', 'dimReassociate', 'typedNumbers'];
export const LABEL_GROUP: readonly string[] = ['boundaryLabels', 'labelsRefresh'];
export const TABLE_GROUP: readonly string[] = ['coordinateTable', 'coordinatesCsv', 'legend', 'northArrow', 'scaleBar', 'tablesRefresh'];
export const PLOT_CHECK_GROUP: readonly string[] = ['plotCheck'];
