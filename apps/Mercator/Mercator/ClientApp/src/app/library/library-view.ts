import type { SparkQueryView } from '@mintplayer/ng-spark/panels';
import { LibraryViewHostComponent } from './library-view-host.component';

/**
 * My drawings as a file manager (docs/mercator_drawing_folders_PRD.md M4): on the query page only, where its folders have
 * room. Its search box searches the whole library, and the open folder is the URL's parent (D13).
 */
export const mercatorLibraryView: SparkQueryView = {
  id: 'mercator-library',
  component: LibraryViewHostComponent,
  matches: (query, _entityType, host) => host === 'page' && query.name === 'My_Drawings',
  ownsSearch: true,
  ownsParentScope: true,
};
