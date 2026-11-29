import { computed, inject, Signal } from '@angular/core';
import { BS_THEME_DEFAULT_MODES, BsThemeToggleMode } from '@mintplayer/ng-bootstrap/theming';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';

/**
 * The theme toggle's Auto / Light / Dark cycle with Spark's translated labels (the `theme.*` keys); the icons stay
 * ng-bootstrap's. Both frames hand it to their `<bs-theme-toggle [modes]>`, and so can an app that owns its layout.
 * Call it in an injection context, such as a field initializer.
 */
export function sparkThemeModes(): Signal<readonly BsThemeToggleMode[]> {
  const lang = inject(SparkLanguageService);
  return computed(() =>
    BS_THEME_DEFAULT_MODES.map(m => {
      const name = m.mode.charAt(0).toUpperCase() + m.mode.slice(1);
      return { ...m, label: lang.t(`theme.switchTo${name}`), announcement: lang.t(`theme.${m.mode}`) };
    }));
}
