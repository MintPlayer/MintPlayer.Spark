import type { EditorService } from './editor.service';
import type { PlayerService } from './player.service';

// The keyboard in the editor (docs/mintbeats_PRD.md D13, D18). The number keys are those of the common notation programs: 5 is a quarter.

const LENGTHS: Readonly<Record<string, number>> = { '7': 1, '6': 2, '5': 4, '4': 8, '3': 16, '2': 32 };
const LETTERS = 'cdefgab';

/** Whether a key press belongs to something else on the page: a field, an open dialog, or a button that it presses. */
export function isElsewhere(event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if (target === null) return false;
  if (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], dialog, [role="menu"]') !== null) return true;
  return (event.key === ' ' || event.key === 'Enter') && target.closest('button, a, summary') !== null;
}

/** The keys that do the same in every view: playing, undo and redo. */
export function pressAnywhere(event: KeyboardEvent, editor: EditorService, player: PlayerService): boolean {
  if (event.altKey) return false;
  const key = event.key.toLowerCase();
  if (event.ctrlKey || event.metaKey) {
    if (key === 'z') return done(() => (event.shiftKey ? editor.redo() : editor.undo()));
    return key === 'y' && done(() => editor.redo());
  }
  if (key === ' ') return done(() => (player.isPlaying() ? player.pause() : player.state() === 'paused' ? void player.play() : editor.playFromCaret()));
  return key === 'home' && done(() => editor.toStart());
}

/** The keys that say something else on a tab: digits are frets there, and letters are ways to play. */
function pressOnString(event: KeyboardEvent, key: string, editor: EditorService): boolean {
  if (/^\d$/.test(key)) return done(() => editor.digit(Number(key)));
  switch (key) {
    case 'ArrowUp':
      return done(() => (event.shiftKey ? editor.raise(1, 'semitone') : editor.walkString(-1)));
    case 'ArrowDown':
      return done(() => (event.shiftKey ? editor.raise(-1, 'semitone') : editor.walkString(1)));
    case '+':
      return done(() => editor.stepLength(1));
    case '-':
      return done(() => editor.stepLength(-1));
    case 'h':
      return done(() => editor.toggleTechnique('hammer'));
    case 's':
      return done(() => editor.toggleTechnique(event.shiftKey ? 'shift' : 'slide'));
    case 'b':
      return done(() => editor.toggleTechnique('bend'));
    case 'v':
      return done(() => editor.toggleTechnique('vibrato'));
    case 'p':
      return done(() => editor.toggleTechnique('mute'));
    default:
      return false;
  }
}

/** Does what the key says. False: it says nothing here, and the browser goes on with it. Copying and pasting go by the browser's own events. */
export function press(event: KeyboardEvent, editor: EditorService, player: PlayerService): boolean {
  if (pressAnywhere(event, editor, player)) return true;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.ctrlKey || event.metaKey) {
    if (event.altKey) return false;
    if (key === 'a') return done(() => editor.selectAll());
    if (key === 'ArrowUp') return done(() => editor.raise(12, 'semitone'));
    if (key === 'ArrowDown') return done(() => editor.raise(-12, 'semitone'));
    if (key === 'ArrowLeft') return done(() => editor.walkBar(-1));
    if (key === 'ArrowRight') return done(() => editor.walkBar(1));
    if (key === 'Home') return done(() => editor.toStart());
    return false;
  }
  if (event.altKey) {
    // With Shift too a note goes to another string.
    if (event.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown')) return done(() => editor.moveString(key === 'ArrowUp' ? -1 : 1));
    if (key === 'ArrowUp') return done(() => editor.walkStaff(-1));
    if (key === 'ArrowDown') return done(() => editor.walkStaff(1));
    return false;
  }
  if (editor.string() !== null) {
    if (pressOnString(event, key, editor)) return true;
    // A letter names no string.
    if (key.length === 1 && LETTERS.includes(key)) return false;
  }
  const letter = LETTERS.indexOf(key);
  if (key.length === 1 && letter >= 0) return done(() => editor.letter(letter, event.shiftKey));
  if (Object.hasOwn(LENGTHS, key)) return done(() => editor.chooseLength(LENGTHS[key]));
  switch (key) {
    case 'ArrowLeft':
      return done(() => editor.walk(-1, event.shiftKey));
    case 'ArrowRight':
      return done(() => editor.walk(1, event.shiftKey));
    case 'ArrowUp':
      return done(() => editor.raise(1, event.shiftKey ? 'semitone' : 'step'));
    case 'ArrowDown':
      return done(() => editor.raise(-1, event.shiftKey ? 'semitone' : 'step'));
    case 'Delete':
      return done(() => editor.remove());
    case 'Backspace':
      return done(() => editor.remove(true));
    case '.':
      return done(() => editor.chooseDots(editor.pen().dots === 1 ? 0 : 1));
    case '0':
    case 'r':
      return done(() => editor.rest());
    case '+':
      return done(() => editor.chooseAlter(1));
    case '-':
      return done(() => editor.chooseAlter(-1));
    case '=':
      return done(() => editor.chooseAlter(0));
    case 't':
      return done(() => editor.setPen({ triplet: !editor.pen().triplet }));
    case 's':
      return done(() => editor.slur());
    case 'v':
      return done(() => editor.setPen({ voice: 1 - editor.pen().voice }));
    case 'n':
      return done(() => editor.setTool(editor.tool() === 'write' ? 'select' : 'write'));
    case 'Escape':
      return done(() => {
        editor.aim(null);
        editor.selection.set(null);
      });
    default:
      return false;
  }
}

function done(work: () => void): true {
  work();
  return true;
}
