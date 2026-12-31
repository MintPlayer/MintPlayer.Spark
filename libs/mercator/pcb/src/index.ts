// @mintplayer/mercator-pcb: the TypeScript build of Mercator's PCB core (docs/mercator_pcb_PRD.md D16). Everything under ./generated
// is written by Polyglot from ../Mercator.Pcb/pg by the Nx `generate` target.
export * from './generated/connectivity';
export * from './generated/router';
export * from './generated/stackup';
export * from './generated/meander';
export * from './generated/pack';
// The package catalogue's name parsers (#904, D30): the pack build and the parts page read the same names.
export { PackageName, packageLabel, parseKicadPackage, parseLibrepcbPackage, parsePackage } from './generated/packagename';
export * from './bench';
export * from './pack-drawing';
export * from './body-shapes';
export * from './part-preview';
export * from './component-map';
export * from './new-component';
export * from './pours';
// What is drawn on the copper and outline layers (docs/mercator_command_ui_PRD.md D35, D36).
export * from './copper-nets';
export * from './outline-loops';
export * from './footprint-filters';
// The fab files and the board as a drawing (docs/mercator_pcb_PRD.md §5.7 F1, F2, F6).
export * from './fab-board';
export * from './fab';
export { drawnPads, fabTurn, type DrawnPad } from './fab-turns';
export { fabComponentLayer, fabIpc2581, fabIpc356 } from './fab-ipc';
export * from './board-document';
export * from './cable-drawing';
export * from './board-reference';
// What the app needs of the wizard and the pin table, by name: both modules have helpers of the same names (ceilOf, addText).
export { chipPreset, headerPreset, makeFootprint, sodPreset, WizardChipKind, WizardDensity, WizardFamily, WizardInput, wizardPreset } from './generated/wizard';
export { makeBoxSymbol, parsePinTable, PinRow, PinTable } from './generated/boxsymbol';
// The netlist and the electrical rules check (docs/mercator_pcb_PRD.md §5.5 C5, C7), by name: both modules have small helpers of common names.
export { netlist, junctionsNeeded, Schematic, SchematicNet, SchematicPinType, Netlist, DanglingEnd, JunctionPoint, SheetWire, SheetPin, SheetJunction, SheetLabel, SheetLabelKind, SheetNoConnect, SheetTerminal, SheetSymbol, SheetSymbolPin, SheetBus, SheetBusSegment, busMembers } from './generated/schematic';
export { erc, ErcMarker, ErcPart, ErcGate, ErcSeverity } from './generated/erc';
// The design rule check of a board (docs/mercator_pcb_PRD.md §5.6 B7, D13).
export { drc, noNetName, Board, BoardNet, BoardTrack, BoardVia, BoardPad, BoardZoneFill, BoardOutline, BoardSilk, BoardCourtyard, BoardKeepOut, DrcRules, DrcNetClass, DrcMarker, DrcSeverity, DrcPair, DrcLengthGroup } from './generated/drc';
// Teardrops (§5.9 A6), on clipper2-ts as the pours are.
export * from './teardrops';
// L3's KiCad reader, for the parts page's "Import KiCad parts…" (docs/mercator_pcb_PRD.md §5.4 L8).
export { readKicadFootprint, readKicadSymbols } from './generated/kicad';
// The autorouter (docs/mercator_pcb_PRD.md §5.9 A2, D14, S9).
export * from './generated/autoroute';
// Which board each part goes on (docs/mercator_multi_board_PRD.md D18, D19, S10).
export { SplitBoard, SplitInput, SplitNet, SplitResult, SplitUnit, splitUnits } from './generated/split';
export * from './autoroute-run';
export * from './auto-place';
// Several boards from one schematic (docs/mercator_multi_board_PRD.md D44): what stays together, and where a board connection symbol goes.
export * from './board-blocks';
export * from './board-split';
export * from './board-cut';
// The connectors between boards (D9, D12): what Mercator makes itself, and which pin meets which.
export * from './connectors';
// Several boards made as one (D34).
export * from './panel-pack';
export * from './panel';
export * from './panel-fab';
// The board in 3D (§5.10 T3): what the 3D view draws of a fab board.
export * from './board-3d';
// The KiCad 8 project export (#851 P8 I1): the plain model it takes, and its writer.
export {
  KicadOutBoard,
  KicadOutDesign,
  KicadOutFile,
  KicadOutFootprint,
  KicadOutInstance,
  KicadOutKeepOut,
  KicadOutLabel,
  KicadOutLine,
  KicadOutNet,
  KicadOutNetClass,
  KicadOutPadNet,
  KicadOutPoint,
  KicadOutPolygon,
  KicadOutProperty,
  KicadOutSheet,
  KicadOutSheetPort,
  KicadOutSheetSymbol,
  KicadOutSymbol,
  KicadOutText,
  KicadOutTrack,
  KicadOutVia,
  KicadOutWire,
  KicadOutZone,
  kicadCopperName,
  writeKicadProject,
} from './generated/kicadwrite';
// P8 (issue #851): the XML reader, EAGLE import (.lbr into the pack model, .sch and .brd into an ImportedDesign) and the design drawing builder.
export { parseXml, XmlAttr, XmlNode, XmlParse } from './generated/xml';
export { readEagleDesign, readEagleLibrary } from './generated/eagle';
// EasyEDA Standard's source JSON (#851 P8 I4), and the JSON reader it is built on.
export { easyedaKind, readEasyedaDesign, readEasyedaPart } from './generated/easyeda';
export { parseJson, JsonKind, JsonMember, JsonParse, JsonValue } from './generated/json';
export * from './generated/importdesign';
export { importedDesignToDrawing } from './design-drawing';
