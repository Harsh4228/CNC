// Workholding and tool-holder presets: lathe chucks, vices, steep-taper / HSK / ER holders, turret holders.
// Sizes come from the sources in sources.ts; null means the size was not found. Confidence says how far to trust a row.
import type { FixtureKind, FixturePreset } from './types'

type Row = Partial<FixturePreset> & Pick<FixturePreset, 'id' | 'kind' | 'maker' | 'model' | 'source' | 'confidence'>
const fx = (r: Row): FixturePreset => ({
  outerDiaMm: null, lengthMm: null, boreMm: null, jawHeightMm: null, jawWidthMm: null, openingMm: null, bodyHeightMm: null,
  gaugeLengthMm: null, flangeDiaMm: null, maxRpm: null, taper: null, taperLengthMm: null, threadNote: null, ...r,
})
const IN = 25.4
const inch = (v: number) => Math.round(v * IN * 10) / 10

const chuck = (id: string, maker: string, model: string, od: number, bore: number, rpm: number | null, source: string, confidence: FixturePreset['confidence'], note?: string) =>
  fx({ id, kind: 'CHUCK', maker, model, outerDiaMm: od, boreMm: bore, maxRpm: rpm, source, confidence, note })

/** Lathe 3-jaw power chucks. Chuck thickness was not readable in any source, so lengthMm stays empty: the simulator keeps its own default. */
export const LATHE_CHUCKS: FixturePreset[] = [
  chuck('kitagawa-b208', 'Kitagawa', 'B-208 (8 inch)', 210, 52, 5000, 'kitagawa-b200', 'high'),
  chuck('kitagawa-b206', 'Kitagawa', 'B-206 (6 inch)', 169, 45, 6000, 'kitagawa-b206a5', 'medium', 'Read as a search extract of the maker page (the page itself refused a direct read). Body length not given.'),
  chuck('kitagawa-b210', 'Kitagawa', 'B-210 (10 inch)', 254, 75, 4200, 'kitagawa-b206a5', 'medium', 'Outside diameter is the nominal 10 inch; 75 mm bore and 4200 rpm from the maker page extract. One listing of the B-210X says 78 mm bore: check your variant.'),
  chuck('kitagawa-b212', 'Kitagawa', 'B-212 (12 inch)', 304, 91, 3300, 'kitagawa-b200', 'high'),
  chuck('kitagawa-b215', 'Kitagawa', 'B-215 (15 inch)', 381, 100, 2800, 'kitagawa-b200', 'high'),
  chuck('samchully-mh206', 'Samchully', 'MH-206 (6 inch)', 175, 52, 6000, 'samchully-mh', 'medium'),
  chuck('samchully-mh208', 'Samchully', 'MH-208 (8 inch)', 210, 66, 5000, 'samchully-mh', 'low', 'Outside diameter and bore read clearly; the rpm column was scrambled in the PDF text.'),
  chuck('samchully-mh210', 'Samchully', 'MH-210 (10 inch)', 254, 82, 4500, 'samchully-mh', 'low', 'rpm reconstructed from a scrambled column: check the catalogue.'),
  chuck('samchully-mh212', 'Samchully', 'MH-212 (12 inch)', 315, 103, 3000, 'samchully-mh', 'low', 'rpm reconstructed from a scrambled column: check the catalogue.'),
  chuck('samchully-mh218', 'Samchully', 'MH-218 (18 inch)', 457, 166.5, 2000, 'samchully-mh', 'medium'),
  chuck('samchully-mh221', 'Samchully', 'MH-221 (21 inch)', 530, 166.5, 1700, 'samchully-mh', 'medium'),
  chuck('samchully-mh224', 'Samchully', 'MH-224 (24 inch)', 610, 190, 1400, 'samchully-mh', 'medium'),
]

/** Soft-jaw facts. Only the serration was found; blank jaw heights are shop-made, so the user types their own. */
export const LATHE_JAWS: FixturePreset[] = [
  fx({ id: 'kitagawa-jaw-serration', kind: 'SOFT_JAWS', maker: 'Kitagawa', model: 'Soft jaws, 1.5 mm x 60 degree serration (B-200 series)', source: 'kitagawa-b206-page', confidence: 'medium',
    note: 'Serration pitch only. Soft jaw height and length were not found in any public source: measure your own.' }),
]

