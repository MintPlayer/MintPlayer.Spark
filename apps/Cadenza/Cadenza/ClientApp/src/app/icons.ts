import { EnvironmentProviders, inject, provideAppInitializer } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { SparkIconRegistry } from '@mintplayer/ng-spark/services';
import copy from 'bootstrap-icons/icons/copy.svg';
import musicNoteBeamed from 'bootstrap-icons/icons/music-note-beamed.svg';
import musicNoteList from 'bootstrap-icons/icons/music-note-list.svg';
import personPlus from 'bootstrap-icons/icons/person-plus.svg';

/**
 * The app's icons for `<spark-icon>`, beyond the ones ng-spark builds in. These are build-time files from
 * bootstrap-icons (the `.svg` loader is text), so trusting them is safe.
 */
export const APP_ICONS: Record<string, string> = {
  copy,
  'music-note-beamed': musicNoteBeamed,
  'music-note-list': musicNoteList,
  'person-plus': personPlus,
};

export function provideAppIcons(): EnvironmentProviders {
  return provideAppInitializer(() => {
    const registry = inject(SparkIconRegistry);
    const sanitizer = inject(DomSanitizer);
    for (const [name, svg] of Object.entries(APP_ICONS)) {
      registry.register(name, sanitizer.bypassSecurityTrustHtml(svg));
    }
  });
}
