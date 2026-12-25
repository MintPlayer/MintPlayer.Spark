import { EnvironmentProviders, inject, provideAppInitializer } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { SparkIconRegistry } from '@mintplayer/ng-spark/services';
import arrowClockwise from 'bootstrap-icons/icons/arrow-clockwise.svg';
import arrowCounterclockwise from 'bootstrap-icons/icons/arrow-counterclockwise.svg';
import arrowDown from 'bootstrap-icons/icons/arrow-down.svg';
import arrowLeftRight from 'bootstrap-icons/icons/arrow-left-right.svg';
import arrowUp from 'bootstrap-icons/icons/arrow-up.svg';
import arrowsMove from 'bootstrap-icons/icons/arrows-move.svg';
import bookmark from 'bootstrap-icons/icons/bookmark.svg';
import boundingBox from 'bootstrap-icons/icons/bounding-box.svg';
import borderWidth from 'bootstrap-icons/icons/border-width.svg';
import box from 'bootstrap-icons/icons/box.svg';
import camera from 'bootstrap-icons/icons/camera.svg';
import chatLeftText from 'bootstrap-icons/icons/chat-left-text.svg';
import chevronDown from 'bootstrap-icons/icons/chevron-down.svg';
import chevronRight from 'bootstrap-icons/icons/chevron-right.svg';
import clockHistory from 'bootstrap-icons/icons/clock-history.svg';
import cloud from 'bootstrap-icons/icons/cloud.svg';
import collection from 'bootstrap-icons/icons/collection.svg';
import copy from 'bootstrap-icons/icons/copy.svg';
import distributeVertical from 'bootstrap-icons/icons/distribute-vertical.svg';
import cpu from 'bootstrap-icons/icons/cpu.svg';
import cursor from 'bootstrap-icons/icons/cursor.svg';
import diagram2 from 'bootstrap-icons/icons/diagram-2.svg';
import grid3x3 from 'bootstrap-icons/icons/grid-3x3.svg';
import motherboard from 'bootstrap-icons/icons/motherboard.svg';
import dashSquare from 'bootstrap-icons/icons/dash-square.svg';
import download from 'bootstrap-icons/icons/download.svg';
import eye from 'bootstrap-icons/icons/eye.svg';
import eyeSlash from 'bootstrap-icons/icons/eye-slash.svg';
import fileEarmark from 'bootstrap-icons/icons/file-earmark.svg';
import flag from 'bootstrap-icons/icons/flag.svg';
import folder from 'bootstrap-icons/icons/folder.svg';
import map from 'bootstrap-icons/icons/map.svg';
import pencil from 'bootstrap-icons/icons/pencil.svg';
import plusSquare from 'bootstrap-icons/icons/plus-square.svg';
import layers from 'bootstrap-icons/icons/layers.svg';
import layoutSplit from 'bootstrap-icons/icons/layout-split.svg';
import lightbulb from 'bootstrap-icons/icons/lightbulb.svg';
import lightbulbOff from 'bootstrap-icons/icons/lightbulb-off.svg';
import lock from 'bootstrap-icons/icons/lock.svg';
import magnet from 'bootstrap-icons/icons/magnet.svg';
import rulers from 'bootstrap-icons/icons/rulers.svg';
import sliders from 'bootstrap-icons/icons/sliders.svg';
import snow from 'bootstrap-icons/icons/snow.svg';
import sun from 'bootstrap-icons/icons/sun.svg';
import tags from 'bootstrap-icons/icons/tags.svg';
import threeDots from 'bootstrap-icons/icons/three-dots.svg';
import scissors from 'bootstrap-icons/icons/scissors.svg';
import trash from 'bootstrap-icons/icons/trash.svg';
import unlock from 'bootstrap-icons/icons/unlock.svg';
import upload from 'bootstrap-icons/icons/upload.svg';
import check2Square from 'bootstrap-icons/icons/check2-square.svg';
import checkLg from 'bootstrap-icons/icons/check-lg.svg';
import exclamationTriangle from 'bootstrap-icons/icons/exclamation-triangle.svg';
import link45deg from 'bootstrap-icons/icons/link-45deg.svg';
import xLg from 'bootstrap-icons/icons/x-lg.svg';
import square from 'bootstrap-icons/icons/square.svg';
import tools from 'bootstrap-icons/icons/tools.svg';
import windowStack from 'bootstrap-icons/icons/window-stack.svg';
import boundingBoxCircles from 'bootstrap-icons/icons/bounding-box-circles.svg';
import fullscreen from 'bootstrap-icons/icons/fullscreen.svg';
import fullscreenExit from 'bootstrap-icons/icons/fullscreen-exit.svg';
import infoCircle from 'bootstrap-icons/icons/info-circle.svg';
import keyboard from 'bootstrap-icons/icons/keyboard.svg';
import terminal from 'bootstrap-icons/icons/terminal.svg';
import justify from 'bootstrap-icons/icons/justify.svg';
import textCenter from 'bootstrap-icons/icons/text-center.svg';
import textLeft from 'bootstrap-icons/icons/text-left.svg';
import textRight from 'bootstrap-icons/icons/text-right.svg';
import { TOOL_ICONS } from './editor/tool-icons';

