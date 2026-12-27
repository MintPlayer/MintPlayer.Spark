import { EnvironmentProviders, inject, provideAppInitializer } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { SparkIconRegistry } from '@mintplayer/ng-spark/services';
import arrowClockwise from 'bootstrap-icons/icons/arrow-clockwise.svg';
import arrowCounterclockwise from 'bootstrap-icons/icons/arrow-counterclockwise.svg';
import arrowDown from 'bootstrap-icons/icons/arrow-down.svg';
import arrowUp from 'bootstrap-icons/icons/arrow-up.svg';
import chevronDown from 'bootstrap-icons/icons/chevron-down.svg';
import chevronLeft from 'bootstrap-icons/icons/chevron-left.svg';
import chevronRight from 'bootstrap-icons/icons/chevron-right.svg';
import chevronUp from 'bootstrap-icons/icons/chevron-up.svg';
import copy from 'bootstrap-icons/icons/copy.svg';
import cursor from 'bootstrap-icons/icons/cursor.svg';
import download from 'bootstrap-icons/icons/download.svg';
import eraser from 'bootstrap-icons/icons/eraser.svg';
import flag from 'bootstrap-icons/icons/flag.svg';
import globe from 'bootstrap-icons/icons/globe.svg';
import heart from 'bootstrap-icons/icons/heart.svg';
import heartFill from 'bootstrap-icons/icons/heart-fill.svg';
import journalBookmark from 'bootstrap-icons/icons/journal-bookmark.svg';
import mic from 'bootstrap-icons/icons/mic.svg';
import recordCircle from 'bootstrap-icons/icons/record-circle.svg';
import scissors from 'bootstrap-icons/icons/scissors.svg';
import search from 'bootstrap-icons/icons/search.svg';
import shuffle from 'bootstrap-icons/icons/shuffle.svg';
import musicNoteBeamed from 'bootstrap-icons/icons/music-note-beamed.svg';
import musicNoteList from 'bootstrap-icons/icons/music-note-list.svg';
import lightbulb from 'bootstrap-icons/icons/lightbulb.svg';
import link45deg from 'bootstrap-icons/icons/link-45deg.svg';
import pauseFill from 'bootstrap-icons/icons/pause-fill.svg';
import pencil from 'bootstrap-icons/icons/pencil.svg';
import personPlus from 'bootstrap-icons/icons/person-plus.svg';
import playFill from 'bootstrap-icons/icons/play-fill.svg';
import plusLg from 'bootstrap-icons/icons/plus-lg.svg';
import repeat from 'bootstrap-icons/icons/repeat.svg';
import skipStartFill from 'bootstrap-icons/icons/skip-start-fill.svg';
import sliders from 'bootstrap-icons/icons/sliders.svg';
import soundwave from 'bootstrap-icons/icons/soundwave.svg';
import stopFill from 'bootstrap-icons/icons/stop-fill.svg';
import stopwatch from 'bootstrap-icons/icons/stopwatch.svg';
import trash from 'bootstrap-icons/icons/trash.svg';
import upload from 'bootstrap-icons/icons/upload.svg';
import zoomIn from 'bootstrap-icons/icons/zoom-in.svg';
import zoomOut from 'bootstrap-icons/icons/zoom-out.svg';

/**
 * The app's icons for `<spark-icon>`, beyond the ones ng-spark builds in. These are build-time files from
 * bootstrap-icons (the `.svg` loader is text), so trusting them is safe.
 */
export const APP_ICONS: Record<string, string> = {
  'arrow-clockwise': arrowClockwise,
  'arrow-counterclockwise': arrowCounterclockwise,
  'arrow-down': arrowDown,
  'arrow-up': arrowUp,
  'chevron-down': chevronDown,
  'chevron-left': chevronLeft,
  'chevron-right': chevronRight,
  'chevron-up': chevronUp,
  copy,
  cursor,
  download,
  eraser,
  flag,
  globe,
  heart,
  'heart-fill': heartFill,
  'journal-bookmark': journalBookmark,
  lightbulb,
  'link-45deg': link45deg,
  mic,
  'record-circle': recordCircle,
  scissors,
  search,
  shuffle,
  'music-note-beamed': musicNoteBeamed,
  'music-note-list': musicNoteList,
  'pause-fill': pauseFill,
  pencil,
  'person-plus': personPlus,
  'play-fill': playFill,
  'plus-lg': plusLg,
  repeat,
  'skip-start-fill': skipStartFill,
  sliders,
  soundwave,
  'stop-fill': stopFill,
  stopwatch,
  trash,
  upload,
  'zoom-in': zoomIn,
  'zoom-out': zoomOut,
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
