import arrowRepeat from 'bootstrap-icons/icons/arrow-repeat.svg';
import arrowsAngleExpand from 'bootstrap-icons/icons/arrows-angle-expand.svg';
import arrowsFullscreen from 'bootstrap-icons/icons/arrows-fullscreen.svg';
import arrowsMove from 'bootstrap-icons/icons/arrows-move.svg';
import boundingBox from 'bootstrap-icons/icons/bounding-box.svg';
import bullseye from 'bootstrap-icons/icons/bullseye.svg';
import collection from 'bootstrap-icons/icons/collection.svg';
import copy from 'bootstrap-icons/icons/copy.svg';
import crosshair from 'bootstrap-icons/icons/crosshair.svg';
import cursor from 'bootstrap-icons/icons/cursor.svg';
import dashSquare from 'bootstrap-icons/icons/dash-square.svg';
import eraser from 'bootstrap-icons/icons/eraser.svg';
import eye from 'bootstrap-icons/icons/eye.svg';
import eyeSlash from 'bootstrap-icons/icons/eye-slash.svg';
import funnel from 'bootstrap-icons/icons/funnel.svg';
import layerForward from 'bootstrap-icons/icons/layer-forward.svg';
import layers from 'bootstrap-icons/icons/layers.svg';
import paintBucket from 'bootstrap-icons/icons/paint-bucket.svg';
import plusSquare from 'bootstrap-icons/icons/plus-square.svg';
import rulers from 'bootstrap-icons/icons/rulers.svg';
import sliders from 'bootstrap-icons/icons/sliders.svg';
import zoomIn from 'bootstrap-icons/icons/zoom-in.svg';
import zoomOut from 'bootstrap-icons/icons/zoom-out.svg';
import lucideHand from 'lucide-static/icons/hand.svg';
import lucideLasso from 'lucide-static/icons/lasso.svg';
import lucideAngle from 'lucide-static/icons/angle.svg';
import lucideArrowUpRight from 'lucide-static/icons/arrow-up-right.svg';
import lucideBetweenEnd from 'lucide-static/icons/between-horizontal-end.svg';
import lucideBetweenStart from 'lucide-static/icons/between-horizontal-start.svg';
import lucideChartGantt from 'lucide-static/icons/chart-no-axes-gantt.svg';
import lucideFilm from 'lucide-static/icons/film.svg';
import lucidePlay from 'lucide-static/icons/play.svg';
import lucidePause from 'lucide-static/icons/pause.svg';
import lucideSkipBack from 'lucide-static/icons/skip-back.svg';
import lucideSkipForward from 'lucide-static/icons/skip-forward.svg';
import lucideClapperboard from 'lucide-static/icons/clapperboard.svg';
import lucideClipboardCheck from 'lucide-static/icons/clipboard-check.svg';
import lucideCompass from 'lucide-static/icons/compass.svg';
import lucideCornerRightUp from 'lucide-static/icons/corner-right-up.svg';
import lucideDiameter from 'lucide-static/icons/diameter.svg';
import lucideEqualApproximatelyNot from 'lucide-static/icons/equal-approximately-not.svg';
import lucideFileSpreadsheet from 'lucide-static/icons/file-spreadsheet.svg';
import lucideFlipHorizontal from 'lucide-static/icons/flip-horizontal.svg';
import lucideGitBranchPlus from 'lucide-static/icons/git-branch-plus.svg';
import lucideLink from 'lucide-static/icons/link.svg';
import lucideListOrdered from 'lucide-static/icons/list-ordered.svg';
import lucideMessageSquareText from 'lucide-static/icons/message-square-text.svg';
import lucideMove from 'lucide-static/icons/move.svg';
import lucideMoveDiagonal from 'lucide-static/icons/move-diagonal.svg';
import lucidePalette from 'lucide-static/icons/palette.svg';
import lucidePencilRuler from 'lucide-static/icons/pencil-ruler.svg';
import lucidePrinter from 'lucide-static/icons/printer.svg';
import lucideRadius from 'lucide-static/icons/radius.svg';
import lucideRefresh from 'lucide-static/icons/refresh-cw.svg';
import lucideRuler from 'lucide-static/icons/ruler.svg';
import lucideRulerDimensionLine from 'lucide-static/icons/ruler-dimension-line.svg';
import lucideSettings2 from 'lucide-static/icons/settings-2.svg';
import lucideSlidersHorizontal from 'lucide-static/icons/sliders-horizontal.svg';
import lucideSpline from 'lucide-static/icons/spline.svg';
import lucideTable from 'lucide-static/icons/table.svg';
import lucideTags from 'lucide-static/icons/tags.svg';
import lucideTextCursorInput from 'lucide-static/icons/text-cursor-input.svg';
import lucideUnlink from 'lucide-static/icons/unlink.svg';
import lucideWaypoints from 'lucide-static/icons/waypoints.svg';

/*
 * The tool windows' icons (§5.50), one per command, by its id. The drawing tools' are our own, in the manner of a
 * surveyor's CAD (Pythagoras's palette): what the tool makes is drawn in the text's colour, what it starts from (picked
 * points, the lines it works on, construction) in an accent blue that reads on a light and a dark window alike. The
 * generic ones (zoom, layers, erase, …) are Bootstrap's.
 */

const ACCENT = '#3d8bfd';

/**
 * A 16-pixel icon of lines in the text's colour. `<spark-icon>` fills its SVG with the text's colour (Bootstrap's icons
 * are shapes), and CSS beats the root's `fill` attribute; the group's own `fill` is what the lines inherit.
 */
