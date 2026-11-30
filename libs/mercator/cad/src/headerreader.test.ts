import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACadVersion, CadHeader, Color, DwgFileReader, ElapsedTime, JulianDate, XY, XYZ } from './index';

// The HEADER section of an ASCII DXF: each $VARIABLE's group values, numbers parsed (handles from hex).
function readDxfHeader(text: string): Map<string, (number | string)[]> {
  const lines = text.split(/\r?\n/);
  const variables = new Map<string, (number | string)[]>();
  let current: (number | string)[] | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const value = lines[i + 1].trim();
    if (code === 0 && value === 'ENDSEC') {
      break;
    }
    if (code === 9) {
      current = [];
      variables.set(value, current);
    } else if (current) {
      const isText = code <= 9 && code !== 5;
      current.push(isText ? value : code === 5 ? parseInt(value, 16) : Number(value));
    }
  }
  return variables;
}

type Value = number | boolean | string | Color | XY | XYZ | JulianDate | ElapsedTime;
// A header value as the DXF writes it: booleans as 0/1, colors as their index, points per coordinate, dates and
// durations in (Julian) days; null for a true color. The DXF header writes only AutoCAD's nearest index of a true
// color (group 62), which this library cannot reproduce (see Color.approxIndex).
function dxfValues(value: Value): (number | string)[] | null {
  if (typeof value === 'boolean') return [value ? 1 : 0];
  if (typeof value === 'number' || typeof value === 'string') return [value];
  if (value instanceof Color) return value.isTrueColor ? null : [value.index];
  if (value instanceof XYZ) return [value.x, value.y, value.z];
  if (value instanceof XY) return [value.x, value.y];
  if (value instanceof JulianDate) return [value.day + value.milliseconds / 86_400_000];
  return [value.days + value.milliseconds / 86_400_000];
}

