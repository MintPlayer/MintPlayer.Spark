import { PersistentObjectAttribute } from './persistent-object-attribute';
import { PageNotification } from './page-notification';

/**
 * Per-row action affordances (#236 G5). Present only when the entity type has a row-level rule;
 * absent otherwise, so clients fall back to the type-level permissions from
 * `GET /spark/permissions/{type}`.
 *
 * The server computes each value as the intersection of the caller's type-level right and the
 * row rule (#243) — a present block never claims more than the permissions endpoint would, so
 * letting it override the type-level answer is safe.
 */
export interface PersistentObjectPermissions {
  edit: boolean;
  delete: boolean;
}

export interface PersistentObject {
  id: string;
  name: string;
  objectTypeId: string;
  breadcrumb?: string;
  /**
   * The object's canonical page path (#602), e.g. `/po/song/Songs%2F23/a-sky-full-of-stars`, built by the server
   * from the type's alias, the id, the breadcrumb's slug and the type's `route` template. Link to it as is: the
   * client never computes a slug. Absent when the caller may not read the object or it has no page.
   */
  href?: string;
  /**
   * Optimistic-concurrency token -- RavenDB's change vector for the document behind this object.
   * The server stamps it on every `/po/load` and expects it back on update.
   *
   * ⚠️ The check is opt-in BY PRESENCE of this field. Dropping it does not fail loudly; it makes
   * the save unconditional, so two people editing the same record both succeed and the second
   * silently overwrites the first. That is what used to happen here: `SparkClient` round-tripped
   * the token and got a 409, the browser did not and got last-write-wins, on the same endpoint.
   */
  etag?: string;
  attributes: PersistentObjectAttribute[];
  /**
   * The object stands for several at once (Vidyano's bulk edit, #753 D15): an attribute whose values differ among
   * them says so with `differsInBulkEditMode` and has no value. Set by a client action; the server never sends it.
   */
  isBulkEdit?: boolean;
  /**
   * The object this one is being edited inside: an AsDetail row's owner, or the owner a picker's
   * **Add new** was started from, with its own `parent` in turn (reference add-new PRD D12). Sent as
   * context only; the server re-reads every stored level.
   */
  parent?: PersistentObject | null;
  /** Per-row edit/delete affordances; undefined = fall back to type-level permissions. */
  can?: PersistentObjectPermissions;
  /**
   * Custom actions withheld for THIS object, by name. Absent or empty means every action the
   * caller has the right to is offered.
   *
   * The action catalogue at `/spark/actions/{objectTypeId}` is per TYPE -- it is never told which
   * row is open -- so an action that applies to only some rows cannot be filtered there. The
   * entity's `OnDisableActionsAsync` hook decides on the stored entity, and the answer arrives here
   * -- built-in actions (`Edit`, `Save`, `Delete`) included (#460, D13). The server asks the same
   * hook again at submit and refuses a disabled action with 403.
   */
  disabledActions?: string[];
  /** What the hooks said about this object for its page (#735), drawn as a `<bs-alert>` each. Server-written. */
  notifications?: PageNotification[];
  /**
   * Read-side facts an add-on attached to this object on load, keyed by the add-on (e.g.
   * `{ contribution: { own: true } }` on a contribution row). Server-written; never sent back.
   */
  metadata?: Record<string, any>;
}