const vice = (id: string, maker: string, model: string, width: number, opening: number | null, jawH: number | null, len: number | null, source: string, confidence: FixturePreset['confidence'], note?: string) =>
  fx({ id, kind: 'VICE', maker, model, jawWidthMm: width, outerDiaMm: width, openingMm: opening, jawHeightMm: jawH, lengthMm: len, source, confidence, note })

/** Machine vices. Only Kurt was found with real figures; Glacern, Rohm, Schunk, Lang and Indian makers were not. */
export const VMC_VICES: FixturePreset[] = [
  vice('kurt-d688', 'Kurt', 'D688 AngLock (6 inch jaw)', inch(6), inch(8.8), null, inch(16.75), 'kurt-d688', 'medium', 'Opening 8.8 inch in most listings; length from one listing.'),
  vice('kurt-d675', 'Kurt', 'D675 AngLock (6 inch jaw)', inch(6), inch(7.5), null, inch(16.75), 'kurt-d688', 'low', 'Listings disagree: 7.5 inch or 8.75 inch opening. Measure yours.'),
  vice('kurt-d810', 'Kurt', 'D810 (8 inch jaw)', inch(8), inch(10), inch(2.2), inch(21.75), 'kurt-d688', 'medium', 'Jaw depth 2.2 inch, overall height 5.3125 inch, from one spec sheet.'),
  vice('lang-48155-77', 'LANG', 'Makro-Grip 125, 5-axis vise 48155-77', 77, 155, null, 160, 'lang-makro-grip', 'medium', 'Jaw width 77 and clamping range 0 to 155 from the maker page. Overall 160 x 125 x 89 mm: the page does not say the order, length 160 and height 89 are read by comparison with the 48305-125 page.'),
  vice('lang-48305-125', 'LANG', 'Makro-Grip 125, 5-axis vise 48305-125', 125, 305, null, 310, 'lang-makro-grip', 'high', 'Overall 310 x 125 x 89 mm, 310 mm long base body (maker page). Jaw height is not published.'),
]

const holder = (id: string, model: string, taper: string, flange: number | null, gauge: number | null, body: number | null, rpm: number | null, source: string, confidence: FixturePreset['confidence'], note?: string, taperLength: number | null = null, thread: string | null = null) =>
  fx({ id, kind: 'HOLDER', maker: 'Generic', model, taper, flangeDiaMm: flange, gaugeLengthMm: gauge, outerDiaMm: body, maxRpm: rpm, source, confidence, note, taperLengthMm: taperLength, threadNote: thread })

