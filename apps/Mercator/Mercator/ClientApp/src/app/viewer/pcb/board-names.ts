// What a board and an implementation are called where they have no name of their own (docs/mercator_multi_board_PRD.md D2): the editor's tabs, the
// links' forms, the project page and the lists say it the same way.

type Text = (key: string) => string;

const numbered = (text: Text, key: string, at: number): string => text(key).replace('{n}', String(at + 1));

/** A board's name among its implementation's: its own, else "PCB layout" for the only one and "Board 2" for one among others. */
export function boardName(text: Text, { id, name }: { readonly id: number; readonly name: string }, boards: readonly { readonly id: number }[]): string {
  if (name !== '') return name;
  return boards.length < 2 ? text('app.pcbLayoutTab') : numbered(text, 'app.pcbBoardNumber', boards.findIndex((board) => board.id === id));
}

/** An implementation's name: its own, else its number. */
export const implementationName = (text: Text, name: string, at: number): string => (name !== '' ? name : numbered(text, 'app.pcbImplementationNumber', at));