/**
 * The app's icons for `<spark-icon>`, beyond the ones ng-spark builds in. Icons come from this component, never from
 * `bi` classes in markup. These are build-time files from bootstrap-icons (the `.svg` loader is text), so trusting them
 * is safe.
 */
export const APP_ICONS: Record<string, string> = {
  // The layers panel (PRD §5.21): on and off, frozen and thawed, locked and unlocked.
  'layers': layers,
  // Two layouts or more at once (PRD §5.56).
  'layout-split': layoutSplit,
  box,
  'lightbulb': lightbulb,
  'lightbulb-off': lightbulbOff,
  'lock': lock,
  'snow': snow,
  'sun': sun,
  'unlock': unlock,
  // Navigation (§5.22): the zoom window and the named views.
  'bookmark': bookmark,
  'bounding-box': boundingBox,
  // Measuring (§5.24): the Measure menu, and the object snaps' toggle.
  'magnet': magnet,
  'rulers': rulers,
  'border-width': borderWidth,
  'distribute-vertical': distributeVertical,
  // The drawing's own unit in the coordinate strip on a phone (line tools PRD D23).
  'file-earmark': fileEarmark,
  // Drafting (§5.34): the Draw menu, Undo and Redo.
  'pencil': pencil,
  'arrow-counterclockwise': arrowCounterclockwise,
  'arrow-clockwise': arrowClockwise,
  // The modify tools (§5.37): the Modify menu. Pan's icon is Lucide's hand, in the tool icons (lasso PRD D21).
  'arrows-move': arrowsMove,
  // The select tool (§5.53), and its touch toggles that add to the selection and take out of it.
  'cursor': cursor,
  'plus-square': plusSquare,
  'dash-square': dashSquare,
  // The command strip on demand (§5.54): the toolbar's button that shows it, and its (i) for how it works.
  'keyboard': keyboard,
  'terminal': terminal,
  // The text editor's alignment buttons (annotation PRD D3).
  'text-left': textLeft,
  'text-center': textCenter,
  'text-right': textRight,
  'justify': justify,
  'info-circle': infoCircle,
  // The properties panel (§5.38).
  'sliders': sliders,
  // Snapshots (§5.44): the toolbar's entry and the dialog's delete.
  'clock-history': clockHistory,
  'trash': trash,
  // A board's place in its stack (multi-board PRD D41).
  'arrow-up': arrowUp,
  'arrow-down': arrowDown,
  // Groups and hidden objects (§5.41): the group selection toggle, and showing what was hidden again.
  'collection': collection,
  'eye-slash': eyeSlash,
  // The cameras in 3D (docs/mercator_3d_views_PRD.md D7): one from here, and looking through one.
  'camera': camera,
  'eye': eye,
  // The cuts in 3D (D34): a section, and its other side.
  'scissors': scissors,
  'arrow-left-right': arrowLeftRight,
  // The library (§5.26): Upload on My drawings; Import and Copy on the code libraries (surveying PRD D13).
  'upload': upload,
  'copy': copy,
  // The menu (programUnits.json): its group, My drawings, Code libraries, and the administrator's file reports (§5.28).
  'map': map,
  'cloud': cloud,
  'folder': folder,
  'tags': tags,
  'three-dots': threeDots,
  'download': download,
  'flag': flag,
  // The PCB group and its lists (docs/mercator_pcb_PRD.md D1): designs, components, schematic symbols and footprints.
  'cpu': cpu,
  'motherboard': motherboard,
  'diagram-2': diagram2,
  'grid-3x3': grid3x3,
  // The tool windows (§5.50): the Windows menu, and whether a window is open.
  'window-stack': windowStack,
  'tools': tools,
  'check2-square': check2Square,
  'square': square,
  // The finger's lasso polygon: close, and cancel (lasso PRD D19).
  'check-lg': checkLg,
  'x-lg': xLg,
  // A survey point with a mark that says to look at it (survey upload PRD D11).
  'exclamation-triangle': exclamationTriangle,
  // A survey point the surveyor noted something on (field notes PRD D51); one with photographs has the camera.
  'chat-left-text': chatLeftText,
  // A group of the layer list that folds (command UI PRD D33).
  'chevron-down': chevronDown,
  'chevron-right': chevronRight,
  // A corner of a polyline that a point is linked to (Properties window's list of corners, leftovers PRD D30).
  'link-45deg': link45deg,
  // The 3D window (PCB followups PRD D10): Fit, and full screen in and out; Zoom Extents' arrows read as a maximise there.
  'bounding-box-circles': boundingBoxCircles,
  'fullscreen': fullscreen,
  'fullscreen-exit': fullscreenExit,
};

/**
 * Registers the app's icons, and every tool's as `tool-<id>` (§5.50). The tools' own icons are constants of
 * `tool-icons.ts`, as safe to trust as the files.
 */
export function provideAppIcons(): EnvironmentProviders {
  return provideAppInitializer(() => {
    const registry = inject(SparkIconRegistry);
    const sanitizer = inject(DomSanitizer);
    for (const [name, svg] of Object.entries(APP_ICONS)) {
      registry.register(name, sanitizer.bypassSecurityTrustHtml(svg));
    }
    for (const [id, svg] of Object.entries(TOOL_ICONS)) {
      registry.register(`tool-${id}`, sanitizer.bypassSecurityTrustHtml(svg));
    }
  });
}