/** Steep-taper and HSK tool holders. Taper and flange sizes are standard; gauge length, nose diameter and rpm are typical catalogue values. */
export const TOOL_HOLDERS: FixturePreset[] = [
  holder('sk30-taper', 'SK30 / DIN 69871 taper', 'ISO 7388-1 / DIN 69871 SK30', 50, null, 31.75, null, 'haimer-din69871', 'medium', 'Gauge diameter 31.75, flange D4 50, taper length 47.8, pull stud M12 (Haimer table, column symbols not named on the page).', 47.8, 'M12'),
  holder('sk40-taper', 'SK40 / DIN 69871 taper', 'ISO 7388-1 / DIN 69871 SK40', 63.55, null, 44.45, null, 'haimer-din69871', 'high', 'Gauge diameter 44.45, taper length 68.4, pull stud M16.', 68.4, 'M16'),
  holder('sk50-taper', 'SK50 / DIN 69871 taper', 'ISO 7388-1 / DIN 69871 SK50', 97.5, null, 69.85, null, 'haimer-din69871', 'high', 'Gauge diameter 69.85, taper length 101.75, pull stud M24.', 101.75, 'M24'),
  holder('bt30-taper', 'BT30 / MAS 403 taper', 'MAS 403 BT30', 46, null, 31.75, null, 'bigdaishowa-steep', 'medium', 'Flange 46, gauge diameter 31.75, taper length 48.4 (Big Daishowa JIS B 6339 table; the length column label was missing, so read by position).', 48.4, 'M12'),
  holder('bt40-taper', 'BT40 / MAS 403 taper', 'MAS 403 BT40', 63, null, 44.45, null, 'bigdaishowa-steep', 'medium', 'Flange 63, gauge diameter 44.45, taper length 65.4 (Big Daishowa JIS B 6339 table; the length column label was missing, so read by position).', 65.4, 'M16'),
  holder('bt50-taper', 'BT50 / MAS 403 taper', 'MAS 403 BT50', 100, null, 69.85, null, 'bigdaishowa-steep', 'medium', 'Flange 100, gauge diameter 69.85, taper length 101.8 (Big Daishowa JIS B 6339 table; the length column label was missing, so read by position).', 101.8, 'M24'),
  holder('cat40-taper', 'CAT40 / ANSI B5.50 taper', 'CAT40', 63.5, null, 44.45, null, 'mas403', 'medium', 'Pull stud 5/8-11 UNC. Taper length not read in any public page: the simulator draws it like the DIN 69871 taper.', null, '5/8-11 UNC'),
  holder('cat50-taper', 'CAT50 / ANSI B5.50 taper', 'CAT50', 98.4, null, 69.85, null, 'mas403', 'medium', 'Pull stud 1-8 UNC. Taper length not read in any public page: the simulator draws it like the DIN 69871 taper.', null, '1-8 UNC'),
  holder('hsk-a40', 'HSK-A40 / ISO 12164-1', 'HSK-A40', 40, null, null, null, 'haimer-hsk', 'medium', 'Flange diameter 40, shank length 20, thread M12 x 1 (Haimer table, column symbols not named).', 20, 'M12 x 1'),
  holder('hsk-a50', 'HSK-A50 / ISO 12164-1', 'HSK-A50', 50, null, null, null, 'haimer-hsk', 'medium', 'Flange diameter 50, shank length 25, thread M16 x 1 (Haimer table, column symbols not named).', 25, 'M16 x 1'),
  holder('hsk-a63', 'HSK-A63 / ISO 12164-1', 'HSK-A63', 63, null, 48, null, 'haimer-hsk', 'medium', 'Flange diameter 63, shank length 32, thread M18 x 1 (Haimer table); taper large diameter 48 is the well-known value, not re-fetched.', 32, 'M18 x 1'),
  holder('hsk-a100', 'HSK-A100 / ISO 12164-1', 'HSK-A100', 100, null, 75, null, 'haimer-hsk', 'medium', 'Flange diameter 100, shank length 50, thread M24 x 1.5; taper large diameter 75.013 in the Haimer row.', 50, 'M24 x 1.5'),
  holder('bt40-er32-70', 'BT40 + ER32, gauge length 70', 'BT40', 63, 70, 50, 12000, 'typical-holder', 'low', 'ER32 nut 50 mm outside diameter. rpm is typical for a standard nut: use the holder engraving.'),
  holder('bt40-er32-100', 'BT40 + ER32, gauge length 100', 'BT40', 63, 100, 50, 12000, 'typical-holder', 'low'),
  holder('bt40-er25-70', 'BT40 + ER25, gauge length 70', 'BT40', 63, 70, 42, 15000, 'typical-holder', 'low', 'ER25 nut 42 mm outside diameter.'),
  holder('bt40-er16-70', 'BT40 + ER16, gauge length 70', 'BT40', 63, 70, 28, 20000, 'typical-holder', 'low', 'ER16 nut 28 mm outside diameter.'),
  holder('bt40-shrink-90', 'BT40 shrink-fit, gauge length 90', 'BT40', 63, 90, 32, 20000, 'typical-holder', 'low', 'Slim nose; check the holder for its own limit.'),
  holder('bt40-endmill-weldon-63', 'BT40 end-mill holder (side lock), gauge length 63', 'BT40', 63, 63, 48, 8000, 'typical-holder', 'low'),
  holder('bt40-face-arbor-50', 'BT40 face-mill arbor, gauge length 50', 'BT40', 63, 50, 60, 8000, 'typical-holder', 'low'),
  holder('bt40-drillchuck-100', 'BT40 drill chuck arbor, gauge length 100', 'BT40', 63, 100, 40, 6000, 'typical-holder', 'low'),
  holder('bt50-er32-100', 'BT50 + ER32, gauge length 100', 'BT50', 100, 100, 50, 8000, 'typical-holder', 'low'),
  holder('bt50-face-arbor-60', 'BT50 face-mill arbor, gauge length 60', 'BT50', 100, 60, 100, 6000, 'typical-holder', 'low'),
]

