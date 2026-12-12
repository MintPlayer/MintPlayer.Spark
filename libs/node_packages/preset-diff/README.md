# @mintplayer/preset-diff

Let users rearrange what your app ships as a preset, and keep improving the preset. You store only what a user changed.
When a later version adds, moves or removes something, every user gets it, except where they decided otherwise.

It works on an **ordered tree**: tool windows with groups and buttons, a menu, a sidebar, a list of columns. It has no
dependencies and no user interface, and it runs in a page, a worker or on a server.

```ts
import { diffTree, resolveTree, type PresetNode } from '@mintplayer/preset-diff';

interface Item { readonly label: string; readonly command?: string }

const preset: PresetNode<Item>[] = [
  { id: 'draw', data: { label: 'Draw' }, children: [
    { id: 'cmd:line', data: { label: 'Line', command: 'line' } },
    { id: 'cmd:arc', data: { label: 'Arc', command: 'arc' } },
  ] },
];

// What the user sees: the preset with their stored changes over it.
const { tree, unused } = resolveTree(preset, stored);

// After an edit, whatever it was: the shortest diff from the preset to the new tree. Store this.
const changes = diffTree(preset, edited, { unused });
```

## Ids

Every node needs an id that is unique in the whole tree. **Never reuse or rename an id you shipped:** a stored change
names a node by it. Give the nodes a user makes an id that can't clash with a later one of yours, such as `u-` and a
random part.

Using an id twice in a tree throws. It is the one thing that does.

## The stored changes

Plain JSON, one entry per node the user touched:

| Entry | Meaning |
|---|---|
| `{ op: 'remove', id }` | A preset node the user took away, with all that still stood in it. |
| `{ op: 'place', id, parent, after, before }` | A preset node the user moved. |
| `{ op: 'place', id, parent, after, before, data }` | A node the user made. |
| `{ op: 'set', id, data }` | The fields of a preset node's data that the user changed. |

- The diff is computed from the result, not recorded. A change the user took back leaves no trace, and the diff doesn't
  grow with use.
- One node that moved is one entry. The siblings it passed are not written, so they keep following the preset.
- `null` and a missing field mean the same, so your server may send either.

## When the preset changes

- **A new node** appears where the preset has it, also between a user's own nodes. In something the user removed, it stays
  out.
- **A node you dropped** goes, and a change that named it is ignored.
- **A moved node whose neighbour is gone** takes its place by the other neighbour, or else stands at the end.

`resolveTree` never trusts the stored changes. Whatever doesn't fit (an unknown node, a node inside itself, two changes to
one node, nonsense) is ignored and returned in `unused`. Pass that to `diffTree`, and it is written back. So an older
version of your app doesn't lose what a newer one stored.

## Resetting a part

```ts
isNodeChanged(preset, tree, 'draw'); // is there anything to reset in this window?
resetNode(preset, tree, 'draw');     // the tree, with that window's inside as the preset has it
```

`resetNode` brings back what the user took out of the node, removes what they made in it, and sends what they moved into it
back to its own place. The node keeps its own place and data. To reset everything, use the preset itself.
