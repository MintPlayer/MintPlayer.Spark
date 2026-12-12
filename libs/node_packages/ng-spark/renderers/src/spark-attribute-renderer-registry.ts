import { inject, InjectionToken, Provider, Type } from '@angular/core';
import { sparkFeature, SparkFeature, SparkFeatureOrder } from '@mintplayer/ng-spark';
import { SparkParagraphRendererComponent } from './paragraph-renderer.component';
import { SparkDownloadLinkRendererComponent } from './download-link-renderer.component';

export interface SparkAttributeRendererRegistration {
  /** The renderer name (must match attr.renderer in model JSON) */
  name: string;
  /**
   * Makes this the default renderer of every attribute of this data type (#700 SP6): `withFileAttributes()` registers
   * the upload, detail and column components for `BinaryFile` and `Image` this way. An attribute's own `renderer`
   * still wins (see {@link resolveAttributeRenderer}); an app registration still beats a shipped one by list order.
   */
  dataType?: string;
  /** Component for the PO detail page. Must implement SparkAttributeDetailRenderer. Omit for a column/edit-only renderer. */
  detailComponent?: Type<any> | null;
  /** Component for query-list column cells. Must implement SparkAttributeColumnRenderer. Omit for a detail/edit-only renderer. */
  columnComponent?: Type<any> | null;
  /** Optional component for create/edit forms. Must implement SparkAttributeEditRenderer. When omitted, the default input is used. */
  editComponent?: Type<any>;
  /**
   * A **row** renderer for AsDetail tables (the PO detail page and the edit form). Attributes of a row
   * type that carry this renderer are not drawn as columns; instead the component is drawn ONCE per
   * row, under the row's first cell, given all of them. Must implement {@link SparkAttributeRowRenderer}.
   *
   * For facts about a row rather than columns of it — contributions' "by Alice · 3 days ago ·
   * History (4)" line collapses three read-only attributes into one. `rendererOptions` are taken from
   * the first such attribute (a library writes the same options on each).
   */
  rowComponent?: Type<any>;
  /**
   * A **leading cell** for AsDetail tables on the PO detail page. A row type with an attribute carrying
   * this renderer gets an extra, unlabelled first column, and the component is drawn in it ONCE per row,
   * given the row and those attributes. Must implement {@link SparkAttributeRowRenderer}. Unlike
   * `rowComponent`, the attributes stay columns as well.
   *
   * For a per-row action keyed on a value: a play button in front of a playable media link.
   */
  leadingComponent?: Type<any>;
  /**
   * Relabels this column's values in a filter panel (#431).
   *
   * A renderer is a component that paints arbitrary DOM, and a distinct value has no row, so it
   * cannot be instantiated to produce text for a filter list. The label therefore defaults to the
   * server-computed cell text: a status rendered as a coloured pill lists `Active`, a rating
   * rendered as stars lists `3`. This is the escape for when that is too raw — a value stored as
   * `2` whose cell reads "High priority".
   *
   * ⚠️ A **pure function**: no DOM, no component instantiation, no row context. There is no row to
   * give it, which is the whole reason the renderer itself cannot be used here.
   */
  filterLabel?: (value: unknown) => string;
  /**
   * The detail page draws the renderer across the whole row, with no label: for text blocks such
   * as the core `paragraph` renderer, which are body text rather than a labelled value.
   */
  fullWidth?: boolean;
}

/** The members a host can ask a registration for. */
export type SparkRendererSlot = 'detailComponent' | 'columnComponent' | 'editComponent' | 'filterLabel' | 'fullWidth';

/**
 * The one lookup every host uses (#700 SP6): the registration named by the attribute's `renderer` that provides `slot`,
 * else the first registration for the attribute's `dataType` that provides it, else `null`. Without a `slot`, the first
 * named, then the first by data type. The list order makes an app's registration beat a shipped one in both steps.
 */
export function resolveAttributeRenderer(
  registry: readonly SparkAttributeRendererRegistration[],
  attribute: { renderer?: string | null; dataType?: string | null } | null | undefined,
  slot?: SparkRendererSlot,
): SparkAttributeRendererRegistration | null {
  if (!attribute) return null;
  const provides = (r: SparkAttributeRendererRegistration) => !slot || !!r[slot];
  if (attribute.renderer) {
    const named = registry.find(r => r.name === attribute.renderer && provides(r));
    if (named) return named;
  }
  if (attribute.dataType) {
    const typed = registry.find(r => r.dataType === attribute.dataType && provides(r));
    if (typed) return typed;
  }
  return null;
}

/**
 * The renderers ng-spark ships itself, available in every app without registration. An app's own
 * registration of the same name wins (it comes first in the list).
 */
export const sparkCoreRenderers: readonly SparkAttributeRendererRegistration[] = [
  { name: 'paragraph', detailComponent: SparkParagraphRendererComponent, fullWidth: true },
  { name: 'download-link', detailComponent: SparkDownloadLinkRendererComponent, columnComponent: SparkDownloadLinkRendererComponent },
];

/** Multi-provider: one renderer list per `withAttributeRenderers(...)` (and `withScoreRenderers(...)`) listing. */
export const SPARK_ATTRIBUTE_RENDERER_SETS = new InjectionToken<readonly SparkAttributeRendererRegistration[][]>('SparkAttributeRendererSets');

/**
 * Every registered renderer: the sets in `provideSpark` order (the app's before ng-spark's own, see
 * `SparkFeatureOrder.builtInRegistrations`), then the core ones. `find` by name takes the first, so an app renderer
 * replaces a shipped one of the same name.
 */
export const SPARK_ATTRIBUTE_RENDERERS = new InjectionToken<SparkAttributeRendererRegistration[]>(
  'SparkAttributeRenderers',
  { factory: () => [...(inject(SPARK_ATTRIBUTE_RENDERER_SETS, { optional: true }) ?? []).flat(), ...sparkCoreRenderers] }
);

/**
 * Custom attribute renderers, for `provideSpark(...)` (every listing adds).
 *
 * @example
 * withAttributeRenderers([
 *   { name: 'video-player', detailComponent: VideoDetailComponent, columnComponent: VideoColumnComponent },
 *   { name: 'color-swatch', detailComponent: ColorDetailComponent, columnComponent: ColorColumnComponent },
 * ])
 */
export function withAttributeRenderers(
  renderers: readonly SparkAttributeRendererRegistration[],
  order: number = SparkFeatureOrder.registrations,
): SparkFeature {
  return sparkFeature('attributeRenderers', order,
    [{ provide: SPARK_ATTRIBUTE_RENDERER_SETS, useValue: [...renderers], multi: true }], { multi: true });
}

/**
 * Renderers for one component and the forms, pages and grids inside it, ahead of the app's (#753): a lazily loaded
 * component's renderers stay in its chunk, where {@link withAttributeRenderers} in `provideSpark` would put them, and
 * whatever they import, in the initial bundle. Goes in the component's `providers`.
 *
 * @example
 * @Component({ providers: [provideAttributeRenderers([{ name: 'colorIndex', editComponent: ColorIndexComponent }])] })
 */
export function provideAttributeRenderers(renderers: readonly SparkAttributeRendererRegistration[]): Provider {
  return {
    provide: SPARK_ATTRIBUTE_RENDERERS,
    useFactory: () => [...renderers, ...inject(SPARK_ATTRIBUTE_RENDERERS, { skipSelf: true })],
  };
}
