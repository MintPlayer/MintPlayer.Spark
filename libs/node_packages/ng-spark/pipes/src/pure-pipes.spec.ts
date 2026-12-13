import { beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { AS_DETAIL_ROW_KEY } from '@mintplayer/ng-spark/models';
import { ArrayValuePipe } from './array-value.pipe';
import { AsDetailCellValuePipe } from './as-detail-cell-value.pipe';
import { AsDetailColumnsPipe } from './as-detail-columns.pipe';
import { AsDetailTypePipe } from './as-detail-type.pipe';
import { AttributeValuePipe } from './attribute-value.pipe';
import { OrDashPipe } from './or-dash.pipe';
import { CanCreateDetailRowPipe } from './can-create-detail-row.pipe';
import { CanDeleteDetailRowPipe } from './can-delete-detail-row.pipe';
import { CanEditDetailRowPipe } from './can-edit-detail-row.pipe';
import { ErrorForAttributePipe } from './error-for-attribute.pipe';
import { InlineRefOptionsPipe } from './inline-ref-options.pipe';
import { InputTypePipe } from './input-type.pipe';
import { LookupDisplayTypePipe } from './lookup-display-type.pipe';
import { LookupDisplayValuePipe } from './lookup-display-value.pipe';
import { LookupOptionsPipe } from './lookup-options.pipe';
import { RawAttributeValuePipe } from './raw-attribute-value.pipe';
import { ReferenceAttrValuePipe } from './reference-attr-value.pipe';
import { ReferenceLinkRoutePipe } from './reference-link-route.pipe';
import { ResolveTranslationPipe } from './resolve-translation.pipe';
import { RouterLinkPipe } from './router-link.pipe';
import { AS_DETAIL_BREADCRUMBS_KEY, ELookupDisplayType, AS_DETAIL_SELF_BREADCRUMB_KEY } from '@mintplayer/ng-spark/models';

// ---------------------------------------------------------------------------
// arrayValue
// ---------------------------------------------------------------------------
describe('ArrayValuePipe', () => {
  const pipe = new ArrayValuePipe();

  it('returns the array value of an attribute', () => {
    const item = { attributes: [{ name: 'rows', value: [{ a: 1 }, { a: 2 }] }] } as any;
    expect(pipe.transform('rows', item)).toEqual([{ a: 1 }, { a: 2 }]);
  });

  it('returns empty array when attribute missing', () => {
    expect(pipe.transform('rows', { attributes: [] } as any)).toEqual([]);
  });

  it('returns empty array when value is not an array', () => {
    const item = { attributes: [{ name: 'rows', value: 'not-array' }] } as any;
    expect(pipe.transform('rows', item)).toEqual([]);
  });

  it('returns empty array when item is null', () => {
    expect(pipe.transform('rows', null)).toEqual([]);
  });

  it('flattens AsDetail array attribute from attr.objects (server wire shape)', () => {
    const item = {
      attributes: [{
        name: 'EventMappings',
        dataType: 'AsDetail',
        isArray: true,
        value: null,
        objects: [
          { attributes: [{ name: 'WebhookEvent', value: 'IssuesOpened' }, { name: 'AutoAddToProject', value: true }] },
          { attributes: [{ name: 'WebhookEvent', value: 'PullRequestMerged' }, { name: 'AutoAddToProject', value: false }] },
        ],
      }]
    } as any;
    expect(pipe.transform('EventMappings', item)).toEqual([
      { WebhookEvent: 'IssuesOpened', AutoAddToProject: true },
      { WebhookEvent: 'PullRequestMerged', AutoAddToProject: false },
    ]);
  });

  it('returns empty array for AsDetail array with null objects', () => {
    const item = {
      attributes: [{ name: 'EventMappings', dataType: 'AsDetail', isArray: true, value: null, objects: null }]
    } as any;
    expect(pipe.transform('EventMappings', item)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// asDetailCellValue
// ---------------------------------------------------------------------------
describe('AsDetailCellValuePipe', () => {
  const pipe = new AsDetailCellValuePipe();

  it('returns empty string for null cell value', () => {
    expect(pipe.transform({ City: null }, { name: 'addr' } as any, { name: 'City', dataType: 'string' } as any, {})).toBe('');
  });

  it('shows the text of a lookup value, and the key itself when the lookup is not there or does not know it', () => {
    const col = { name: 'Action', dataType: 'string', lookupReferenceType: 'Actions' } as any;
    const lookups = { Actions: { name: 'Actions', values: [{ key: 'Start', values: { en: 'Begin a line' }, isActive: true }] } } as any;
    const words = { name: 'Words' } as any;
    expect(pipe.transform({ Action: 'Start' }, words, col, {}, null, lookups)).toBe('Begin a line');
    expect(pipe.transform({ Action: 'Other' }, words, col, {}, null, lookups)).toBe('Other');
    expect(pipe.transform({ Action: 'Start' }, words, col, {})).toBe('Start');
    expect(pipe.transform({ Action: null }, words, col, {}, null, lookups)).toBe('');
  });

  describe('a Reference cell on the edit form (D10)', () => {
    // The form's rows carry no breadcrumbs; the loaded labels sit beside them, keyed by row key.
    const refCol = { name: 'CompanyId', dataType: 'Reference', query: 'CompanyQuery' } as any;
    const rowsAttr = { name: 'Rows' } as any;
    const options = { Rows: { CompanyId: [{ id: 'companies/1', breadcrumb: 'Acme', values: [] }] } } as any;
    const loadedRows = { 'rows/a': { CompanyId: { value: 'companies/500', breadcrumb: 'Umbrella' } } };
    const row = (value: string, key: string) => ({ CompanyId: value, [AS_DETAIL_ROW_KEY]: key });

    it('shows the server label for a loaded value outside the options', () => {
      expect(pipe.transform(row('companies/500', 'rows/a'), rowsAttr, refCol, options, loadedRows)).toBe('Umbrella');
    });

    it('shows the option label once the cell is edited, and the server label after changing back', () => {
      expect(pipe.transform(row('companies/1', 'rows/a'), rowsAttr, refCol, options, loadedRows)).toBe('Acme');
      expect(pipe.transform(row('companies/500', 'rows/a'), rowsAttr, refCol, options, loadedRows)).toBe('Umbrella');
    });

    it('gives a new row option labels only, and the id when there is none', () => {
      expect(pipe.transform(row('companies/1', 'rows/new'), rowsAttr, refCol, options, loadedRows)).toBe('Acme');
      expect(pipe.transform(row('companies/500', 'rows/new'), rowsAttr, refCol, options, loadedRows)).toBe('companies/500');
      // A keyless row (its type has no value key) cannot be matched either.
      expect(pipe.transform({ CompanyId: 'companies/500' }, rowsAttr, refCol, options, loadedRows)).toBe('companies/500');
    });
  });

  /**
   * The pipe returns the COLUMN'S type, not a string. `spark-grid-cell` branches on the column type
   * and inspects the value — `[checked]="display() === true"`, `[indeterminate]="display() == null"`
   * — so a stringified cell made a detail page render unticked boxes for rows whose edit form
   * showed them ticked.
   */
  const boolCol = { name: 'Enabled', dataType: 'boolean' } as any;
  const parent = { name: 'rules' } as any;

  it('returns a true boolean as true, not "true"', () => {
    expect(pipe.transform({ Enabled: true }, parent, boolCol, {})).toBe(true);
  });

  /**
   * `false` used to be right by accident: `'false'` is not `=== true`, so it rendered unchecked for
   * entirely the wrong reason — and would have kept passing a test that only checked `false`.
   */
  it('returns an explicit false as false', () => {
    expect(pipe.transform({ Enabled: false }, parent, boolCol, {})).toBe(false);
  });

  /**
   * The nullable case, and the one that was actively misleading rather than merely wrong: a `bool?`
   * with no value became `''`, which is not `== null`, so the checkbox rendered unchecked AND
   * determinate — asserting the value was false.
   */
  it('returns an unset nullable boolean as null, so it can render indeterminate', () => {
    expect(pipe.transform({ Enabled: null }, parent, boolCol, {})).toBe(null);
    expect(pipe.transform({}, parent, boolCol, {})).toBe(null);
  });

  it('does not mistake a truthy non-boolean for true', () => {
    expect(pipe.transform({ Enabled: 'yes' }, parent, boolCol, {})).toBe(null);
  });

  const numberCol = { name: 'Count', dataType: 'number' } as any;

  it('returns a number cell as a number', () => {
    expect(pipe.transform({ Count: 42 }, parent, numberCol, {})).toBe(42);
  });

  /**
   * Zero is the number equivalent of the nullable-boolean trap: the old `if (value == null)` guard
   * passed it through to `String(0)` = `'0'`, which renders the same — but a consumer testing
   * truthiness would treat `'0'` and `0` alike and both as present, while `''` and `0` are the
   * distinction that actually matters.
   */
  it('keeps zero distinct from no value', () => {
    expect(pipe.transform({ Count: 0 }, parent, numberCol, {})).toBe(0);
    expect(pipe.transform({ Count: null }, parent, numberCol, {})).toBe(null);
  });

  it('returns a non-numeric value in a number column as text rather than NaN', () => {
    expect(pipe.transform({ Count: 'n/a' }, parent, numberCol, {})).toBe('n/a');
  });

  /**
   * `date` / `datetime` return a real Date, so `spark-grid-cell` can format them in one place for
   * both grids. Previously the raw ISO string was printed verbatim into the table cell.
   */
  it('parses a datetime cell into a Date', () => {
    const col = { name: 'When', dataType: 'datetime' } as any;
    const result = pipe.transform({ When: '2026-09-07T13:25:57.000Z' }, parent, col, {});
    expect(result).toBeInstanceOf(Date);
    expect((result as Date).toISOString()).toBe('2026-09-07T13:25:57.000Z');
  });

  it('parses a date cell into a Date', () => {
    const col = { name: 'On', dataType: 'date' } as any;
    expect(pipe.transform({ On: '2026-09-07' }, parent, col, {})).toBeInstanceOf(Date);
  });

  it('returns null for an absent date rather than an empty string', () => {
    const col = { name: 'On', dataType: 'date' } as any;
    expect(pipe.transform({ On: null }, parent, col, {})).toBe(null);
  });

  /**
   * An unparseable date keeps its own text. `Invalid Date` would hide the value that is stored,
   * which is the opposite of what a cell is for.
   */
  it('falls back to text for an unparseable date', () => {
    const col = { name: 'On', dataType: 'date' } as any;
    expect(pipe.transform({ On: 'not a date' }, parent, col, {})).toBe('not a date');
  });

  it('returns the raw value for non-reference cells', () => {
    expect(pipe.transform({ City: 'Brussels' }, { name: 'addr' } as any, { name: 'City', dataType: 'string' } as any, {})).toBe('Brussels');
  });

  /**
   * A nested-AsDetail COLUMN's value is an inner dict, so `String(value)` produced the literal
   * "[object Object]". Same root cause as the edit-form bug: the label only the server can resolve
   * was being discarded while flattening.
   */
  it('renders a nested AsDetail cell from the server breadcrumb, not [object Object]', () => {
    const col = { name: 'Address', dataType: 'AsDetail', asDetailType: 'HR.Entities.Address' } as any;
    const row = { Address: { Street: 'Voorbeeldlaan 2', [AS_DETAIL_SELF_BREADCRUMB_KEY]: 'Voorbeeldlaan 2, 1000 Brussel' } };

    expect(pipe.transform(row, { name: 'addr' } as any, col, {})).toBe('Voorbeeldlaan 2, 1000 Brussel');
  });

  it('renders an empty nested AsDetail cell as blank rather than the type-name placeholder', () => {
    const col = { name: 'Address', dataType: 'AsDetail', asDetailType: 'HR.Entities.Address' } as any;
    const row = { Address: { [AS_DETAIL_SELF_BREADCRUMB_KEY]: 'Address' } };

    expect(pipe.transform(row, { name: 'addr' } as any, col, {})).toBe('');
  });

  it('resolves Reference value via asDetailRefOptions breadcrumb', () => {
    const refOptions = { addr: { Country: [{ id: 'BE', breadcrumb: 'Belgium', name: 'BE' } as any] } };
    const result = pipe.transform(
      { Country: 'BE' },
      { name: 'addr' } as any,
      { name: 'Country', dataType: 'Reference', query: 'countries' } as any,
      refOptions);
    expect(result).toBe('Belgium');
  });

  it('falls back to raw value when reference id not found in options', () => {
    const result = pipe.transform(
      { Country: 'XX' },
      { name: 'addr' } as any,
      { name: 'Country', dataType: 'Reference', query: 'countries' } as any,
      { addr: { Country: [] } });
    expect(result).toBe('XX');
  });

  it('prefers the server breadcrumb over the options page (issue #185)', () => {
    // The id is NOT on the options page, but the server resolved it by id — must still render.
    const result = pipe.transform(
      { ArtistId: 'Artists/40', [AS_DETAIL_BREADCRUMBS_KEY]: { ArtistId: 'Logic' } },
      { name: 'Artists' } as any,
      { name: 'ArtistId', dataType: 'Reference', query: 'GetArtists' } as any,
      { Artists: { ArtistId: [{ id: 'Artists/41', breadcrumb: 'Alessia Cara', name: 'Artists/41' } as any] } });
    expect(result).toBe('Logic');
  });

  it('still uses the options page when no server breadcrumb is present', () => {
    const result = pipe.transform(
      { ArtistId: 'Artists/41', [AS_DETAIL_BREADCRUMBS_KEY]: {} },
      { name: 'Artists' } as any,
      { name: 'ArtistId', dataType: 'Reference', query: 'GetArtists' } as any,
      { Artists: { ArtistId: [{ id: 'Artists/41', breadcrumb: 'Alessia Cara', name: 'Artists/41' } as any] } });
    expect(result).toBe('Alessia Cara');
  });
});

// ---------------------------------------------------------------------------
// asDetailColumns
// ---------------------------------------------------------------------------
describe('AsDetailColumnsPipe', () => {
  const pipe = new AsDetailColumnsPipe();

  it('returns visible attributes sorted by order', () => {
    const types = {
      addr: {
        attributes: [
          { name: 'City', order: 2 },
          { name: 'Hidden', order: 1, showedOn: 'None' },
          { name: 'Street', order: 1 },
        ],
      },
    } as any;
    const result = pipe.transform({ name: 'addr' } as any, types);
    expect(result.map(c => c.name)).toEqual(['Street', 'City']);
  });

  it('leaves out an attribute the row type shows nowhere (showedOn None, #264)', () => {
    const types = {
      addr: {
        attributes: [
          { name: 'Street', order: 1, showedOn: 'PersistentObject' },
          { name: 'Geo', order: 2, showedOn: 'None' },
          { name: 'Zip', order: 3, showedOn: 0 },
        ],
      },
    } as any;
    expect(pipe.transform({ name: 'addr' } as any, types).map(c => c.name)).toEqual(['Street']);
  });

  it('returns empty when type not found', () => {
    expect(pipe.transform({ name: 'addr' } as any, {})).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// asDetailType
// ---------------------------------------------------------------------------
describe('AsDetailTypePipe', () => {
  const pipe = new AsDetailTypePipe();

  it('returns the matching type', () => {
    const type = { id: '1', name: 'Address' } as any;
    expect(pipe.transform({ name: 'addr' } as any, { addr: type })).toBe(type);
  });

  it('returns null when not found', () => {
    expect(pipe.transform({ name: 'addr' } as any, {})).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// attributeValue (covers most decision branches; complex pipe)
// ---------------------------------------------------------------------------
describe('AttributeValuePipe', () => {
  const pipe = new AttributeValuePipe();

  it('returns empty string when item is null', () => {
    expect(pipe.transform('Name', null, null, {}, [])).toBe('');
  });

  it('returns breadcrumb when present', () => {
    const item = { attributes: [{ name: 'Owner', value: 'people/1', breadcrumb: 'Alice' }] } as any;
    expect(pipe.transform('Owner', item, null, {}, [])).toBe('Alice');
  });

  it('formats AsDetail array as count summary (plural)', () => {
    const item = { attributes: [{ name: 'Jobs', isArray: true, objects: [{}, {}, {}] }] } as any;
    const entityType = { attributes: [{ name: 'Jobs', dataType: 'AsDetail' }] } as any;
    expect(pipe.transform('Jobs', item, entityType, {}, [])).toBe('3 items');
  });

  it('formats AsDetail array singular', () => {
    const item = { attributes: [{ name: 'Jobs', isArray: true, objects: [{}] }] } as any;
    const entityType = { attributes: [{ name: 'Jobs', dataType: 'AsDetail' }] } as any;
    expect(pipe.transform('Jobs', item, entityType, {}, [])).toBe('1 item');
  });

  it('resolves lookup reference value via translation', () => {
    const item = { attributes: [{ name: 'Status', value: 'active' }] } as any;
    const entityType = { attributes: [{ name: 'Status', lookupReferenceType: 'StatusRef' }] } as any;
    const lookupRefOptions = {
      StatusRef: { values: [{ key: 'active', values: { en: 'Active', fr: 'Actif' } }] },
    } as any;
    expect(pipe.transform('Status', item, entityType, lookupRefOptions, [])).toBe('Active');
  });

  it('returns raw value as fallback', () => {
    const item = { attributes: [{ name: 'Name', value: 'Acme' }] } as any;
    expect(pipe.transform('Name', item, null, {}, [])).toBe('Acme');
  });
});

// ---------------------------------------------------------------------------
// canCreateDetailRow / canDeleteDetailRow
// ---------------------------------------------------------------------------
describe('CanCreateDetailRowPipe', () => {
  const pipe = new CanCreateDetailRowPipe();
  it('returns the canCreate permission', () => {
    expect(pipe.transform({ name: 'rows' } as any, { rows: { canCreate: false } as any })).toBe(false);
  });
  // Fail closed. The save path enforces New/{RowType} now, so a missing entry must not render a
  // button whose save is refused -- and a missing entry means the permission was never established,
  // which is not the same as permission granted.
  it('defaults to false when no permission entry exists', () => {
    expect(pipe.transform({ name: 'rows' } as any, {})).toBe(false);
  });
});

describe('CanDeleteDetailRowPipe', () => {
  const pipe = new CanDeleteDetailRowPipe();
  it('returns the canDelete permission', () => {
    expect(pipe.transform({ name: 'rows' } as any, { rows: { canDelete: true } as any })).toBe(true);
  });
  it('defaults to false when no permission entry exists', () => {
    expect(pipe.transform({ name: 'rows' } as any, {})).toBe(false);
  });
});

// #387 — the third of the family. The server has answered `canEdit` all along; nothing read it for
// the row path, so the form offered an edit the save would silently undo.
describe('CanEditDetailRowPipe', () => {
  const pipe = new CanEditDetailRowPipe();

  it('returns the canEdit permission', () => {
    expect(pipe.transform({ name: 'rows' } as any, { rows: { canEdit: true } as any })).toBe(true);
  });

  it('gates the row when canEdit is false', () => {
    expect(pipe.transform({ name: 'rows' } as any, { rows: { canEdit: false } as any })).toBe(false);
  });

  // Fail closed, matching its siblings. A missing entry means the row type's permissions were never
  // fetched -- which is the #385 condition -- not that the caller may edit.
  it('defaults to false when no permission entry exists', () => {
    expect(pipe.transform({ name: 'rows' } as any, {})).toBe(false);
  });

  // Guard against reading the wrong flag: canCreate and canDelete must not stand in for canEdit.
  it('does not confuse canEdit with its siblings', () => {
    const perms = { rows: { canCreate: true, canDelete: true, canEdit: false } as any };
    expect(pipe.transform({ name: 'rows' } as any, perms)).toBe(false);
  });

  it('keys on the attribute name, not the first entry', () => {
    const perms = { other: { canEdit: true } as any, rows: { canEdit: false } as any };
    expect(pipe.transform({ name: 'rows' } as any, perms)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// errorForAttribute
// ---------------------------------------------------------------------------
describe('ErrorForAttributePipe', () => {
  const pipe = new ErrorForAttributePipe();
  it('returns the resolved error message for the attribute', () => {
    const errors = [{ attributeName: 'Email', errorMessage: { en: 'Invalid email' } } as any];
    expect(pipe.transform('Email', errors)).toBe('Invalid email');
  });
  it('returns null when no error matches', () => {
    expect(pipe.transform('Email', [])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// inlineRefOptions
// ---------------------------------------------------------------------------
describe('InlineRefOptionsPipe', () => {
  const pipe = new InlineRefOptionsPipe();
  it('returns the nested option list', () => {
    const opts = { addr: { Country: [{ id: '1' } as any] } };
    expect(pipe.transform({ name: 'addr' } as any, { name: 'Country' } as any, opts)).toEqual([{ id: '1' }]);
  });
  it('returns empty when no entry', () => {
    expect(pipe.transform({ name: 'addr' } as any, { name: 'Country' } as any, {})).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// inputType
// ---------------------------------------------------------------------------
describe('InputTypePipe', () => {
  const pipe = new InputTypePipe();
  it.each([
    ['number', 'number'],
    ['decimal', 'number'],
    ['boolean', 'checkbox'],
    ['datetime', 'datetime-local'],
    ['date', 'date'],
    ['color', 'color'],
    ['string', 'text'],
    ['unknown-type', 'text'],
    // #327 §9.1, #700. These hold a URL, so they get the browser's url validation and keyboard. A file attribute reaches
    // the default input only as a string (a stored file has its own renderer); the old `image` presentation is gone.
    ['url', 'url'],
    ['Image', 'url'],
    ['BinaryFile', 'url'],
    ['image', 'text'],
  ])('maps %s → %s', (input, expected) => {
    expect(pipe.transform(input)).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
// lookupDisplayType
// ---------------------------------------------------------------------------
describe('LookupDisplayTypePipe', () => {
  const pipe = new LookupDisplayTypePipe();
  it('returns the lookup ref displayType', () => {
    const opts = { StatusRef: { displayType: ELookupDisplayType.Modal } } as any;
    expect(pipe.transform({ lookupReferenceType: 'StatusRef' } as any, opts)).toBe(ELookupDisplayType.Modal);
  });
  it('defaults to Dropdown when no lookupReferenceType', () => {
    expect(pipe.transform({} as any, {})).toBe(ELookupDisplayType.Dropdown);
  });
});

// ---------------------------------------------------------------------------
// lookupDisplayValue
// ---------------------------------------------------------------------------
describe('LookupDisplayValuePipe', () => {
  const pipe = new LookupDisplayValuePipe();
  it('returns the resolved translation for the selected key', () => {
    const opts = {
      StatusRef: { values: [{ key: 'active', isActive: true, values: { en: 'Active' } }] },
    } as any;
    expect(pipe.transform({ name: 'Status', lookupReferenceType: 'StatusRef' } as any, { Status: 'active' }, opts)).toBe('Active');
  });
  it('returns empty string when value is missing', () => {
    expect(pipe.transform({ name: 'Status' } as any, {}, {})).toBe('');
  });
  it('returns the raw key when selection not found in options', () => {
    expect(pipe.transform({ name: 'Status', lookupReferenceType: 'X' } as any, { Status: 'foo' }, { X: { values: [] } } as any)).toBe('foo');
  });
});

// ---------------------------------------------------------------------------
// lookupOptions
// ---------------------------------------------------------------------------
describe('LookupOptionsPipe', () => {
  const pipe = new LookupOptionsPipe();
  it('returns active values', () => {
    const opts = {
      StatusRef: {
        values: [
          { key: 'a', isActive: true },
          { key: 'b', isActive: false },
          { key: 'c', isActive: true },
        ],
      },
    } as any;
    const result = pipe.transform({ lookupReferenceType: 'StatusRef' } as any, opts);
    expect(result.map(v => v.key)).toEqual(['a', 'c']);
  });

  it('returns empty when no lookupReferenceType', () => {
    expect(pipe.transform({} as any, {})).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// rawAttributeValue
// ---------------------------------------------------------------------------
describe('RawAttributeValuePipe', () => {
  const pipe = new RawAttributeValuePipe();
  it('returns the raw value', () => {
    const item = { attributes: [{ name: 'X', value: 42 }] } as any;
    expect(pipe.transform('X', item)).toBe(42);
  });
  it('returns undefined when not found', () => {
    expect(pipe.transform('X', { attributes: [] } as any)).toBeUndefined();
  });
  it('handles null item', () => {
    expect(pipe.transform('X', null)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// referenceAttrValue
// ---------------------------------------------------------------------------
describe('ReferenceAttrValuePipe', () => {
  const pipe = new ReferenceAttrValuePipe();
  it('prefers breadcrumb over raw value', () => {
    const item = { attributes: [{ name: 'Owner', value: 'p/1', breadcrumb: 'Alice' }] } as any;
    expect(pipe.transform(item, 'Owner')).toBe('Alice');
  });
  it('falls back to raw value when breadcrumb absent', () => {
    const item = { attributes: [{ name: 'Owner', value: 'p/1' }] } as any;
    expect(pipe.transform(item, 'Owner')).toBe('p/1');
  });
  it('returns empty when attribute missing', () => {
    expect(pipe.transform({ attributes: [] } as any, 'Owner')).toBe('');
  });

  // The shape the reference picker actually hands it, and the reason the pipe was broken: a
  // QueryResultItem carries `values`, not `attributes`, so `item.attributes.find(...)` threw on
  // every cell and the picker rendered nothing selectable. Every test above uses the
  // PersistentObject shape, which is the one the picker never sends.
  it('reads a QueryResultItem, which has values rather than attributes', () => {
    const row = { id: 'Professions/1', values: [{ key: 'Description', value: '.NET Developer' }] } as any;
    expect(pipe.transform(row, 'Description')).toBe('.NET Developer');
  });
  it('prefers a QueryResultItem cell breadcrumb over its raw value', () => {
    const row = { id: 'p/1', values: [{ key: 'Owner', value: 'p/9', breadcrumb: 'Alice' }] } as any;
    expect(pipe.transform(row, 'Owner')).toBe('Alice');
  });
  it('returns empty for a column the QueryResultItem does not carry', () => {
    expect(pipe.transform({ id: 'p/1', values: [] } as any, 'Owner')).toBe('');
  });
});

// ---------------------------------------------------------------------------
// referenceLinkRoute
// ---------------------------------------------------------------------------
describe('ReferenceLinkRoutePipe', () => {
  let pipe: ReferenceLinkRoutePipe;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    pipe = TestBed.runInInjectionContext(() => new ReferenceLinkRoutePipe());
  });
  it("parses a route template's path, so routerLink does not encode its encoded id again (#602)", () => {
    const types = [{ id: 't1', clrType: 'TestApp.Car', alias: 'car', route: '/cars/{id}/{slug}' }] as any;
    const tree = pipe.transform('TestApp.Car', 'Cars/1', types);
    expect(tree).toBeInstanceOf(UrlTree);
    expect(TestBed.inject(Router).serializeUrl(tree as UrlTree)).toBe('/cars/Cars%2F1');
  });
  it('builds /po/{alias}/{id} route', () => {
    const types = [{ id: 't1', clrType: 'TestApp.Person', alias: 'person' }] as any;
    expect(pipe.transform('TestApp.Person', 'people/1', types)).toEqual(['/po', 'person', 'people/1']);
  });
  it('falls back to id when alias missing', () => {
    const types = [{ id: 't1', clrType: 'TestApp.Person' }] as any;
    expect(pipe.transform('TestApp.Person', 'people/1', types)).toEqual(['/po', 't1', 'people/1']);
  });
  it('returns null when target type not found', () => {
    expect(pipe.transform('Unknown', 'p/1', [])).toBeNull();
  });
  it('returns null when referenceId is empty', () => {
    expect(pipe.transform('TestApp.Person', null, [])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// resolveTranslation
// ---------------------------------------------------------------------------
describe('ResolveTranslationPipe', () => {
  const pipe = new ResolveTranslationPipe();
  it('resolves a TranslatedString', () => {
    expect(pipe.transform({ en: 'Hello' } as any)).toBe('Hello');
  });
  it('returns the fallback when value is undefined', () => {
    expect(pipe.transform(undefined, 'fallback')).toBe('fallback');
  });
  it('returns empty string when no value and no fallback', () => {
    expect(pipe.transform(undefined)).toBe('');
  });
});

// ---------------------------------------------------------------------------
// routerLink
// ---------------------------------------------------------------------------
describe('RouterLinkPipe', () => {
  const pipe = new RouterLinkPipe();
  it('builds /query/{alias} for query units', () => {
    expect(pipe.transform({ type: 'query', alias: 'cars' } as any)).toEqual(['/query', 'cars']);
  });
  it('builds /po/{alias} for persistentObject units', () => {
    expect(pipe.transform({ type: 'persistentObject', alias: 'person' } as any)).toEqual(['/po', 'person']);
  });
  it('builds /po/{alias}/{objectId} for persistentObject units with an objectId', () => {
    expect(pipe.transform({ type: 'persistentObject', alias: 'start-page', objectId: 'start' } as any))
      .toEqual(['/po', 'start-page', 'start']);
  });
  it('falls back to /po/{persistentObjectId}/{objectId} when alias missing', () => {
    expect(pipe.transform({ type: 'persistentObject', persistentObjectId: 'po-uuid', objectId: 'home' } as any))
      .toEqual(['/po', 'po-uuid', 'home']);
  });
  it('falls back to /query/{queryId} when alias missing', () => {
    expect(pipe.transform({ type: 'query', queryId: 'q-uuid' } as any)).toEqual(['/query', 'q-uuid']);
  });
  it('returns null for url units (external anchor, not a router link)', () => {
    expect(pipe.transform({ type: 'url', url: 'https://status.example.com' } as any)).toBeNull();
  });
  it('is exact on type casing: "Query" is not a query unit', () => {
    // The server's loader canonicalizes casing; tolerating variants here would mask its absence.
    expect(pipe.transform({ type: 'Query', alias: 'cars' } as any)).toEqual(['/']);
  });
  it('returns / for unknown type', () => {
    expect(pipe.transform({ type: 'unknown' } as any)).toEqual(['/']);
  });
});

describe('OrDashPipe', () => {
  const pipe = new OrDashPipe();

  it('keeps the falsy values that are data: 0 and false', () => {
    expect(pipe.transform(0)).toBe(0);
    expect(pipe.transform(false)).toBe(false);
    expect(pipe.transform('0')).toBe('0');
  });

  it('shows - for null, undefined and an empty or blank string', () => {
    expect(pipe.transform(null)).toBe('-');
    expect(pipe.transform(undefined)).toBe('-');
    expect(pipe.transform('')).toBe('-');
    expect(pipe.transform('  ')).toBe('-');
    expect(pipe.transform('x')).toBe('x');
  });
});
