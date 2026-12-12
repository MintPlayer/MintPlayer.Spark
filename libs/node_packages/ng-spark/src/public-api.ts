// Root entry point — bootstrap API only.
// For other members import from sub-paths:
//   @mintplayer/ng-spark/models             (PersistentObject, EntityType, SparkQuery, etc. + currentLanguage/resolveTranslation/ShowedOn/ELookupDisplayType)
//   @mintplayer/ng-spark/services           (SparkService, SparkLiveService, SparkLanguageService, RetryActionService, SparkIconRegistry)
//   @mintplayer/ng-spark/pipes              (all 22 pipes)
//   @mintplayer/ng-spark/renderers          (SPARK_ATTRIBUTE_RENDERERS, withAttributeRenderers, renderer interfaces)
//   @mintplayer/ng-spark/routes             (sparkRoutes, SparkRouteConfig)
//   @mintplayer/ng-spark/po-form            (SparkPoFormComponent)
//   @mintplayer/ng-spark/po-create          (SparkPoCreateComponent)
//   @mintplayer/ng-spark/po-edit            (SparkPoEditComponent)
//   @mintplayer/ng-spark/po-detail          (SparkPoDetailComponent)
//   @mintplayer/ng-spark/query-list         (SparkQueryListComponent)
//   @mintplayer/ng-spark/retry-action-modal (SparkRetryActionModalComponent)
//   @mintplayer/ng-spark/icon               (SparkIconComponent)
//   @mintplayer/ng-spark/program-units      (SparkProgramUnitsStore, reloadProgramUnitsOn, SparkReturnNavigationService)
//   @mintplayer/ng-spark/layout/shell       (SparkShellComponent + its slots: the sidebar frame)
//   @mintplayer/ng-spark/layout/navbar      (SparkNavbarComponent + its slots: the top-bar frame)
//   @mintplayer/ng-spark/layout/slots       (the slots both frames share: *sparkLayoutEnd, *sparkLayoutActions, *sparkLayoutMainHeader)
//   @mintplayer/ng-spark/layout/program-units-accordion (SparkProgramUnitsComponent, the shell's menu)
//   @mintplayer/ng-spark/layout/program-unit-label      (SparkProgramUnitLabelComponent, a unit's icon and name)
//   @mintplayer/ng-spark/layout/language-selector       (SparkLanguageSelectorComponent)
//   @mintplayer/ng-spark/panels             (SPARK_DETAIL_PANELS, SPARK_DETAIL_ACTIONS, SPARK_DETAIL_LAYOUTS, SPARK_QUERY_LIST_ACTIONS + with* features, contexts)
//   @mintplayer/ng-spark/dashboards         (withDashboards, sparkDashboardRenderers: tile layout, spark-meter, spark-stat, spark-dashboard-table)
//   @mintplayer/ng-spark/soft-delete        (withSoftDelete, Deleted toggle, Restore/Purge, SparkSoftDeleteService)
//   @mintplayer/ng-spark/history            (withHistory, <spark-po-history>, SparkHistoryService)
//   @mintplayer/ng-spark/contributions      (withContributions, sparkContributionRenderers: attribution row + lineDiff, revert)
//   @mintplayer/ng-spark/search             (withSearch, withOpenSearchDescription, sparkSearchRoutes, <spark-site-search>, SparkSearchService)
//   @mintplayer/ng-spark/files              (withFileAttributes: BinaryFile/Image upload, detail and column renderers; SparkFilesService)

export type { SparkConfig } from './lib/spark-config';
export { SPARK_CONFIG, defaultSparkConfig } from './lib/spark-config';
export { SPARK_AUTH_STATE, sparkSignedIn } from './lib/spark-auth-state';
export { provideSpark, sparkFeature, withConfig, SparkFeatureOrder } from './lib/provide-spark';
export type { SparkFeature } from './lib/provide-spark';
