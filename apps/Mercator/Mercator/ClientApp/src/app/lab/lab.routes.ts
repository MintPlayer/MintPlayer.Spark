import { Routes } from '@angular/router';

/**
 * The spike benches (PRD §5), in dev builds only (D31): the production build replaces this file with
 * `lab.routes.production.ts` (`fileReplacements` in project.json), so neither the routes nor the pages are in it.
 * Phone measurements run against the dev host.
 */
export const labRoutes: Routes = [
  // The renderer (S1, S7) and snapping (S2) at 1M entities, generated in the browser.
  { path: 'lab/render', loadComponent: () => import('./render-bench.component') },
  { path: 'lab/snap', loadComponent: () => import('./snap-bench.component') },
  // S13: our DWG reader in a Web Worker, on a picked file or ?src=.
  { path: 'lab/dwg', loadComponent: () => import('./dwg-bench.component') },
  // The import's speed and memory gate: a file into a new drawing through the streaming worker and an upload session.
  { path: 'lab/import', loadComponent: () => import('./import-bench.component') },
  // S16: a raster beside the vectors it stands for, at the zoom where the view switches (PRD §5.16).
  { path: 'lab/rasters', loadComponent: () => import('./raster-bench.component') },
  // S17 and the frame gate: a stored drawing opened by tiles, cold or from the viewer's cache, then a scripted zoom
  // and pan, and with ?gate=1 a sweep over every zoom (PRD §5.17, §5.19).
  { path: 'lab/view', loadComponent: () => import('./view-bench.component') },
  // #819's S1 and S4: the file manager over a drawing library at the folder quota's scale, and the three upload flows
  // (docs/mercator_drawing_folders_PRD.md §7).
  { path: 'lab/folders', loadComponent: () => import('./folders-bench.component') },
];
