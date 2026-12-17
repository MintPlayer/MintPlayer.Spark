// Small EAGLE files written by hand from the format's structure for the tests (eagle.test.ts, design-drawing.test.ts). No file of an
// EAGLE library is in this repository.

const HEAD = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="9.6.2">
<drawing>
<settings><setting alwaysvectorfont="no"/></settings>
<grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
<layers>
<layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
<layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
<layer number="20" name="Dimension" color="15" fill="1" visible="yes" active="yes"/>
</layers>
`;

const TAIL = `</drawing>
</eagle>
`;

const PACKAGES = `<packages>
<package name="R0603">
<description>&lt;b&gt;RESISTOR&lt;/b&gt;&lt;p&gt;0603&lt;/p&gt;</description>
<wire x1="-0.8" y1="-0.4" x2="0.8" y2="-0.4" width="0.1" layer="51"/>
<wire x1="-1.5" y1="-0.8" x2="1.5" y2="-0.8" width="0.05" layer="39"/>
<wire x1="-1.5" y1="-0.8" x2="-1.5" y2="0.8" width="0.05" layer="39"/>
<wire x1="-0.3" y1="0.6" x2="0.3" y2="0.6" width="0.12" layer="21" curve="90"/>
<smd name="1" x="-0.8" y="0" dx="0.9" dy="0.95" layer="1" roundness="25"/>
<smd name="2" x="0.8" y="0" dx="0.9" dy="0.95" layer="1"/>
<text x="0" y="1.2" size="0.8" layer="25" align="bottom-center">&gt;NAME</text>
<text x="0" y="-1.2" size="0.8" layer="27" align="top-center">&gt;VALUE</text>
</package>
<package name="DIP2">
<pad name="1" x="0" y="0" drill="0.8" shape="square"/>
<pad name="2" x="2.54" y="0" drill="0.8" diameter="1.6" shape="long" rot="R90"/>
<hole x="5" y="0" drill="1.2"/>
<circle x="1" y="2" radius="1" width="0.2" layer="21"/>
<polygon width="0.1" layer="21"><vertex x="0" y="3"/><vertex x="1" y="3"/><vertex x="1" y="4"/></polygon>
<rectangle x1="0" y1="5" x2="2" y2="6" layer="41"/>
<dimension x1="0" y1="0" x2="1" y2="1" x3="0.5" y3="0.5" textsize="1" layer="48"/>
</package>
</packages>
`;

const PLAIN_PACKAGES = PACKAGES.replace(/<dimension[^>]*\/>\n/, '');

const SYMBOLS = `<symbols>
<symbol name="R">
<wire x1="-2.54" y1="0.762" x2="2.54" y2="0.762" width="0.254" layer="94"/>
<wire x1="2.54" y1="0.762" x2="2.54" y2="-0.762" width="0.254" layer="94"/>
<wire x1="2.54" y1="-0.762" x2="-2.54" y2="-0.762" width="0.254" layer="94"/>
<wire x1="-2.54" y1="-0.762" x2="-2.54" y2="0.762" width="0.254" layer="94"/>
<text x="0" y="1.5" size="1.778" layer="95" align="bottom-center">&gt;NAME</text>
<text x="0" y="-3.5" size="1.778" layer="96">&gt;VALUE</text>
<pin name="1" x="-5.08" y="0" visible="off" length="short" direction="pas"/>
<pin name="2" x="5.08" y="0" visible="off" length="short" direction="pas" rot="R180"/>
</symbol>
</symbols>
`;

const DEVICESETS = `<devicesets>
<deviceset name="R" prefix="R" uservalue="yes">
<description>&lt;b&gt;Resistor&lt;/b&gt;</description>
<gates>
<gate name="G$1" symbol="R" x="0" y="0"/>
</gates>
<devices>
<device name="0603" package="R0603">
<connects>
<connect gate="G$1" pin="1" pad="1"/>
<connect gate="G$1" pin="2" pad="2"/>
</connects>
<technologies>
<technology name=""><attribute name="MPN" value="RC0603"/></technology>
</technologies>
</device>
</devices>
</deviceset>
</devicesets>
`;

/** A library: one resistor of two SMD pads, a through-hole package, and a symbol of two pins. */
export const LBR = `${HEAD}<library>
<description>Test library</description>
${PACKAGES}${SYMBOLS}${DEVICESETS}</library>
${TAIL}`;

const SUPPLY = `<library name="supply1">
<packages>
</packages>
<symbols>
<symbol name="GND">
<wire x1="-1.27" y1="0" x2="1.27" y2="0" width="0.254" layer="94"/>
<pin name="GND" x="0" y="0" visible="off" length="short" direction="sup" rot="R270"/>
</symbol>
</symbols>
<devicesets>
<deviceset name="GND" prefix="GND">
<gates><gate name="1" symbol="GND" x="0" y="0"/></gates>
<devices><device name=""/></devices>
</deviceset>
</devicesets>
</library>
`;

const RCL = `<library name="rcl">
${PLAIN_PACKAGES}${SYMBOLS}${DEVICESETS}</library>
`;

/**
 * A schematic of one sheet: R1 (a resistor, turned 90) and a ground symbol, three nets (GND, one a label names, a named net with no label),
 * a junction and a note on the sheet's drawing.
 */
export const SCH = `${HEAD}<schematic xreflabel="%F%N/%S.%C%R" xrefpart="/%S.%C%R">
<libraries>
${RCL}${SUPPLY}</libraries>
<attributes>
</attributes>
<variantdefs>
</variantdefs>
<classes>
<class number="0" name="default" width="0" drill="0">
</class>
</classes>
<parts>
<part name="R1" library="rcl" deviceset="R" device="0603" value="10k"/>
<part name="R2" library="rcl" deviceset="R" device="0603"/>
<part name="GND1" library="supply1" deviceset="GND" device=""/>
</parts>
<sheets>
<sheet>
<plain>
<text x="20" y="100" size="2" layer="97">Test sheet</text>
</plain>
<instances>
<instance part="R1" gate="G$1" x="50.8" y="25.4" rot="R90"/>
<instance part="R2" gate="G$1" x="76.2" y="25.4" rot="MR0"/>
<instance part="GND1" gate="1" x="50.8" y="10.16"/>
</instances>
<busses>
</busses>
<nets>
<net name="GND" class="0">
<segment>
<pinref part="R1" gate="G$1" pin="1"/>
<pinref part="GND1" gate="1" pin="GND"/>
<wire x1="50.8" y1="20.32" x2="50.8" y2="10.16" width="0.1524" layer="91"/>
</segment>
</net>
<net name="N$1" class="0">
<segment>
<pinref part="R1" gate="G$1" pin="2"/>
<pinref part="R2" gate="G$1" pin="1"/>
<wire x1="50.8" y1="30.48" x2="50.8" y2="38.1" width="0.1524" layer="91"/>
<wire x1="50.8" y1="38.1" x2="71.12" y2="38.1" width="0.1524" layer="91"/>
<wire x1="71.12" y1="38.1" x2="71.12" y2="25.4" width="0.1524" layer="91"/>
<junction x="50.8" y="38.1"/>
</segment>
</net>
<net name="SIG" class="0">
<segment>
<pinref part="R2" gate="G$1" pin="2"/>
<wire x1="81.28" y1="25.4" x2="91.44" y2="25.4" width="0.1524" layer="91"/>
</segment>
</net>
</nets>
</sheet>
</sheets>
</schematic>
${TAIL}`;

/**
 * A board of 40 x 30 mm: R1 on the bottom turned 90 and R2 on top, a mounting hole, a track, a via, a pour on the bottom and a keep-out,
 * with design rules in mil and mm.
 */
export const BRD = `${HEAD}<board>
<plain>
<wire x1="0" y1="0" x2="40" y2="0" width="0" layer="20"/>
<wire x1="40" y1="0" x2="40" y2="30" width="0" layer="20"/>
<wire x1="40" y1="30" x2="0" y2="30" width="0" layer="20"/>
<wire x1="0" y1="30" x2="0" y2="0" width="0" layer="20"/>
<hole x="3" y="3" drill="3.2"/>
<polygon width="0.1" layer="41"><vertex x="30" y="20"/><vertex x="38" y="20"/><vertex x="38" y="28"/><vertex x="30" y="28"/></polygon>
<wire x1="2" y1="27" x2="10" y2="27" width="0.2" layer="21"/>
<text x="20" y="1" size="1.5" layer="21">BOARD</text>
</plain>
<libraries>
<library name="rcl">
${PLAIN_PACKAGES}</library>
</libraries>
<attributes>
</attributes>
<variantdefs>
</variantdefs>
<classes>
<class number="0" name="default" width="0" drill="0">
</class>
</classes>
<designrules name="default">
<param name="mdWireWire" value="8mil"/>
<param name="msWidth" value="0.15mm"/>
<param name="msDrill" value="0.3mm"/>
<param name="rlMinPadTop" value="10mil"/>
</designrules>
<autorouter>
</autorouter>
<elements>
<element name="R1" library="rcl" package="R0603" value="10k" x="12" y="10" rot="MR90"/>
<element name="R2" library="rcl" package="R0603" value="" x="30" y="10" locked="yes"/>
<element name="C9" library="rcl" package="DIP2" value="" x="20" y="20"/>
</elements>
<signals>
<signal name="GND">
<contactref element="R1" pad="1"/>
<contactref element="C9" pad="1"/>
<wire x1="12" y1="10" x2="20" y2="10" width="0.25" layer="1"/>
<via x="20" y="10" extent="1-16" drill="0.3"/>
<polygon width="0.2" layer="16" isolate="0.3" rank="2">
<vertex x="1" y="1"/>
<vertex x="39" y="1"/>
<vertex x="39" y="29"/>
<vertex x="1" y="29"/>
</polygon>
</signal>
<signal name="N$1">
<contactref element="R1" pad="2"/>
<contactref element="R2" pad="1"/>
<wire x1="12" y1="12" x2="30" y2="12" width="0.25" layer="16"/>
</signal>
</signals>
</board>
${TAIL}`;
