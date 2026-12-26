import { PersistentObject } from './persistent-object';
import type { RefreshedOption } from './refresh-overlay';
import { ShowedOn } from './showed-on';
import { TranslatedString } from './translated-string';
import { ValidationRule } from './validation-rule';

export interface PersistentObjectAttribute {
  id: string;
  name: string;
  label?: TranslatedString;
  /** The model's help text, shown as the (i) hint; a retry prompt's form reads it from here. */
  description?: TranslatedString;
  value?: any;
  dataType: string;
  isArray?: boolean;
  isRequired: boolean;
  isReadOnly: boolean;
  order: number;
  query?: string;
  /**
   * For a Reference: whether the picker offers "Add new" for this object, already narrowed to the caller
   * (false without the `New` right on the referenced type). A retry prompt's form reads it from here. The
   * referenced type is not sent: `/spark/po/new` derives it from the owner type and this attribute's name.
   */
  canAddNewReference?: boolean;
  breadcrumb?: string;
  /**
   * For `dataType === 'Reference'` with `isArray === true`: resolved display label per
   * referenced id (id → breadcrumb), so the UI can render a chip per selected reference.
   * The single-reference counterpart is `breadcrumb`.
   */
  breadcrumbs?: Record<string, string | null>;
  /**
   * Controls on which pages the attribute should be displayed.
   * Query = shown in list views, PersistentObject = shown in detail/edit views.
   * Can be a numeric flag value or a string like "Query, PersistentObject".
   */
  showedOn?: ShowedOn | string;
  isValueChanged?: boolean;
  /**
   * The object is a bulk edit (`PersistentObject.isBulkEdit`) and the objects it stands for differ in this attribute,
   * so `value` is null. Vidyano's name and meaning (#753, D15): the editor shows "Varies", and only an attribute the
   * user changes is written.
   */
  differsInBulkEditMode?: boolean;
  /**
   * The values this attribute may take for this object, set by an action on load, new or refresh: a lookup's or a
   * Reference's candidates replaced. Mirrors the server's `PersistentObjectAttribute.Options`; absent when untouched.
   */
  options?: RefreshedOption[] | null;
  rules: ValidationRule[];
  group?: string;
  /** The LookupReference whose values this attribute takes; absent for any other attribute. A prompt's form is drawn from it. */
  lookupReferenceType?: string | null;
  /** Renderer component name for custom display in detail/list views */
  renderer?: string;
  /** Options passed to the renderer component */
  rendererOptions?: Record<string, any>;

  /**
   * When `dataType === 'AsDetail'` and `isArray === false`: the single nested
   * PersistentObject carrying the detail entity's values. `null` when the field is unset.
   * Mirrors the server's PersistentObjectAttributeAsDetail.Object.
   */
  object?: PersistentObject | null;
  /**
   * When `dataType === 'AsDetail'` and `isArray === true`: the nested PO collection, one
   * per array element. Mirrors PersistentObjectAttributeAsDetail.Objects.
   */
  objects?: PersistentObject[] | null;
  /**
   * CLR type name of the detail entity for AsDetail attributes (e.g. `HR.Entities.Address`).
   * Emitted by the server so the frontend can look up the matching EntityType metadata
   * without re-resolving through `asDetailType` on the schema definition.
   */
  asDetailType?: string;
}