// Each DXF header variable the DWG header section stores: the first version whose DWG has it, and its value here.
// Three things in the samples tell their DWG and DXF apart, and the list allows for them:
// - The DWG keeps TDCREATE and TDUPDATE in universal time: its TDCREATE equals the DXF's $TDUCREATE to the
//   millisecond, an hour before the local $TDCREATE. They are compared with $TDUCREATE and $TDUUPDATE.
// - The DXF was saved a second after the DWG: $TDUUPDATE, $TDINDWG and $TDUSRTIMER are each a second later, so
//   those three are compared to 2 seconds. That still tells the ODA specification's days from ACadSharp's hours.
// - Each save is a new $VERSIONGUID, and the DXF's $HANDSEED is past the DWG's; neither is compared. The first test
//   checks the DWG's seed against its own objects.
// R2004 and R2007 DXF write $XCLIPFRAME as a boolean (group 290), which cannot hold the DWG's 2 (DisplayNotPlot); it
// is compared from R2010, where it is group 280.
const V = ACadVersion;
const checks: [string, ACadVersion, (h: CadHeader) => Value][] = [
  ['$DIMASO', V.AC1012, h => h.associatedDimensions],
  ['$DIMSHO', V.AC1012, h => h.updateDimensionsWhileDragging],
  ['$PLINEGEN', V.AC1012, h => h.polylineLineTypeGeneration],
  ['$ORTHOMODE', V.AC1012, h => h.orthoMode],
  ['$REGENMODE', V.AC1012, h => h.regenerationMode],
  ['$FILLMODE', V.AC1012, h => h.fillMode],
  ['$QTEXTMODE', V.AC1012, h => h.quickTextMode],
  ['$PSLTSCALE', V.AC1012, h => h.paperSpaceLineTypeScaling],
  ['$LIMCHECK', V.AC1012, h => h.limitCheckingOn],
  ['$USRTIMER', V.AC1012, h => h.userTimer],
  ['$SKPOLY', V.AC1012, h => h.sketchPolylines],
  ['$ANGDIR', V.AC1012, h => h.angularDirection],
  ['$SPLFRAME', V.AC1012, h => h.showSplineControlPoints],
  ['$MIRRTEXT', V.AC1012, h => h.mirrorText],
  ['$WORLDVIEW', V.AC1012, h => h.worldView],
  ['$TILEMODE', V.AC1012, h => h.showModelSpace],
  ['$PLIMCHECK', V.AC1012, h => h.paperSpaceLimitsChecking],
  ['$VISRETAIN', V.AC1012, h => h.retainXRefDependentVisibilitySettings],
  ['$DISPSILH', V.AC1012, h => h.displaySilhouetteCurves],
  ['$PELLIPSE', V.AC1012, h => h.createEllipseAsPolyline],
  ['$PROXYGRAPHICS', V.AC1012, h => h.proxyGraphics],
  ['$TREEDEPTH', V.AC1012, h => h.spatialIndexMaxTreeDepth],
  ['$LUNITS', V.AC1012, h => h.linearUnitFormat],
  ['$LUPREC', V.AC1012, h => h.linearUnitPrecision],
  ['$AUNITS', V.AC1012, h => h.angularUnit],
  ['$AUPREC', V.AC1012, h => h.angularUnitPrecision],
  ['$ATTMODE', V.AC1012, h => h.attributeVisibility],
  ['$PDMODE', V.AC1012, h => h.pointDisplayMode],
  ['$USERI1', V.AC1012, h => h.userShort1],
  ['$USERI5', V.AC1012, h => h.userShort5],
  ['$SPLINESEGS', V.AC1012, h => h.numberOfSplineSegments],
  ['$SURFU', V.AC1012, h => h.surfaceDensityU],
  ['$SURFV', V.AC1012, h => h.surfaceDensityV],
  ['$SURFTYPE', V.AC1012, h => h.surfaceType],
  ['$SURFTAB1', V.AC1012, h => h.surfaceMeshTabulationCount1],
  ['$SURFTAB2', V.AC1012, h => h.surfaceMeshTabulationCount2],
  ['$SPLINETYPE', V.AC1012, h => h.splineType],
  ['$SHADEDGE', V.AC1012, h => h.shadeEdge],
  ['$SHADEDIF', V.AC1012, h => h.shadeDiffuseToAmbientPercentage],
  ['$UNITMODE', V.AC1012, h => h.unitMode],
  ['$MAXACTVP', V.AC1012, h => h.maxViewportCount],
  ['$ISOLINES', V.AC1012, h => h.surfaceIsolineCount],
  ['$CMLJUST', V.AC1012, h => h.currentMultiLineJustification],
  ['$TEXTQLTY', V.AC1012, h => h.textQuality],
  ['$LTSCALE', V.AC1012, h => h.lineTypeScale],
  ['$TEXTSIZE', V.AC1012, h => h.textHeightDefault],
  ['$TRACEWID', V.AC1012, h => h.traceWidthDefault],
  ['$SKETCHINC', V.AC1012, h => h.sketchIncrement],
  ['$FILLETRAD', V.AC1012, h => h.filletRadius],
  ['$THICKNESS', V.AC1012, h => h.thicknessDefault],
  ['$ANGBASE', V.AC1012, h => h.angleBase],
  ['$PDSIZE', V.AC1012, h => h.pointDisplaySize],
  ['$PLINEWID', V.AC1012, h => h.polylineWidthDefault],
  ['$USERR1', V.AC1012, h => h.userDouble1],
  ['$USERR5', V.AC1012, h => h.userDouble5],
  ['$CHAMFERA', V.AC1012, h => h.chamferDistance1],
  ['$CHAMFERB', V.AC1012, h => h.chamferDistance2],
  ['$CHAMFERC', V.AC1012, h => h.chamferLength],
  ['$CHAMFERD', V.AC1012, h => h.chamferAngle],
  ['$FACETRES', V.AC1012, h => h.facetResolution],
  ['$CMLSCALE', V.AC1012, h => h.currentMultilineScale],
  ['$CELTSCALE', V.AC1012, h => h.currentEntityLinetypeScale],
  ['$MENU', V.AC1012, h => h.menuFileName],
  ['$TDUCREATE', V.AC1012, h => h.createDateTime],
  ['$TDUUPDATE', V.AC1012, h => h.updateDateTime],
  ['$TDINDWG', V.AC1012, h => h.totalEditingTime],
  ['$TDUSRTIMER', V.AC1012, h => h.userElapsedTimeSpan],
  ['$CECOLOR', V.AC1012, h => h.currentEntityColor],
  ['$PSVPSCALE', V.AC1015, h => h.viewportDefaultViewScaleFactor],
  ['$PINSBASE', V.AC1012, h => h.paperSpaceInsertionBase],
  ['$PEXTMIN', V.AC1012, h => h.paperSpaceExtMin],
  ['$PEXTMAX', V.AC1012, h => h.paperSpaceExtMax],
  ['$PLIMMIN', V.AC1012, h => h.paperSpaceLimitsMin],
  ['$PLIMMAX', V.AC1012, h => h.paperSpaceLimitsMax],
  ['$PELEVATION', V.AC1012, h => h.paperSpaceElevation],
  ['$PUCSORG', V.AC1012, h => h.paperSpaceUcsOrigin],
  ['$PUCSXDIR', V.AC1012, h => h.paperSpaceUcsXAxis],
  ['$PUCSYDIR', V.AC1012, h => h.paperSpaceUcsYAxis],
  ['$PUCSORGTOP', V.AC1015, h => h.paperSpaceOrthographicTopDOrigin],
  ['$PUCSORGBACK', V.AC1015, h => h.paperSpaceOrthographicBackDOrigin],
  ['$INSBASE', V.AC1012, h => h.modelSpaceInsertionBase],
  ['$EXTMIN', V.AC1012, h => h.modelSpaceExtMin],
  ['$EXTMAX', V.AC1012, h => h.modelSpaceExtMax],
  ['$LIMMIN', V.AC1012, h => h.modelSpaceLimitsMin],
  ['$LIMMAX', V.AC1012, h => h.modelSpaceLimitsMax],
  ['$ELEVATION', V.AC1012, h => h.elevation],
  ['$UCSORG', V.AC1012, h => h.modelSpaceOrigin],
  ['$UCSXDIR', V.AC1012, h => h.modelSpaceXAxis],
  ['$UCSYDIR', V.AC1012, h => h.modelSpaceYAxis],
  ['$UCSORGTOP', V.AC1015, h => h.modelSpaceOrthographicTopDOrigin],
  ['$UCSORGBACK', V.AC1015, h => h.modelSpaceOrthographicBackDOrigin],
  ['$DIMPOST', V.AC1012, h => h.dimensionPostFix],
  ['$DIMAPOST', V.AC1012, h => h.dimensionAlternateDimensioningSuffix],
  ['$DIMTOL', V.AC1012, h => h.dimensionGenerateTolerances],
  ['$DIMLIM', V.AC1012, h => h.dimensionLimitsGeneration],
  ['$DIMTIH', V.AC1012, h => h.dimensionTextInsideHorizontal],
  ['$DIMTOH', V.AC1012, h => h.dimensionTextOutsideHorizontal],
  ['$DIMSE1', V.AC1012, h => h.dimensionSuppressFirstExtensionLine],
  ['$DIMSE2', V.AC1012, h => h.dimensionSuppressSecondExtensionLine],
  ['$DIMALT', V.AC1012, h => h.dimensionAlternateUnitDimensioning],
  ['$DIMTOFL', V.AC1012, h => h.dimensionTextOutsideExtensions],
  ['$DIMSAH', V.AC1012, h => h.dimensionSeparateArrowBlocks],
  ['$DIMTIX', V.AC1012, h => h.dimensionTextInsideExtensions],
  ['$DIMSOXD', V.AC1012, h => h.dimensionSuppressOutsideExtensions],
  ['$DIMALTD', V.AC1012, h => h.dimensionAlternateUnitDecimalPlaces],
  ['$DIMZIN', V.AC1012, h => h.dimensionZeroHandling],
  ['$DIMSD1', V.AC1012, h => h.dimensionSuppressFirstDimensionLine],
  ['$DIMSD2', V.AC1012, h => h.dimensionSuppressSecondDimensionLine],
  ['$DIMTOLJ', V.AC1012, h => h.dimensionToleranceAlignment],
  ['$DIMJUST', V.AC1012, h => h.dimensionTextHorizontalAlignment],
  ['$DIMUPT', V.AC1012, h => h.dimensionCursorUpdate],
  ['$DIMTZIN', V.AC1012, h => h.dimensionToleranceZeroHandling],
  ['$DIMALTZ', V.AC1012, h => h.dimensionAlternateUnitZeroHandling],
  ['$DIMALTTZ', V.AC1012, h => h.dimensionAlternateUnitToleranceZeroHandling],
  ['$DIMTAD', V.AC1012, h => h.dimensionTextVerticalAlignment],
  ['$DIMADEC', V.AC1012, h => h.dimensionAngularDimensionDecimalPlaces],
  ['$DIMDEC', V.AC1012, h => h.dimensionDecimalPlaces],
  ['$DIMTDEC', V.AC1012, h => h.dimensionToleranceDecimalPlaces],
  ['$DIMALTU', V.AC1012, h => h.dimensionAlternateUnitFormat],
  ['$DIMALTTD', V.AC1012, h => h.dimensionAlternateUnitToleranceDecimalPlaces],
  ['$DIMSCALE', V.AC1012, h => h.dimensionScaleFactor],
  ['$DIMASZ', V.AC1012, h => h.dimensionArrowSize],
  ['$DIMEXO', V.AC1012, h => h.dimensionExtensionLineOffset],
  ['$DIMDLI', V.AC1012, h => h.dimensionLineIncrement],
  ['$DIMEXE', V.AC1012, h => h.dimensionExtensionLineExtension],
  ['$DIMRND', V.AC1012, h => h.dimensionRounding],
  ['$DIMDLE', V.AC1012, h => h.dimensionLineExtension],
  ['$DIMTP', V.AC1012, h => h.dimensionPlusTolerance],
  ['$DIMTM', V.AC1012, h => h.dimensionMinusTolerance],
  ['$DIMFXL', V.AC1021, h => h.dimensionFixedExtensionLineLength],
  ['$DIMJOGANG', V.AC1021, h => h.dimensionJoggedRadiusDimensionTransverseSegmentAngle],
  ['$DIMTFILL', V.AC1021, h => h.dimensionTextBackgroundFillMode],
  ['$DIMTFILLCLR', V.AC1021, h => h.dimensionTextBackgroundColor],
  ['$DIMAZIN', V.AC1015, h => h.dimensionAngularZeroHandling],
  ['$DIMARCSYM', V.AC1021, h => h.dimensionArcLengthSymbolPosition],
  ['$DIMTXT', V.AC1012, h => h.dimensionTextHeight],
  ['$DIMCEN', V.AC1012, h => h.dimensionCenterMarkSize],
  ['$DIMTSZ', V.AC1012, h => h.dimensionTickSize],
  ['$DIMALTF', V.AC1012, h => h.dimensionAlternateUnitScaleFactor],
  ['$DIMLFAC', V.AC1012, h => h.dimensionLinearScaleFactor],
  ['$DIMTVP', V.AC1012, h => h.dimensionTextVerticalPosition],
  ['$DIMTFAC', V.AC1012, h => h.dimensionToleranceScaleFactor],
  ['$DIMGAP', V.AC1012, h => h.dimensionLineGap],
  ['$DIMALTRND', V.AC1015, h => h.dimensionAlternateUnitRounding],
  ['$DIMCLRD', V.AC1012, h => h.dimensionLineColor],
  ['$DIMCLRE', V.AC1012, h => h.dimensionExtensionLineColor],
  ['$DIMCLRT', V.AC1012, h => h.dimensionTextColor],
  ['$DIMAUNIT', V.AC1015, h => h.dimensionAngularUnit],
  ['$DIMFRAC', V.AC1015, h => h.dimensionFractionFormat],
  ['$DIMLUNIT', V.AC1015, h => h.dimensionLinearUnitFormat],
  ['$DIMDSEP', V.AC1015, h => h.dimensionDecimalSeparator],
  ['$DIMTMOVE', V.AC1015, h => h.dimensionTextMovement],
  ['$DIMATFIT', V.AC1015, h => h.dimensionDimensionTextArrowFit],
  ['$DIMFXLON', V.AC1021, h => h.dimensionIsExtensionLineLengthFixed],
  ['$DIMTXTDIRECTION', V.AC1024, h => h.dimensionTextDirection],
  ['$DIMALTMZF', V.AC1024, h => h.dimensionAltMzf],
  ['$DIMALTMZS', V.AC1024, h => h.dimensionAltMzs],
  ['$DIMMZF', V.AC1024, h => h.dimensionMzf],
  ['$DIMMZS', V.AC1024, h => h.dimensionMzs],
  ['$DIMLWD', V.AC1015, h => h.dimensionLineWeight],
  ['$DIMLWE', V.AC1015, h => h.extensionLineWeight],
  ['$TSTACKALIGN', V.AC1015, h => h.stackedTextAlignment],
  ['$TSTACKSIZE', V.AC1015, h => h.stackedTextSizePercentage],
  ['$HYPERLINKBASE', V.AC1015, h => h.hyperLinkBase],
  ['$STYLESHEET', V.AC1015, h => h.styleSheetName],
  ['$CELWEIGHT', V.AC1015, h => h.currentEntityLineWeight],
  ['$ENDCAPS', V.AC1015, h => h.endCaps],
  ['$JOINSTYLE', V.AC1015, h => h.joinStyle],
  ['$LWDISPLAY', V.AC1015, h => h.displayLineWeight],
  ['$XEDIT', V.AC1015, h => h.xEdit],
  ['$EXTNAMES', V.AC1015, h => h.extendedNames],
  ['$PSTYLEMODE', V.AC1015, h => h.plotStyleMode],
  ['$OLESTARTUP', V.AC1015, h => h.loadOLEObject],
  ['$INSUNITS', V.AC1015, h => h.insUnits],
  ['$CEPSNTYPE', V.AC1015, h => h.currentEntityPlotStyle],
  ['$FINGERPRINTGUID', V.AC1015, h => h.fingerPrintGuid],
  ['$SORTENTS', V.AC1018, h => h.entitySortingFlags],
  ['$INDEXCTL', V.AC1018, h => h.indexCreationFlags],
  ['$HIDETEXT', V.AC1018, h => h.hideText],
  ['$XCLIPFRAME', V.AC1024, h => h.externalReferenceClippingBoundaryType],
  ['$DIMASSOC', V.AC1018, h => h.dimensionAssociativity],
  ['$HALOGAP', V.AC1018, h => h.haloGapPercentage],
  ['$OBSCOLOR', V.AC1018, h => h.obscuredColor],
  ['$OBSLTYPE', V.AC1018, h => h.obscuredType],
  ['$INTERSECTIONDISPLAY', V.AC1018, h => h.intersectionDisplay],
  ['$PROJECTNAME', V.AC1018, h => h.projectName],
  ['$CAMERADISPLAY', V.AC1021, h => h.cameraDisplayObjects],
  ['$STEPSPERSEC', V.AC1021, h => h.stepsPerSecond],
  ['$STEPSIZE', V.AC1021, h => h.stepSize],
  ['$3DDWFPREC', V.AC1021, h => h.dw3DPrecision],
  ['$LENSLENGTH', V.AC1021, h => h.lensLength],
  ['$CAMERAHEIGHT', V.AC1021, h => h.cameraHeight],
  ['$SOLIDHIST', V.AC1021, h => h.solidsRetainHistory],
  ['$SHOWHIST', V.AC1021, h => h.showSolidsHistory],
  ['$PSOLWIDTH', V.AC1021, h => h.sweptSolidWidth],
  ['$PSOLHEIGHT', V.AC1021, h => h.sweptSolidHeight],
  ['$LOFTANG1', V.AC1021, h => h.draftAngleFirstCrossSection],
  ['$LOFTANG2', V.AC1021, h => h.draftAngleSecondCrossSection],
  ['$LOFTMAG1', V.AC1021, h => h.draftMagnitudeFirstCrossSection],
  ['$LOFTMAG2', V.AC1021, h => h.draftMagnitudeSecondCrossSection],
  ['$LOFTPARAM', V.AC1021, h => h.solidLoftedShape],
  ['$LOFTNORMALS', V.AC1021, h => h.loftedObjectNormals],
  ['$LATITUDE', V.AC1021, h => h.latitude],
  ['$LONGITUDE', V.AC1021, h => h.longitude],
  ['$NORTHDIRECTION', V.AC1021, h => h.northDirection],
  ['$TIMEZONE', V.AC1021, h => h.timeZone],
  ['$LIGHTGLYPHDISPLAY', V.AC1021, h => h.displayLightGlyphs],
  ['$DWFFRAME', V.AC1021, h => h.dwgUnderlayFramesVisibility],
  ['$DGNFRAME', V.AC1021, h => h.dgnUnderlayFramesVisibility],
  ['$INTERFERECOLOR', V.AC1021, h => h.interfereColor],
  ['$CSHADOW', V.AC1021, h => h.shadowMode],
  ['$SHADOWPLANELOCATION', V.AC1021, h => h.shadowPlaneLocation],
];

