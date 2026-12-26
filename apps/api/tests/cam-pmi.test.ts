// Semantic PMI of STEP AP242 files (stepPmi.ts) and what the lathe code aims at with it (toleranceTargets.ts).
import { describe, expect, test } from 'bun:test'
import { pmiSummaryLines, pmiTargets, readStepPmi } from '@/modules/cam/stepPmi'
import { toleranceTargets } from '@/modules/cam/toleranceTargets'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import { stepWriter } from './helpers/stepWriter'

/** A Ø30 × 40 bush with a Ø10 bore, as CAD writes it */
function bush() {
  const s = stepWriter()
  s.cylinder(0, 40, 15, true)
  s.cylinder(0, 40, 5, false)
  s.disc(0, [[0, 0, 15], [0, 0, 5]], false)
  s.disc(40, [[0, 0, 15], [0, 0, 5]])
  return s.text()
}

/** The id of the face on a surface of this kind and radius (and the first plane at z, for PLANE) */
function faceId(text: string, surface: 'CYLINDRICAL_SURFACE' | 'PLANE', radius?: number) {
  const lines = text.split('\n')
  const surf = lines.find(l => (surface === 'PLANE' ? /=PLANE\(/.test(l) : l.includes(`CYLINDRICAL_SURFACE(`) && l.endsWith(`,${radius}.);`)))!
  const sid = surf.slice(1, surf.indexOf('='))
  const face = lines.find(l => l.includes('ADVANCED_FACE(') && l.includes(`,#${sid},`))!
  return face.slice(1, face.indexOf('='))
}

/** The bush with semantic PMI put in before ENDSEC (CAx-IF recommended practice) */
function withPmi(text: string, pmi: (od: string, bore: string, plane: string) => string) {
  const at = text.lastIndexOf('ENDSEC;')
  return text.slice(0, at) + pmi(faceId(text, 'CYLINDRICAL_SURFACE', 15), faceId(text, 'CYLINDRICAL_SURFACE', 5), faceId(text, 'PLANE')) + '\n' + text.slice(at)
}

const semantic = withPmi(bush(), (od, bore, plane) => `
#1001=PRODUCT_DEFINITION_SHAPE('','',$);
#1002=SHAPE_ASPECT('OD','',#1001,.T.);
#1003=GEOMETRIC_ITEM_SPECIFIC_USAGE('','',#1002,$,#${od});
#1004=DIMENSIONAL_SIZE(#1002,'diameter');
#1005=(LENGTH_MEASURE_WITH_UNIT()MEASURE_REPRESENTATION_ITEM()MEASURE_WITH_UNIT(LENGTH_MEASURE(30.),#999)REPRESENTATION_ITEM('nominal value'));
#1006=SHAPE_DIMENSION_REPRESENTATION('',(#1005),$);
#1007=DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(#1004,#1006);
#1008=LIMITS_AND_FITS('g','6','','');
#1009=PLUS_MINUS_TOLERANCE(#1008,#1004);
#1010=SHAPE_ASPECT('bore','',#1001,.T.);
#1011=GEOMETRIC_ITEM_SPECIFIC_USAGE('','',#1010,$,#${bore});
#1012=DIMENSIONAL_SIZE(#1010,'diameter');
#1013=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.),#999);
#1014=(LENGTH_MEASURE_WITH_UNIT()MEASURE_REPRESENTATION_ITEM()MEASURE_WITH_UNIT(LENGTH_MEASURE(0.015),#999)REPRESENTATION_ITEM('upper limit'));
#1015=TOLERANCE_VALUE(#1013,#1014);
#1016=PLUS_MINUS_TOLERANCE(#1015,#1012);
#1020=DATUM('','',#1001,.F.,'A');
#1021=DATUM_REFERENCE_COMPARTMENT('','',#1001,.F.,#1020,$);
#1022=DATUM_SYSTEM('','',#1001,.F.,(#1021));
#1023=(CIRCULAR_RUNOUT_TOLERANCE($)GEOMETRIC_TOLERANCE('runout','',#1024,#1002)GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE((#1022)));
#1024=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.02),#999);
#1025=SHAPE_ASPECT('top','',#1001,.T.);
#1026=GEOMETRIC_ITEM_SPECIFIC_USAGE('','',#1025,$,#${plane});
#1027=FLATNESS_TOLERANCE('','',#1028,#1025);
#1028=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.01),#999);
#1030=SHAPE_ASPECT('length','',#1001,.T.);
#1031=SHAPE_ASPECT('','',#1001,.T.);
#1032=DIMENSIONAL_LOCATION('linear distance','',#1030,#1031);
#1033=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(40.),#999);
#1034=SHAPE_DIMENSION_REPRESENTATION('',(#1033),$);
#1035=DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(#1032,#1034);
#1036=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(-0.1),#999);
#1037=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.1),#999);
#1038=TOLERANCE_VALUE(#1036,#1037);
#1039=PLUS_MINUS_TOLERANCE(#1038,#1032);`)

describe('reading semantic PMI from STEP AP242', () => {
  const pmi = readStepPmi(semantic)

  test('a diameter with an ISO 286 fit, tied to its outside face', () => {
    expect(pmi.sizes[0]).toEqual({ kind: 'DIAMETER', name: 'diameter', nominal: 30, upper: 29.993, lower: 29.98, fit: 'g6', faces: [{ surface: 'CYL', dia: 30, internal: false }] })
  })
  test('a bore with deviations and no written value takes the face\'s own diameter', () => {
    expect(pmi.sizes[1]).toEqual({ kind: 'DIAMETER', name: 'diameter', nominal: 10, upper: 10.015, lower: 10, fit: null, faces: [{ surface: 'CYL', dia: 10, internal: true }] })
  })
  test('geometric tolerances with their datums, and a distance with limits', () => {
    expect(pmi.tolerances).toEqual([
      { kind: 'circular runout', value: 0.02, datums: ['A'], faces: [{ surface: 'CYL', dia: 30, internal: false }] },
      { kind: 'flatness', value: 0.01, datums: [], faces: [{ surface: 'PLANE', dia: null, internal: null }] },
    ])
    expect(pmi.locations).toEqual([{ name: 'linear distance', nominal: 40, upper: 40.1, lower: 39.9 }])
    expect(pmi.datums).toEqual(['A'])
    expect(pmi.graphicOnly).toBe(false)
  })
  test('the solid still reads the same with the PMI in the file', () => {
    expect(findFeatures(readStepSolid(semantic)).maxDia).toBeCloseTo(30, 3)
  })
  test('the planner reads it in words', () => {
    expect(pmiSummaryLines(pmi)).toEqual([
      'PMI in the 3D model (sizes and tolerances the designer put on the model; the drawing still governs):',
      '- Ø30 g6 (29.98–29.993) on an outside diameter',
      '- Ø10 (10–10.015) on a bore / hole',
      '- distance 40 (39.9–40.1)',
      '- circular runout 0.02 to A on an outside diameter',
      '- flatness 0.01 on a flat face',
    ])
  })
  test('a file in inches gives mm', () => {
    const inch = semantic.replace('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))', "(CONVERSION_BASED_UNIT('INCH',#998) LENGTH_UNIT() NAMED_UNIT(*))")
    expect(readStepPmi(inch).locations[0].nominal).toBeCloseTo(1016, 3)
  })
})

describe('files without semantic PMI', () => {
  test('none: nothing, and nothing said', () => {
    const pmi = readStepPmi(bush())
    expect(pmi).toEqual({ sizes: [], locations: [], tolerances: [], datums: [], graphicOnly: false })
    expect(pmiSummaryLines(pmi)).toEqual([])
  })
  test('graphic PMI only: said, with how to export it', () => {
    const graphic = bush().replace('ENDSEC;\nEND-ISO', "#2000=ANNOTATION_CURVE_OCCURRENCE('',(#1),#1);\nENDSEC;\nEND-ISO")
    const pmi = readStepPmi(graphic)
    expect(pmi.graphicOnly).toBe(true)
    expect(pmiSummaryLines(pmi)[0]).toContain('STEP AP242 with semantic PMI')
  })
  test('not a STEP file: empty', () => {
    expect(readStepPmi('**PART1;').sizes).toEqual([])
  })
})

describe('what the lathe code aims at', () => {
  const part = findFeatures(readStepSolid(semantic))
  const pmi = readStepPmi(semantic)

  test('PMI sizes match the model\'s diameters by their faces', () => {
    expect(pmiTargets(pmi, [{ dia: 30, bore: false }, { dia: 10, bore: true }, { dia: 10, bore: false }])).toEqual([
      { dia: 30, bore: false, aim: 29.9865, name: 'Ø30 g6 (model PMI)' },
      { dia: 10, bore: true, aim: 10.0075, name: 'Ø10 (model PMI)' },
    ])
  })

  test('no drawing tolerance: the model\'s PMI is used', () => {
    const t = toleranceTargets(part, null, pmi)!
    expect(t.drawing).toBe("the model's PMI")
    expect(t.matched.map(m => [m.dia, m.bore, m.aim, m.from])).toEqual([[30, false, 29.9865, 'MODEL'], [10, true, 10.0075, 'MODEL']])
    expect(t.unmatched).toEqual([])
    expect([...t.targets.outer.values()]).toEqual([29.9865])
  })

  test('the drawing wins; a different PMI tolerance is said', () => {
    const drawing = { drawing: 'drawing D-1 rev A', matched: [{ dia: 30, aim: 29.99, balloonNo: '4', name: 'Ø30', bore: false, from: 'DRAWING' as const }] }
    const t = toleranceTargets(part, drawing, pmi)!
    expect(t.drawing).toBe("drawing D-1 rev A and the model's PMI")
    expect(t.matched.map(m => [m.dia, m.aim, m.from])).toEqual([[30, 29.99, 'DRAWING'], [10, 10.0075, 'MODEL']])
    expect(t.notes).toEqual(['Outside Ø30: the drawing (balloon 4) aims at Ø29.99, the model\'s PMI Ø30 g6 at Ø29.9865. The drawing\'s is used: check which is right.'])
  })

  test('neither: no targets', () => {
    expect(toleranceTargets(part, null, readStepPmi(bush()))).toBeNull()
  })
})