/** ER collet sizes (DIN 6499): collet outside diameter and length from the Iscar sheet; clamping range and nut size from the well-known ER tables. */
export interface ErSize extends Pick<FixturePreset, 'source' | 'confidence'> { size: string; colletDiaMm: number; colletLengthMm: number; maxClampMm: number; nutDiaMm: number }
export const ER_SIZES: ErSize[] = [
  { size: 'ER16', colletDiaMm: 17, colletLengthMm: 27, maxClampMm: 10, nutDiaMm: 28, source: 'iscar-er', confidence: 'medium' },
  { size: 'ER20', colletDiaMm: 21, colletLengthMm: 31, maxClampMm: 13, nutDiaMm: 34, source: 'iscar-er', confidence: 'medium' },
  { size: 'ER25', colletDiaMm: 26, colletLengthMm: 35, maxClampMm: 16, nutDiaMm: 42, source: 'iscar-er', confidence: 'medium' },
  { size: 'ER32', colletDiaMm: 33, colletLengthMm: 40, maxClampMm: 20, nutDiaMm: 50, source: 'iscar-er', confidence: 'medium' },
  { size: 'ER40', colletDiaMm: 41, colletLengthMm: 46, maxClampMm: 26, nutDiaMm: 63, source: 'iscar-er', confidence: 'medium' },
]

const turret = (id: string, model: string, shank: number, collar: number | null, source: string, confidence: FixturePreset['confidence'], note?: string) =>
  fx({ id, kind: 'TURRET_HOLDER', maker: 'Generic', model, outerDiaMm: shank, flangeDiaMm: collar, source, confidence, note })

/** Lathe turret holders: VDI size = shank diameter in mm; square-shank boring bar holders by shank side. */
export const TURRET_HOLDERS: FixturePreset[] = [
  turret('vdi30', 'VDI 30 (DIN 69880)', 30, 68, 'hoffmann-vdi', 'medium', 'Shank 30 mm, collar 68 mm.'),
  turret('vdi40', 'VDI 40 (DIN 69880)', 40, 83, 'hoffmann-vdi', 'medium', 'Shank 40 mm, collar 83 mm.'),
  turret('vdi50', 'VDI 50 (DIN 69880)', 50, null, 'hoffmann-vdi', 'low', 'Shank diameter follows the size number; collar was not found.'),
  turret('bmt55', 'BMT55 (bolt-on turret)', 55, null, 'typical-holder', 'low', 'Size number only; the bolt pattern differs per turret maker. Not found in a public table.'),
  turret('bmt65', 'BMT65 (bolt-on turret)', 65, null, 'typical-holder', 'low', 'Size number only; the bolt pattern differs per turret maker. Not found in a public table.'),
  turret('square-20', 'Square shank holder 20 x 20', 20, null, 'iso-5611-square', 'medium', 'Shank side 20 mm.'),
  turret('square-25', 'Square shank holder 25 x 25', 25, null, 'iso-5611-square', 'medium', 'Shank side 25 mm.'),
]

export const ALL_FIXTURE_PRESETS: FixturePreset[] = [...LATHE_CHUCKS, ...LATHE_JAWS, ...VMC_VICES, ...TOOL_HOLDERS, ...TURRET_HOLDERS]
export const presetById = (id: string): FixturePreset | undefined => ALL_FIXTURE_PRESETS.find(p => p.id === id)
export const presetsOfKind = (k: FixtureKind): FixturePreset[] => ALL_FIXTURE_PRESETS.filter(p => p.kind === k)