// The creation date to the millisecond, the dates of the two saves to 2 seconds, other numbers to the DXF's 16
// significant digits.
function same(actual: number | string, expected: number | string, name: string): boolean {
  if (typeof actual === 'string' || typeof expected === 'string') return actual === expected;
  const tolerance =
    name === '$TDUCREATE'
      ? 1.2e-8
      : name.startsWith('$TD')
        ? 2 / 86_400
        : 1e-12 * Math.max(1, Math.abs(expected));
  return Math.abs(actual - expected) <= tolerance;
}

describe('DWG header section (headerreader.pg, TypeScript build)', () => {
  const samples = process.env['MERCATOR_S4_SAMPLES'];
  const dwgs = samples
    ? (readdirSync(samples, { recursive: true }) as string[]).filter(f => f.toLowerCase().endsWith('.dwg')).sort()
    : [];

  it.skipIf(!samples)('reads the header of every public sample DWG to its end sentinel', () => {
    expect(dwgs.length).toBeGreaterThan(0);
    for (const name of dwgs) {
      const reader = new DwgFileReader(readFileSync(join(samples!, name)));
      if (new TextDecoder('ascii').decode(reader.data.subarray(0, 6)) === 'AC1021') {
        continue;
      }
      const header = new CadHeader();
      const handles = reader.readHeader(header);
      expect(header.version, name).toBe(reader.fileHeader().version);
      expect(reader.notifications, name).toEqual([]);

      // The control objects, the named object dictionary, the two spaces' block records and the three standard
      // linetypes are objects of the drawing; the handle seed is past every handle.
      const objects = reader.readHandles();
      const required = {
        blockControlObject: handles.blockControlObject,
        layerControlObject: handles.layerControlObject,
        styleControlObject: handles.styleControlObject,
        linetypeControlObject: handles.linetypeControlObject,
        viewControlObject: handles.viewControlObject,
        ucsControlObject: handles.ucsControlObject,
        vportControlObject: handles.vportControlObject,
        appidControlObject: handles.appidControlObject,
        dimstyleControlObject: handles.dimstyleControlObject,
        dictionaryNamedObjects: handles.dictionaryNamedObjects,
        modelSpace: handles.modelSpace,
        paperSpace: handles.paperSpace,
        bylayer: handles.bylayer,
        byblock: handles.byblock,
        continuous: handles.continuous,
        clayer: handles.clayer,
      };
      for (const [key, handle] of Object.entries(required)) {
        expect(handle !== null && objects.has(handle), `${name} ${key} ${handle}`).toBe(true);
      }
      expect(handles.blockControlObject, name).toBe(1);
      expect(Math.max(...objects.keys()), name).toBeLessThan(header.handleSeed);
      expect(handles.handles().length, name).toBeGreaterThan(20);
    }
  });

  // The samples' DXF twins: AutoCAD wrote each drawing as DWG and as DXF of the same version.
  const twins = ['AC1015', 'AC1018', 'AC1024', 'AC1027', 'AC1032'];
  it.skipIf(!samples)('reads the same header variables as the DXF of the same drawing', () => {
    const mismatches: string[] = [];
    let compared = 0;
    for (const twin of twins) {
      const reader = new DwgFileReader(readFileSync(join(samples!, `sample_${twin}.dwg`)));
      const header = new CadHeader();
      reader.readHeader(header);
      const dxf = readDxfHeader(readFileSync(join(samples!, `sample_${twin}_ascii.dxf`), 'latin1'));
      // CECOLOR: index 193 in R2000, which has no true colors; from R2004 the CMC 0xC29B42EC, a true color.
      const color = header.currentEntityColor;
      expect(color.isTrueColor ? [color.r, color.g, color.b] : color.index, twin).toEqual(
        twin === 'AC1015' ? 193 : [155, 66, 236],
      );
      for (const [variable, since, value] of checks) {
        const expected = dxf.get(variable);
        if (header.version < since || expected === undefined) {
          continue;
        }
        const actual = dxfValues(value(header));
        if (actual === null) {
          continue;
        }
        compared++;
        if (actual.length !== expected.length || actual.some((a, i) => !same(a, expected[i], variable))) {
          mismatches.push(`${twin} ${variable}: dwg ${actual.join(',')} dxf ${expected.join(',')}`);
        }
      }
    }
    expect(compared).toBeGreaterThan(800);
    expect(mismatches).toEqual([]);
  });
});