const icon = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><g fill="none">${body}</g></svg>`;

/** A picked point. */
const dot = (x: number, y: number): string => `<circle cx="${x}" cy="${y}" r="1.3" fill="${ACCENT}" stroke="none"/>`;

/** What a tool starts from: a line, an edge, a reference. */
const ref = (d: string): string => `<path d="${d}" stroke="${ACCENT}"/>`;

/** Construction, or what a tool leaves out: dashed. */
const dashed = (d: string, colour = ACCENT): string => `<path d="${d}" stroke="${colour}" stroke-dasharray="1.6 1.6"/>`;

const path = (d: string): string => `<path d="${d}"/>`;

/** A point a tool makes. */
const made = (x: number, y: number): string => path(`M${x} ${y - 2.5}V${y + 2.5}M${x - 2.5} ${y}H${x + 2.5}`);

/** The drawing tools (DRAFTING_COMMANDS). */
const DRAW_ICONS: Readonly<Record<string, string>> = {
  line: icon(path('M3 13L13 3') + dot(3, 13) + dot(13, 3)),
  polyline: icon(path('M2 12L6 5L10 11L14 4') + dot(2, 12) + dot(6, 5) + dot(10, 11) + dot(14, 4)),
  rectangle: icon('<rect x="2.5" y="4" width="11" height="8"/>' + dot(2.5, 12) + dot(13.5, 4)),
  polygon: icon(path('M14 8L11 13.2H5L2 8L5 2.8H11Z') + dot(8, 8)),
  circle: icon('<circle cx="8" cy="8" r="5.5"/>' + ref('M8 8H13.5') + dot(8, 8)),
  circle2p: icon('<circle cx="8" cy="8" r="5.5"/>' + dashed('M2.5 8H13.5') + dot(2.5, 8) + dot(13.5, 8)),
  circle3p: icon('<circle cx="8" cy="8" r="5.5"/>' + dot(8, 2.5) + dot(12.76, 10.75) + dot(3.24, 10.75)),
  circleTtr: icon(ref('M1.5 13.5H14.5M2.5 1.5V14.5') + '<circle cx="7" cy="9" r="4.5"/>' + dashed('M7 9L10.2 5.8')),
  circleTtt: icon(ref('M2 14H14L8 3Z') + '<circle cx="8" cy="10.44" r="3.56"/>'),
  arc: icon(path('M3 11A5 5 0 0 1 13 11') + dot(3, 11) + dot(8, 6) + dot(13, 11)),
  arcSce: icon(dashed('M5 11H12M5 11V4') + path('M12 11A7 7 0 0 0 5 4') + dot(5, 11) + dot(12, 11) + dot(5, 4)),
  arcSer: icon(path('M3 12A5.5 5.5 0 0 1 13 12') + dashed('M8 14.3V8.8') + dot(3, 12) + dot(13, 12)),
  arcContinue: icon(ref('M2 13H7') + path('M7 13A4 4 0 0 0 7 5') + dot(7, 13)),
  ellipse: icon('<ellipse cx="8" cy="8" rx="6" ry="3.5"/>' + dashed('M2 8H14M8 4.5V11.5')),
  ellipseCenter: icon('<ellipse cx="8" cy="8" rx="6" ry="3.5"/>' + dashed('M8 8H14M8 8V4.5') + dot(8, 8)),
  ellipseArc: icon(dashed('M8 11.5A6 3.5 0 0 1 2 8') + path('M2 8A6 3.5 0 1 1 8 11.5') + dot(2, 8) + dot(8, 11.5)),
  spline: icon(path('M2 12C5 1 10 15 14 4') + dot(2, 12) + dot(7.6, 8) + dot(14, 4)),
  xline: icon(path('M1 12L15 4') + dot(8, 8)),
  ray: icon(path('M3 12L14 4.67M14 4.67L10.9 5.2M14 4.67L12.6 7.5') + dot(3, 12)),
  parallel: icon(ref('M2 11L10 3') + dashed('M6 7L9.5 10.5') + path('M6 14L14 6')),
  perpendicular: icon(ref('M2 13H14M8 10.5H10.5V13') + path('M8 13V3')),
  bisector: icon(ref('M3 13H14M3 13L11 4') + path('M3 13L13 8.5')),
  // Styles PRD D7, D33: a plane is a boundary filled with hatching; Draw parallel (D41) holds a line along a picked one.
  plane: icon(`<path d="M2.5 12L4 3.5L13 5L13.5 12Z" fill="${ACCENT}" fill-opacity="0.2"/>` + path('M2.5 12L4 3.5L13 5L13.5 12Z') + ref('M5 11L9 6M8 11.5L11.5 7')),
  drawParallel: icon(ref('M2 12L10 4') + dashed('M6 8L9 11') + path('M6 14L14 6') + dot(6, 14)),
  point: icon(ref('M8 2.5V13.5M2.5 8H13.5') + '<circle cx="8" cy="8" r="2"/>'),
  // Styles PRD D23: a style drawing's hotspot (a ring with its cross-hairs) and snap point (a diamond).
  hotspot: icon('<circle cx="8" cy="8" r="3.2"/>' + ref('M8 1.5V4.8M8 11.2V14.5M1.5 8H4.8M11.2 8H14.5') + dot(8, 8)),
  snapPoint: icon(path('M8 2.5L13.5 8L8 13.5L2.5 8Z') + dot(8, 8)),
};

/** The modify tools (MODIFY_COMMANDS, and Match properties). */
const MODIFY_ICONS: Readonly<Record<string, string>> = {
  erase: eraser,
  move: arrowsMove,
  copy,
  rotate: icon(dashed('M6 7H12V13H6Z') + path('M6 13L10.24 8.76L6 4.51L1.76 8.76Z') + dot(6, 13)),
  scale: icon(dashed('M2 9H7V14H2Z') + path('M2 3H13V14H2ZM7 9L11 5M11 5H8.5M11 5V7.5') + dot(2, 14)),
  mirror: icon(dashed('M8 1.5V14.5') + ref('M6 4L2 12H6Z') + path('M10 4L14 12H10Z')),
  extrude: icon(ref('M2 11.5L8 14L14 11.5L8 9Z') + path('M2 5L8 7.5L14 5L8 2.5ZM2 5V11.5M8 7.5V14M14 5V11.5')),
  face3d: icon(`<path d="M2 11.5L6 3L13.5 5L12 13Z" fill="${ACCENT}" fill-opacity="0.2"/>` + path('M2 11.5L6 3L13.5 5L12 13Z') + dot(2, 11.5) + dot(6, 3) + dot(13.5, 5) + dot(12, 13)),
  offset: icon(ref('M2.5 13.5A11 11 0 0 1 13.5 2.5') + path('M6 13.5A7.5 7.5 0 0 1 13.5 6')),
  trim: icon(ref('M9 2V14') + path('M2 8H9') + dashed('M9 8H14', 'currentColor')),
  extend: icon(ref('M13 2V14') + path('M2 8H8') + dashed('M8 8H13', 'currentColor')),
  fillet: icon(dashed('M3 8V13H8') + path('M3 2V8A5 5 0 0 0 8 13H14')),
  break: icon(path('M2 8H6M10 8H14') + dot(6, 8) + dot(10, 8)),
  join: icon(path('M2 11L7 7M9 7L14 11') + `<circle cx="8" cy="7" r="1.8" stroke="${ACCENT}"/>`),
  // Two shapes that cross: as one, the first without the second, and what they have in common.
  union: icon(path('M2 2H10V6H14V14H6V10H2Z')),
  subtract: icon(path('M2 2H10V6H6V10H2Z') + dashed('M10 6H14V14H6V10')),
  intersect: icon(dashed('M6 10H2V2H10V6M10 6H14V14H6V10') + path('M6 6H10V10H6Z')),
  explode: icon(path('M4 2.5H12M4 13.5H12M2.5 4V12M13.5 4V12')),
  array: icon('<rect x="2" y="2" width="5" height="5"/>' + ref('M9 2H14V7H9ZM2 9H7V14H2ZM9 9H14V14H9Z')),
  arrayrect: icon(
    '<rect x="1.5" y="1.5" width="3" height="3"/>' +
      ref('M6.5 1.5H9.5V4.5H6.5ZM11.5 1.5H14.5V4.5H11.5ZM1.5 6.5H4.5V9.5H1.5ZM6.5 6.5H9.5V9.5H6.5ZM11.5 6.5H14.5V9.5H11.5Z') +
      ref('M1.5 11.5H4.5V14.5H1.5ZM6.5 11.5H9.5V14.5H6.5ZM11.5 11.5H14.5V14.5H11.5Z'),
  ),
  arraypolar: icon(
    '<circle cx="8" cy="2.5" r="1.4"/>' +
      `<g stroke="${ACCENT}"><circle cx="12.76" cy="5.25" r="1.4"/><circle cx="12.76" cy="10.75" r="1.4"/>` +
      '<circle cx="8" cy="13.5" r="1.4"/><circle cx="3.24" cy="10.75" r="1.4"/><circle cx="3.24" cy="5.25" r="1.4"/></g>' +
      dot(8, 8),
  ),
  arraypath: icon(
    dashed('M2 13C5 4 11 4 14 13') +
      '<rect x="1.4" y="11" width="2.4" height="2.4"/><rect x="4.6" y="5.8" width="2.4" height="2.4"/>' +
      '<rect x="9" y="5.8" width="2.4" height="2.4"/><rect x="12.2" y="11" width="2.4" height="2.4"/>',
  ),
  chamfer: icon(dashed('M3 9V13H7') + path('M3 2V9L7 13H14')),
  stretch: icon(dashed('M9 3.5V12.5') + path('M2 5H14V11H2Z') + dot(14, 5) + dot(14, 11)),
  lengthen: icon(path('M2 8H10') + dashed('M10 8H14', 'currentColor') + ref('M14 6V10')),
  // Pythagoras' commands (styles PRD D15, D44): lengthen a line by its end, extend or trim the selection to a boundary, and
  // connect two objects at their meeting.
  lengthenLine: icon(path('M2 11H8') + dashed('M8 11H14', 'currentColor') + dot(8, 11) + ref('M5 4H12M12 4L10 2.5M12 4L10 5.5')),
  extendSelected: icon(ref('M13 2V14') + path('M2 5H8M2 8H8M2 11H8') + dashed('M8 5H13M8 8H13M8 11H13', 'currentColor')),
  trimSelected: icon(ref('M9 2V14') + path('M2 5H9M2 8H9M2 11H9') + dashed('M9 5H14M9 8H14M9 11H14', 'currentColor')),
  connectTrim: icon(ref('M2 13H10M13 2V10') + path('M2 13H13V10') + dashed('M10 13H13M13 10V2', 'currentColor') + dot(13, 13)),
  // #804: Knip object, the stretch between two boundaries cut out; Verdeel object, one line in two at a crossing.
  removeSlice: icon(ref('M5 3V13M11 3V13') + path('M2 8H5M11 8H14') + dashed('M5 8H11', 'currentColor')),
  split: icon(ref('M8 2.5V13.5') + path('M2 8H6.8M9.2 8H14') + dot(6.8, 8) + dot(9.2, 8)),
  reverse: icon(ref('M3 5.5H13M13 5.5L10.5 3.5M13 5.5L10.5 7.5') + path('M13 10.5H3M3 10.5L5.5 8.5M3 10.5L5.5 12.5')),
  align: icon(ref('M2 13.5H14') + path('M3 6H7V13.5H3ZM9 9H13.5V13.5H9Z')),
  divide: icon(path('M2 8H14') + dot(2, 8) + dot(6, 8) + dot(10, 8) + dot(14, 8)),
  measure: icon(path('M2 10H14') + ref('M2 10V6M6 10V8M10 10V6M14 10V8')),
  overkill: icon(dashed('M2 7H14') + path('M2 10H14M10 2L13 5M13 2L10 5')),
  matchProperties: paintBucket,
};

/** The organising tools (ORGANISE_COMMANDS of the modify group, Quick select and the nodes' NODE_COMMANDS). */
const ORGANISE_ICONS: Readonly<Record<string, string>> = {
  draworder: layerForward,
  texttofront: icon(`<rect x="6" y="6" width="8" height="8" stroke="${ACCENT}" fill="${ACCENT}" fill-opacity="0.25"/>` + path('M2 3H9M5.5 3V11')),
  group: icon(dashed('M1.5 1.5H14.5V14.5H1.5Z') + '<circle cx="5.5" cy="5.5" r="2.5"/><rect x="8" y="8" width="5" height="5"/>'),
  ungroup: icon(
    ref('M1.5 5V1.5H5M11 1.5H14.5V5M14.5 11V14.5H11M5 14.5H1.5V11') + '<circle cx="5" cy="5" r="2"/><rect x="9" y="9" width="4" height="4"/>',
  ),
  groupedit: icon(dashed('M1.5 1.5H14.5V9M9 14.5H1.5Z') + '<circle cx="5.5" cy="5.5" r="2.5"/>' + path('M8.5 14.5L9 12.5L13 8.5L14.5 10L10.5 14Z')),
  quickSelect: funnel,
  linkVertices: icon(path('M2 13L8 8L14 12M8 8V2') + `<circle cx="8" cy="8" r="1.8" fill="${ACCENT}" stroke="none"/>`),
  detach: icon(path('M2 13L6.5 9.2M9.5 8.2L14 12') + `<circle cx="8" cy="8.7" r="1.8" stroke="${ACCENT}"/>`),
  detachAll: icon(path('M2 13L6 9.6M10 9.4L14 12M8 6.5V2') + `<circle cx="8" cy="8.7" r="1.8" stroke="${ACCENT}"/>`),
  checkNodes: icon(path('M2 12L6 8L10 11') + `<circle cx="6" cy="8" r="1.8" fill="${ACCENT}" stroke="none"/>` + ref('M9.5 4.5L11.5 6.5L14.5 2.5')),
};

/** The survey points' window and its tools (POINT_COMMANDS, SURVEY_COMMANDS): a point with the labels beside it, and the points that are computed. */
const SURVEY_ICONS: Readonly<Record<string, string>> = {
  survey: icon(path('M5 4.5V11.5M1.5 8H8.5') + ref('M10 5H14.5M10 8H13M10 11H14')),
  points: icon(path('M1.5 2.5H14.5V13.5H1.5ZM1.5 6H14.5M6 6V13.5') + ref('M3 8.5H4.5M3 11H4.5M8 8.5H12.5M8 11H11.5')),
  importPoints: icon(path('M8 1.5V7M5.5 4.8L8 7.2L10.5 4.8') + ref('M1.5 9.5H14.5V14.5H1.5ZM6 9.5V14.5M8.5 12H12.5')),
  redrawCodes: icon(path('M2 10L5.5 3.5L10 7L14 2') + dot(2, 10) + dot(5.5, 3.5) + dot(10, 7) + dot(14, 2) + ref('M2 14H6M8.5 14H11M13 14H14')),
  renumber: icon(path('M3 3.5L4.5 2.5V7M2.5 13.5H5.5L5 9.5L3 10.5') + ref('M8 4.5H14M12 2.5L14 4.5L12 6.5M8 11.5H14M12 9.5L14 11.5L12 13.5')),
  // A station on its tripod, and a point it measured moved by a correction.
  jobCorrections: icon(path('M5 2.5L2 14M5 2.5L8 14M5 2.5V14') + dashed('M10.5 12.5L13.5 5') + dot(10.5, 12.5) + dot(13.5, 5)),
  arrangeLabels: icon(path('M4 2.5V6.5M2 4.5H6M4 9.5V13.5M2 11.5H6') + ref('M8 3.5H12M8 5.5H11M8 10.5H12M8 12.5H11') + ref('M14.5 5V11M13.3 6.3L14.5 5L15.5 6.3')),
  surveyPolar: icon(dashed('M3 13V2') + ref('M3 13L12 5M3 7A6 6 0 0 1 7.5 9') + dot(3, 13) + made(12, 5)),
  surveyIntersectBearings: icon(ref('M2.5 13.5L8 5.5L13.5 13.5') + dashed('M2.5 13.5V7M13.5 13.5V7') + dot(2.5, 13.5) + dot(13.5, 13.5) + made(8, 5)),
  surveyIntersectDistances: icon(ref('M4.5 4.6A7.5 7.5 0 0 1 10.5 12M11.5 4.6A7.5 7.5 0 0 0 5.5 12') + dot(3, 12) + dot(13, 12) + made(8, 6.4)),
  surveyIntersectBearingDistance: icon(ref('M2 13L12 5.5M6 13A7 7 0 0 1 13 6') + dot(2, 13) + dot(13, 13) + made(7.8, 8.6)),
  surveyPerpendicularFoot: icon(ref('M1.5 12H14.5') + dashed('M9 3V12') + dot(9, 3) + made(9, 12)),
  surveyStation: icon(ref('M1.5 12.5H14.5M5 11V14M10.5 11V14') + dashed('M10.5 12.5V5.5') + dot(1.5, 12.5) + made(10.5, 5)),
  fitPoints: icon(path('M9 3H13V7') + dashed('M3 13L13 3') + dot(3, 13) + dot(13, 3) + ref('M2.5 8.5V2.5H8.5')),
  // The points of a strip: two walls and their corner found in them, and one line along a stroke.
  findLines: icon(ref('M4.5 13.5H4.6M4.7 10.5H4.8M4.4 7.5H4.5M7 4.6H7.1M10 4.8H10.1M13 4.5H13.1') + path('M2.5 14V2.5H14')),
  fitLine: icon(ref('M2 11.5H2.1M4.5 11.8H4.6M6 8.5H6.1M8.5 9H8.6M10 5.8H10.1M12.5 6H12.6') + path('M1.5 13.5L14 3') + dot(1.5, 13.5) + dot(14, 3)),
  // A line on an upright section laid down on the plan, and the points of a section struck out.
  stripCopy: icon(ref('M2 9V2.5H9V9Z') + path('M4 7L7 4.5') + dashed('M7 11.5L14 13.5') + path('M11 4.5C13.5 5 14 7 13.5 9.5M11.8 8.2L13.4 9.8L15 8')),
  stripRemove: icon(ref('M3 4H3.1M6 3.5H6.1M9 4.2H9.1M12 3.6H12.1M3.2 7H3.3M6.2 7.4H6.3M3 10H3.1M6 10.6H6.1M9 7H9.1') + path('M9.5 9.5L14 14M14 9.5L9.5 14')),
  // A house from the side, above the line on the plan it is looked at from.
  sideView: icon(path('M3.5 9V5.5L8 2.5L12.5 5.5V9Z') + dashed('M2 13H14') + path('M8 13V10.8M6.9 11.9L8 10.8L9.1 11.9')),
  // A parcel cut by a line parallel to its side, the part cut off drawn solid; and a parcel with its corners listed.
  divideParcel: icon(path('M2 2.5H14V13.5H2Z') + ref('M2 7.5H14M2 2.5V7.5') + dashed('M2 9.5H14') + dot(2, 7.5) + dot(14, 7.5)),
  parcels: icon(path('M2 2.5H9V9H2Z M7 7H14V13.5H7Z') + dot(2, 2.5) + dot(9, 2.5) + dot(2, 9) + dot(7, 13.5) + dot(14, 13.5) + dot(14, 7)),
  surveyInverse: icon(path('M3 13L13 3') + dashed('M3 13V3') + ref('M3 7.5A5.5 5.5 0 0 1 6.9 9.1') + dot(3, 13) + dot(13, 3)),
};

/**
 * A Lucide icon at the house's weight (docs/mercator_lasso_select_PRD.md S2, D8): 16 px instead of 24, and a stroke of 1.8
 * on its 24 px grid, which renders 1.2 px wide, as ours do. Its `class` goes, so nothing styles it from outside. Its shapes
 * go in a `<g fill="none">`, as `icon`'s do: `<spark-icon>` styles the svg `fill: currentColor`, and that rule beats the
 * svg's own `fill="none"`, which drew the lasso as a speech bubble and the hand as a fist.
 */
const lucide = (svg: string): string =>
  svg
    .replace('width="24"', 'width="16"')
    .replace('height="24"', 'height="16"')
    .replace('stroke-width="2"', 'stroke-width="1.8"')
    .replace(/\sclass="[^"]*"/, '')
    .replace(/(<svg[^>]*>)([\s\S]*)(<\/svg>)/, '$1<g fill="none">$2</g>$3');

/** The pointer's tools and the selecting modes (D1, D2, D21): Pan is the hand, Select keeps Bootstrap's cursor. */
const POINTER_ICONS: Readonly<Record<string, string>> = {
  select: cursor,
  lasso: lucide(lucideLasso),
  pan: lucide(lucideHand),
  toggleGroups: collection,
  selectAdd: plusSquare,
  selectRemove: dashSquare,
};

/** Navigating and showing (the page's own view commands, and Hide and Isolate). */
const NAVIGATE_ICONS: Readonly<Record<string, string>> = {
  zoomIn,
  zoomOut,
  zoomWindow: boundingBox,
  zoomExtents: arrowsFullscreen,
  layers,
  properties: sliders,
  hideobjects: eyeSlash,
  isolateobjects: bullseye,
  unisolateobjects: eye,
};

/** The measuring tools (§5.24). */
const MEASURE_ICONS: Readonly<Record<string, string>> = {
  measureDistance: rulers,
  measureArea: icon(`<path d="M2 12L5 3L12 4L14 12Z" fill="${ACCENT}" fill-opacity="0.25"/>`),
  measureAngle: icon(path('M2 13H14M2 13L11 4') + ref('M7 13A5 5 0 0 0 5.54 9.46')),
  measurePoint: crosshair,
};

/** The text tools (styles PRD D39), the coordinate systems (D37) and import into the open drawing (D45). */
const TEXT_UCS_ICONS: Readonly<Record<string, string>> = {
  text: icon(path('M3 3.5H13M8 3.5V13M6 13H10')),
  mtext: icon(path('M2.5 3.5H13.5M2.5 7H13.5M2.5 10.5H9') + ref('M12 10.5V13.5M10.5 12H13.5')),
  // The axes of a system: X to the right, Y up, the origin marked.
  ucs: icon(path('M3 13H13M3 13V3') + dot(3, 13)),
  ucsObject: icon(path('M3 13H13M3 13V3') + ref('M5 5L12 9') + dot(3, 13)),
  ucsTemporary: icon(dashed('M3 13H13M3 13V3', ACCENT) + dot(3, 13)),
  ucsWorld: icon(path('M3 13H13M3 13V3') + '<circle cx="3" cy="13" r="2.2"/>'),
  ucsPrevious: icon(path('M3 13H13M3 13V3') + ref('M8 6L5.5 8.5L8 11')),
  // A globe with a tag, and a globe with an arrow to the next.
  setCrs: icon(ref('M6.5 1.5A5 5 0 1 0 6.5 11.5A5 5 0 1 0 6.5 1.5M1.5 6.5H11.5M6.5 1.5C3.8 4.5 3.8 8.5 6.5 11.5C9.2 8.5 9.2 4.5 6.5 1.5') + path('M9 12.5L11 14.5L14.5 10.5')),
  convertCrs: icon(ref('M6.5 1.5A5 5 0 1 0 6.5 11.5A5 5 0 1 0 6.5 1.5M1.5 6.5H11.5M6.5 1.5C3.8 4.5 3.8 8.5 6.5 11.5C9.2 8.5 9.2 4.5 6.5 1.5') + path('M8 13.5H14.5M12.2 11.2L14.5 13.5L12.2 15.8')),
  ucsPanel: icon(path('M3 13H13M3 13V3') + ref('M6 3H13M6 6H13M6 9H10')),
  // Plan view: the axes turned level.
  planView: icon(path('M2.5 8H13.5M11 5.5L13.5 8L11 10.5') + ref('M4 12.5L7 9.5')),
  importInto: icon(path('M8 2.5V9.5M5 6.8L8 9.8L11 6.8') + ref('M2.5 11V13.5H13.5V11')),
};

/** Styles PRD D25, D27, D30: Insert symbol (a diamond on its hotspot), the size toggle, and update from library. */
const STYLE_ICONS: Readonly<Record<string, string>> = {
  insertSymbol: icon(path('M8 2.5L13.5 8L8 13.5L2.5 8Z') + dot(8, 8)),
  cycleSize: arrowsAngleExpand,
  updateFromLibrary: arrowRepeat,
};

/** Annotation PRD M2, M6: blocks with attributes, fields, and text styles. */
const ANNOTATION_ICONS: Readonly<Record<string, string>> = {
  makeBlock: icon(path('M2.5 5.5H9.5V12.5H2.5Z') + ref('M9.5 8H13.5M11.8 6.3L13.5 8L11.8 9.7')),
  insertBlock: icon(path('M5 5.5H12V12.5H5Z') + ref('M2 3V8M2 8H4.5M3.2 6.8L4.5 8L3.2 9.2')),
  blockBase: icon(path('M3 5H13V13H3Z') + dot(3, 13)),
  blockRename: icon(path('M3 5H13V13H3Z') + ref('M5.5 9H10.5')),
  blockPurge: icon(path('M3 5H13V13H3Z') + ref('M5.5 7.5L10.5 10.5M10.5 7.5L5.5 10.5')),
  attdef: icon(path('M3 3.5H13V12.5H3Z') + ref('M5.5 10.5L8 5.5L10.5 10.5M6.3 9H9.7')),
  attdefEdit: icon(path('M3 3.5H11V12.5H3Z') + ref('M5 10L7 6L9 10M11.5 11.5L14 9')),
  attedit: icon(path('M3 3.5H13V12.5H3Z') + ref('M5.5 8H10.5M8 5.5V10.5')),
  attsync: icon(path('M3 3.5H11V12.5H3Z') + ref('M10.5 8H14M12.3 6.3L14 8L12.3 9.7')),
  attributeTable: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M2.5 6.5H13.5M2.5 9.5H13.5M7 3.5V12.5')),
  titleBlock: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M8 9.5H13.5M8 9.5V12.5M9.5 11H12')),
  updateField: icon(path('M2.5 5H13.5V11H2.5Z') + ref('M5 8H11M9.3 6.5L11 8L9.3 9.5')),
  textStyle: icon(path('M3 3.5H10M6.5 3.5V12.5M9 8.5H13M11 8.5V12.5')),
  textStyleCurrent: icon(path('M3 3.5H10M6.5 3.5V12.5') + ref('M9.5 11L11.3 12.8L14 9.5')),
  replacedFonts: icon(path('M3 12.5L6.5 3.5L10 12.5M4.3 9.5H8.7') + ref('M11 6H14M12.5 4.5L14 6L12.5 7.5')),
};

/** Annotation PRD D9, D10, D26: sheets, views, pictures and PDFs. */
const SHEET_ICONS: Readonly<Record<string, string>> = {
  sheetNew: icon(path('M3 2.5H10L13 5.5V13.5H3Z') + ref('M8 8V12M6 10H10')),
  sheetFromTemplate: icon(path('M3 2.5H10L13 5.5V13.5H3Z') + ref('M5.5 7H10.5M5.5 9.5H10.5M5.5 12H8')),
  sheetRename: icon(path('M3 2.5H10L13 5.5V13.5H3Z') + ref('M5.5 10H10.5')),
  sheetCopy: icon(path('M2.5 2.5H8.5V10.5H2.5Z') + ref('M6 5.5H12V13.5H6Z')),
  sheetMove: icon(path('M3 2.5H10L13 5.5V13.5H3Z') + ref('M5.5 8H10.5M8.8 6.3L10.5 8L8.8 9.7')),
  sheetDelete: icon(path('M3 2.5H10L13 5.5V13.5H3Z') + ref('M6 7.5L10 11.5M10 7.5L6 11.5')),
  sheetSetup: icon(path('M3 2.5H10L13 5.5V13.5H3Z') + ref('M5.5 6H10.5M5.5 8.5H10.5M5.5 11H10.5')),
  sheetSaveTemplate: icon(path('M3 2.5H10L13 5.5V13.5H3Z') + dot(8, 9)),
  viewAdd: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M8 6V10M6 8H10')),
  viewScale: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M5 10L11 6M5 10V8M11 6V8')),
  viewTurn: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M6 9A2.5 2.5 0 1 0 8 5.5M8 4L9.5 5.5L8 7')),
  viewLock: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M6.5 9H9.5V11.5H6.5ZM7 9V8A1 1 0 0 1 9 8V9')),
  viewOnOff: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + '<circle cx="8" cy="8" r="2" stroke="' + ACCENT + '"/>'),
  viewFreeze: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M8 5.5V10.5M5.8 6.8L10.2 9.2M5.8 9.2L10.2 6.8')),
  viewClip: icon(dashed('M2.5 3.5H13.5V12.5H2.5Z', ACCENT) + path('M5 6H11V10H5Z')),
  viewCorrection: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M5 8H11M8 5V11')),
  viewShow: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M4.5 8C6 5.5 10 5.5 11.5 8C10 10.5 6 10.5 4.5 8Z')),
  imagePlace: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M3.5 11L7 7.5L9.5 10L11 8.5L12.5 10.5') + dot(10.5, 6)),
  imageClip: icon(dashed('M2.5 3.5H13.5V12.5H2.5Z', ACCENT) + ref('M4 11L7 8L9 10')),
  imageAdjust: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M5 6.5H11M5 9.5H11') + dot(7, 6.5) + dot(9.5, 9.5)),
  imageFrame: icon(path('M2.5 2.5H13.5V13.5H2.5Z') + ref('M5 5H11V11H5Z')),
  imageToBack: icon(path('M5.5 5.5H13V12.5H5.5Z') + ref('M3 3H10.5V10')),
  imageReplace: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M5 8H11M9.3 6.3L11 8L9.3 9.7')),
  imageManager: icon(path('M2.5 3.5H13.5V12.5H2.5Z') + ref('M5 6H11M5 8.5H11M5 11H8')),
  pdfPlace: icon(path('M3.5 2.5H10L12.5 5V13.5H3.5Z') + ref('M5.5 9.5H10.5M5.5 11.5H9')),
  pdfClip: icon(dashed('M3.5 2.5H12.5V13.5H3.5Z', ACCENT) + ref('M5.5 8H10.5')),
  pdfAdjust: icon(path('M3.5 2.5H10L12.5 5V13.5H3.5Z') + dot(7, 7) + dot(9.5, 10.5)),
  pdfScale: icon(path('M3.5 2.5H10L12.5 5V13.5H3.5Z') + ref('M5.5 11L10.5 7')),
  pdfLayers: icon(path('M3.5 2.5H10L12.5 5V13.5H3.5Z') + ref('M5.5 7.5H10.5M5.5 10H10.5')),
  pdfReplace: icon(path('M3.5 2.5H10L12.5 5V13.5H3.5Z') + ref('M5.5 8H10.5M8.8 6.3L10.5 8L8.8 9.7')),
};

/** Annotation PRD D4 to D8, D12, D23: dimensions, leaders, labels, tables and the check (stage4 dims-tools.md); the typed numbers' icon is their window's too. */
const DIMENSION_ICONS: Readonly<Record<string, string>> = {
  dimLinear: lucide(lucideRulerDimensionLine),
  dimAligned: lucide(lucideMoveDiagonal),
  dimBaseline: lucide(lucideBetweenStart),
  dimContinue: lucide(lucideBetweenEnd),
  dimRadius: lucide(lucideRadius),
  dimDiameter: lucide(lucideDiameter),
  dimAngular: lucide(lucideAngle),
  dimOrdinate: lucide(lucideCornerRightUp),
  dimArc: lucide(lucideSpline),
  quickDim: lucide(lucideChartGantt),
  dimText: lucide(lucideTextCursorInput),
  dimTextEdit: lucide(lucideMove),
  dimFlip: lucide(lucideFlipHorizontal),
  dimStyle: lucide(lucideSettings2),
  dimApplyStyle: lucide(lucidePalette),
  dimOverride: lucide(lucideSlidersHorizontal),
  dimDissociate: lucide(lucideUnlink),
  dimReassociate: lucide(lucideLink),
  typedNumbers: lucide(lucideEqualApproximatelyNot),
  // D17 (image and icon export PRD, M7): the Timeline window and the Animate mode.
  timeline: lucide(lucideFilm),
  animate: lucide(lucideClapperboard),
  play: lucide(lucidePlay),
  pause: lucide(lucidePause),
  stepBack: lucide(lucideSkipBack),
  stepForward: lucide(lucideSkipForward),
  leader: lucide(lucideArrowUpRight),
  multileader: lucide(lucideWaypoints),
  leaderText: lucide(lucideMessageSquareText),
  multileaderEdit: lucide(lucideGitBranchPlus),
  leaderStyle: lucide(lucideSettings2),
  boundaryLabels: lucide(lucideTags),
  labelsRefresh: lucide(lucideRefresh),
  coordinateTable: lucide(lucideTable),
  coordinatesCsv: lucide(lucideFileSpreadsheet),
  legend: lucide(lucideListOrdered),
  northArrow: lucide(lucideCompass),
  scaleBar: lucide(lucideRuler),
  tablesRefresh: lucide(lucideRefresh),
  plotCheck: lucide(lucideClipboardCheck),
  plot: lucide(lucidePrinter),
  penTables: lucide(lucidePencilRuler),
};

/** PCB PRD §5.4 L6: the tools of a symbol and of a footprint. */
const PCB_ICONS: Readonly<Record<string, string>> = {
  pcbPin: icon(path('M3 8H10') + ref('M10 4V12') + dot(3, 8)),
  pcbPad: icon('<rect x="3" y="5" width="10" height="6" rx="1.5"/>' + dot(8, 8)),
  pcbPlaceholder: icon(path('M5 3.5H3.5V12.5H5M11 3.5H12.5V12.5H11') + ref('M6.5 10L8 6L9.5 10M7 8.8H9')),
  pcbPin1: icon('<circle cx="8" cy="8" r="4.5"/>' + dot(8, 8)),
  pcbPinsOnGrid: icon(path('M3 3H13V13H3Z') + ref('M3 8H13M8 3V13') + dot(8, 8)),
  // §5.10 T6: a footprint's 3D body, a box seen from a corner.
  pcbBody3d: icon(path('M8 2L14 5V11L8 14L2 11V5Z') + ref('M2 5L8 8L14 5M8 8V14')),
  // PCB PRD §5.5: a design's schematic tools.
  pcbPlace: icon(path('M5 4H11V12H5Z') + ref('M2 6H5M2 10H5M11 6H14M11 10H14')),
  pcbWire: icon(path('M2 12H8V4H14') + dot(2, 12) + dot(14, 4)),
  pcbLabel: icon(path('M2 12H6') + ref('M6 9H12L14 12L12 15H6Z') + dot(2, 12)),
  pcbGlobalLabel: icon(path('M2 8H4') + ref('M4 8L6 5H13V11H6Z') + dot(2, 8)),
  pcbPower: icon(path('M8 13V6') + ref('M4 6H12M5.5 4H10.5M7 2H9')),
  pcbNoConnect: icon(path('M2 8H8') + ref('M5.5 5.5L10.5 10.5M10.5 5.5L5.5 10.5')),
  // docs/mercator_simulation_PRD.md D7: a battery; a meter's needle; a probe's tip; a wave on a screen; a wave with its terminals; a sine in a
  // circle; a gain that falls; a W in a circle; lines of a logic analyser; a clock's square wave; words, ones and zeros.
  pcbSupply: icon(path('M8 1.5V6M3.5 6H12.5M8 10V14.5') + ref('M5.5 10H10.5')),
  pcbMultimeter: icon('<circle cx="8" cy="8" r="6"/>' + ref('M8 10.5L11 5.5M5 6.5A4.2 4.2 0 0 1 11 6.5') + dot(8, 10.5)),
  pcbProbe: icon(path('M8 14V9') + ref('M5 5.5A3 3.5 0 1 0 11 5.5A3 3.5 0 1 0 5 5.5Z') + dot(8, 14)),
  pcbOscilloscope: icon(path('M2 3H14V13H2Z') + ref('M3.5 8C5 4 6.5 4 8 8S11 12 12.5 8')),
  pcbGenerator: icon(path('M2 2.5H14V10H2Z') + ref('M4 6.5C5 4 7 4 8 6.5S11 9 12 6.5M4.5 10V14M11.5 10V14')),
  pcbSource: icon('<circle cx="8" cy="8" r="4.5"/>' + path('M8 1V3.5M8 12.5V15') + ref('M5.5 8C6.3 6 7.2 6 8 8S9.7 10 10.5 8')),
  pcbBode: icon(path('M2.5 2V13.5H14') + ref('M2.5 5H7.5C10 5 11 9 13.5 12')),
  pcbWattmeter: icon('<circle cx="8" cy="8" r="6"/>' + ref('M4.5 6L6.2 10.5L8 6.5L9.8 10.5L11.5 6')),
  pcbLogicAnalyser: icon(path('M2 5V2.5H6V5H10V2.5H14') + ref('M2 9.5H5V7H9V9.5H14M2 14V11.5H4V14H8V11.5H12V14H14')),
  pcbClock: icon(path('M2 11V5H6V11H10V5H14V11')),
  pcbWordGenerator: icon(path('M2 3H14V13H2Z') + ref('M5 5.5V10.5M7.5 5.5H10.5V10.5H7.5Z')),
  pcbJunction: icon(path('M2 8H14M8 8V14') + dot(8, 8)),
  pcbAnnotate: icon(path('M3 4H13V12H3Z') + ref('M5 10L6.5 6L8 10M5.5 8.8H7.5M9.5 6H11V10')),
  pcbErc: icon(path('M8 2L14 13H2Z') + ref('M8 6V9.5M8 11V11.2')),
  // The Checks window's warning (§5.5 C7): a circle, so it differs from an error's triangle by its shape, not its colour alone.
  pcbErcWarning: icon(path('M8 2A6 6 0 1 0 8.01 2Z') + ref('M8 5V8.5M8 10.5V10.7')),
  // §5.5 C9: a book (the library) with an arrow out of it into the design, and one back into it.
  pcbUpdate: icon(path('M2 3H7V13H2Z') + ref('M9 8H14M11.5 5.5L14 8L11.5 10.5')),
  pcbSaveLibrary: icon(path('M9 3H14V13H9Z') + ref('M2 8H7M4.5 5.5L7 8L4.5 10.5')),
  // §5.6 B1: the stack, layers one over the other; the board's edge, a rectangle with a cut corner.
  pcbBoardSetup: icon(path('M2 4H14M2 8H14M2 12H14') + ref('M4 2V14')),
  pcbOutline: icon(path('M2 3H11L14 6V13H2Z') + dot(2, 3)),
  // §5.6 B2: a footprint (two pads) set down on the board's edge; the sync frozen, a snowflake.
  pcbPlaceBoard: icon(path('M2 13H14') + ref('M4 6H7V10H4ZM9 6H12V10H9Z')),
  // Command UI PRD D45: footprints in a board of their own, set out by themselves.
  pcbPlaceAll: icon(path('M2 2H14V14H2Z') + ref('M4.5 4.5H7V7H4.5ZM9 4.5H11.5V7H9ZM4.5 9H7V11.5H4.5ZM9 9H11.5V11.5H9Z')),
  pcbFreeze: icon(path('M8 2V14M2.8 5L13.2 11M2.8 11L13.2 5') + ref('M6.5 3L8 4.5L9.5 3M6.5 13L8 11.5L9.5 13')),
  // §5.6 B4–B8: a footprint turned over; a track with a 45° bend between two pads; a segment dragged along its normal; a pour's
  // hatched area; the rules as a ruler; DRC, a board with a cross; a mounting hole.
  // Command UI PRD D43: a footprint with an arrow each way.
  pcbMove: icon(ref('M5.5 5.5H10.5V10.5H5.5Z') + path('M8 1V4M8 12V15M1 8H4M12 8H15M6.5 2.5L8 1L9.5 2.5M6.5 13.5L8 15L9.5 13.5M2.5 6.5L1 8L2.5 9.5M13.5 6.5L15 8L13.5 9.5')),
  pcbFlip: icon(path('M8 2V14') + ref('M3 5H6V11H3ZM10 5H13V11H10Z') + path('M5 3.5L8 2L11 3.5')),
  pcbRoute: icon(path('M3 12H7L11 8V4') + dot(3, 12) + dot(11, 4)),
  // Command UI PRD D41: a via's ring and drill, with a track into it.
  pcbVia: icon(path('M8 4A4 4 0 1 0 8.01 4Z') + dot(8, 8) + ref('M1 8H4M12 8H15')),
  // Q-D21e: the same two with a dimension line, for the size that is asked first.
  pcbTrackSize: icon(path('M2 5.5H14M2 10.5H14') + ref('M8 1V5M8 15V11M6.5 3.5L8 5L9.5 3.5M6.5 12.5L8 11L9.5 12.5')),
  pcbViaSize: icon(path('M8 2A4 4 0 1 0 8.01 2Z') + dot(8, 6) + ref('M4 13H12M5.5 11.5L4 13L5.5 14.5M10.5 11.5L12 13L10.5 14.5')),
  pcbDrag: icon(path('M2 11H6L8 9H14') + ref('M8 4V8M6.5 5.5L8 4L9.5 5.5')),
  pcbZone: icon(path('M2 3H14V13H2Z') + ref('M2 7L6 3M2 11L10 3M4 13L14 3M8 13L14 7M12 13L14 11')),
  pcbRules: icon(path('M2 6H14V10H2Z') + ref('M4 6V8M6 6V7M8 6V8M10 6V7M12 6V8')),
  pcbDrc: icon(path('M2 3H14V13H2Z') + ref('M5 6L11 12M11 6L5 12')),
  pcbHole: icon(path('M8 3A5 5 0 1 0 8.01 3Z') + ref('M8 6A2 2 0 1 0 8.01 6Z')),
  // §5.7 F4-F6: the fab's files, a board with an arrow out of it; the BOM, a list with a part beside each line; the board as a
  // drawing, a sheet with a board on it.
  pcbFab: icon(path('M2 5H10V13H2Z') + ref('M9 7L14 2M10.5 2H14V5.5')),
  pcbBom: icon(path('M6 4H14M6 8H14M6 12H14') + ref('M2 3H4V5H2ZM2 7H4V9H2ZM2 11H4V13H2Z')),
  pcbBoardExport: icon(path('M3 2H11L13 4V14H3Z') + ref('M5.5 6.5H10.5V11.5H5.5Z')),
  // §5.10 T7: the board in 3D, a slab seen from a corner with a part on it.
  pcbBoard3d: icon(path('M1 8.5L8 5L15 8.5L8 12ZM1 8.5V10.5L8 14L15 10.5V8.5') + ref('M6 8L8 7L10 8L8 9Z')),
  // docs/mercator_pcb_quality_PRD.md Q-D24: the board seen from below, a slab with the look going up to it.
  pcbBelow: icon(path('M1 4.5L8 1L15 4.5L8 8Z') + ref('M8 15V10.5M5.5 13L8 10.5L10.5 13')),
  // §5.11 I6: the design out to KiCad, a sheet with an arrow leaving it.
  pcbKicadExport: icon(path('M3 2H10V14H3Z') + ref('M7 8H15M12 5L15 8L12 11')),
  // §5.9 A9: a hierarchical label, a two-way arrow on a wire; a sheet symbol, a box with ports on its edge; a bus, a thick line with
  // wires leaving it; another gate added beside a placed one; two pins crossing; two gates trading places.
  pcbHierLabel: icon(path('M2 8H4') + ref('M4 8L6.5 5.5H11.5L14 8L11.5 10.5H6.5Z') + dot(2, 8)),
  pcbSheetSymbol: icon(path('M4 3H12V13H4Z') + ref('M2 6H4M2 10H4M12 8H14') + dot(4, 6) + dot(4, 10)),
  pcbBus: icon('<path d="M2 5H14" stroke-width="2.5"/>' + ref('M5 5L7 8V13M10 5L12 8V13')),
  pcbAddUnit: icon(path('M2 4H7V12H2Z') + ref('M9 4H14V12H9Z') + path('M11.5 6.5V9.5M10 8H13')),
  pcbPinSwap: icon(path('M3 3V13') + ref('M3 5H8L11 11H14M3 11H8L11 5H14')),
  pcbGateSwap: icon(path('M2 3H6V7H2ZM10 9H14V13H10Z') + ref('M7 5H12V8M9 11H4V8')),
  // §5.9 A2, A3, A6, A8: the autorouter, tracks laid by themselves round a spark; a keep-out, a crossed-out area; teardrops, a pad
  // whose track widens into it; a differential pair, two tracks side by side; a length group, tracks with a bracket; tuning, a
  // meander; the Lengths window, a ruler beside a list; the stack-up, layers of two thicknesses; an image traced to silkscreen.
  pcbAutoroute: icon(path('M2 12H6L9 9H14') + ref('M2 6H5L7 4H14') + path('M11 12.5L12 14L13 12.5')),
  // Followups PRD D7: rip-up, a track with a gap torn out of it.
  pcbRipup: icon(path('M2 11H5L7 9M10 6L12 4H14') + ref('M7.5 5.5L9.5 7.5M9.5 5.5L7.5 7.5')),
  pcbKeepOut: icon(path('M2 3H14V13H2Z') + ref('M2 3L14 13M14 3L2 13')),
  pcbTeardrops: icon('<circle cx="10.5" cy="8" r="3"/>' + ref('M2 7.5H5L8 5.5M2 8.5H5L8 10.5')),
  pcbDiffPair: icon(path('M2 6H8L11 3H14M2 10H8L11 7H14') + dot(2, 6) + dot(2, 10)),
  pcbLengthGroup: icon(path('M5 4H14M5 8H14M5 12H14') + ref('M3.5 3H2V13H3.5')),
  pcbTune: icon(path('M2 10H4V5H6V10H8V5H10V10H12V5H14')),
  pcbLengths: icon(path('M7 4H14M7 8H14M7 12H14') + ref('M2 2V14M2 4H4M2 8H3.5M2 12H4')),
  pcbStackup: icon('<path d="M2 4H14M2 12H14" stroke-width="2"/>' + ref('M2 6.5H14M2 9.5H14')),
  pcbSilkImage: icon(path('M2 3H14V13H2Z') + ref('M4 11L7 6L9.5 9.5L11 8L13 11')),
  // §5.9 A10: the variants, two lists with a part left out of one.
  pcbVariants: icon(path('M2 4H7M2 8H7M2 12H7') + ref('M9 4H14M9 12H14M10 7L13 9M13 7L10 9')),
  // Multi-board PRD: a board connection symbol, a wire that goes through a gap with two ends; the same with a tick; a new board beside one that
  // is there; a part on its way to another board; a footprint with pads of two kinds; another way to build it, two sets; a layout taken over.
  pcbBoardSymbol: icon(path('M1 8H5M11 8H15') + ref('M5 3V13M11 3V13M7 8H9') + dot(5, 8) + dot(11, 8)),
  pcbCompleteSymbol: icon(path('M1 6H5M11 6H15') + ref('M5 2V10M11 2V10M7 6H9') + path('M5 12.5L7.5 15L12 10.5')),
  pcbNewBoard: icon(path('M1 4H7V12H1Z') + ref('M9 4H15V12H9Z') + path('M12 6V10M10 8H14')),
  pcbSend: icon(path('M1 3H6V13H1Z') + ref('M10 3H15V13H10Z') + path('M3.5 8H12M9.5 5.5L12 8L9.5 10.5')),
  pcbFootprint: icon(path('M5 3H11V13H5Z') + ref('M2 5H4M2 8H4M2 11H4') + dot(13, 5) + dot(13, 8) + dot(13, 11)),
  // Simulation PRD D16: a part, a box with two pins, and the wave it answers with.
  pcbSimulate: icon(ref('M1 8H3M13 8H15') + path('M4.5 3.5V12.5L12 8Z')),
  pcbOpenInstrument: icon(ref('M2 3H14V13H2Z') + path('M4 9.5C5.5 5 6.5 5 8 8C9.5 11 10.5 11 12 6.5')),
  pcbSimulation: icon(ref('M3 3H13V13H3ZM1 8H3M13 8H15') + path('M4.5 8C5.5 4 7 4 8 8C9 12 10.5 12 11.5 8')),
  pcbNewImplementation: icon(path('M2 2H9V7H2Z') + ref('M2 9H5V14H2ZM6 9H9V14H6Z') + path('M13 5V11M10.5 8H15.5')),
  // Multi-board PRD D18: one design cut into two boards, with parts on each.
  pcbSplit: icon(path('M1 3H6.5V13H1ZM9.5 3H15V13H9.5Z') + ref('M8 1V15') + dot(3.75, 6) + dot(3.75, 10) + dot(12.25, 6) + dot(12.25, 10)),
  pcbTakeLayout: icon(ref('M2 2H10V8H2Z') + path('M6 8V14H14V6H10') + path('M4 5H8M10 11L12 13M12 11L10 13')),
  // Multi-board PRD D34: three boards on one panel, with the lines they come apart along.
  pcbPanel: icon(path('M1 2H15V14H1Z') + ref('M8 2V14M8 8H15')),
  // Multi-board PRD D50: the assembly's tree, a root with two lines under it.
  pcbAssembly: icon(path('M2 2H7V5H2Z') + ref('M4.5 5V12.5M4.5 8.5H9M4.5 12.5H9') + path('M9 7H14V10H9ZM9 11H14V14H9Z')),
  // Multi-board PRD D17: the connections, two boards with a connector between them.
  pcbConnections: icon(path('M1 3H15M1 13H15') + ref('M5 3V6M8 3V6M11 3V6M5 10V13M8 10V13M11 10V13') + path('M3.5 6H12.5V10H3.5Z')),
  // §5.8 J5, J7: a reference, a sheet with another's corner on it and a link; a tie, a shape held to a point; the links, two linked rings.
  linkReference: icon(path('M2 2H10V10H2Z') + ref('M6 6H14V14H6Z')),
  linkTie: icon(path('M3 3H9V9H3Z') + ref('M9 9L13 13') + dot(13, 13)),
  links: icon(path('M6.5 9.5L9.5 6.5M7 4.5L8.5 3A2.5 2.5 0 0 1 13 7.5L11.5 9M9 11.5L7.5 13A2.5 2.5 0 0 1 3 8.5L4.5 7')),
};

/** Every tool's icon, by its command's id; registered as `tool-<id>` (`provideAppIcons`). */
export const TOOL_ICONS: Readonly<Record<string, string>> = {
  ...PCB_ICONS,
  ...DRAW_ICONS,
  ...MODIFY_ICONS,
  ...ORGANISE_ICONS,
  ...SURVEY_ICONS,
  ...POINTER_ICONS,
  ...NAVIGATE_ICONS,
  ...MEASURE_ICONS,
  ...TEXT_UCS_ICONS,
  ...STYLE_ICONS,
  ...ANNOTATION_ICONS,
  ...SHEET_ICONS,
  ...DIMENSION_ICONS,
};
