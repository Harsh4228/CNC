// What to measure for each fixture kind, where, and what the simulator does with the number (see lib/fixturePresets.ts).
import type { CamFixtureKind, CamFixtureSizeKey } from '@/lib/api'

export interface Field { key: CamFixtureSizeKey | 'maxRpm'; label: string; where: string; sim: string }
export interface Guide { kind: CamFixtureKind; tab: string; intro: string; fields: Field[] }

export const MEASURE_GUIDE: Guide[] = [
  {
    kind: 'CHUCK', tab: 'Chuck', intro: 'Measure the chuck body on the spindle, with the jaws off or open. Use calipers; a tape is not good enough for the thickness.',
    fields: [
      { key: 'outerDiaMm', label: 'Chuck outside diameter (mm)', where: 'Across the widest part of the chuck body, not the jaws.', sim: 'Sets the chuck cylinder the simulator checks the tool and holder against.' },
      { key: 'lengthMm', label: 'Chuck thickness (mm)', where: 'From the chuck face (where the jaws grip) back to the spindle nose.', sim: 'Sets how far the chuck sticks out in front of the spindle. The tool is not allowed into this length.' },
      { key: 'boreMm', label: 'Through-hole (mm)', where: 'Smallest hole through chuck and spindle, for bar work.', sim: 'Only stored. The simulator does not use it yet.' },
      { key: 'maxRpm', label: 'Highest speed (rpm)', where: 'Written on the chuck body or in its manual.', sim: 'Only stored. Shown for the programmer; nothing is limited by it yet.' },
    ],
  },
  {
    kind: 'SOFT_JAWS', tab: 'Soft jaws', intro: 'Measure the soft jaws as they are bored and mounted for this part (or a typical set).',
    fields: [
      { key: 'jawHeightMm', label: 'Jaw height (mm)', where: 'From the chuck face to the front end of the jaw, along the axis.', sim: 'Sets how far the jaws stick out. The tool is kept clear of this length.' },
      { key: 'outerDiaMm', label: 'Jaw outside diameter (mm)', where: 'Across the jaws at the outside, with them closed on the part.', sim: 'Sets the size of the jaw ring the simulator checks against.' },
      { key: 'lengthMm', label: 'Jaw length if height is unknown (mm)', where: 'Total length of the jaw block.', sim: 'Used only when the jaw height is empty.' },
    ],
  },
  {
    kind: 'VICE', tab: 'Vice', intro: 'Measure the vice on the table. Make and model go in the name so the next person knows which one it is.',
    fields: [
      { key: 'jawHeightMm', label: 'Jaw height (mm)', where: 'From the top of the vice body to the top of the jaw.', sim: 'Limits how high the jaws grip the part. The simulator never grips more than this, or more than the part is thick.' },
      { key: 'bodyHeightMm', label: 'Body height (mm)', where: 'From the table to the top of the jaws.', sim: 'Body minus jaw height gives the base under the part. The tool is kept out of it.' },
      { key: 'lengthMm', label: 'Vice length (mm)', where: 'Along the jaws, from one end of the base to the other.', sim: 'Sets the length of the vice block the tool is checked against.' },
      { key: 'jawWidthMm', label: 'Jaw width (mm)', where: 'Across the face of one jaw.', sim: 'Only stored. The simulator does not use it yet.' },
      { key: 'openingMm', label: 'Largest opening (mm)', where: 'Jaws fully open, from face to face.', sim: 'Only stored. Use it to see if a part fits.' },
    ],
  },
  {
    kind: 'HOLDER', tab: 'Tool holder', intro: 'Measure a holder of the kind you use most. Measure the real holder, with the tool in it out of the way.',
    fields: [
      { key: 'outerDiaMm', label: 'Holder diameter at the nose (mm)', where: 'The widest part of the holder that goes down towards the part, not the flange.', sim: 'Sets the holder cylinder checked against the finished part.' },
      { key: 'gaugeLengthMm', label: 'Gauge length (mm)', where: 'From the gauge line (flange face) to the nose of the holder.', sim: 'Sets how far back from the tool the holder reaches.' },
      { key: 'flangeDiaMm', label: 'Flange diameter (mm)', where: 'Across the big flange that sits at the spindle.', sim: 'Not used in the check. The simulator only warns if the flange is wider than the nose.' },
      { key: 'lengthMm', label: 'Total holder length (mm)', where: 'From the end of the pull stud / taper to the nose.', sim: 'Only stored.' },
      { key: 'maxRpm', label: 'Highest speed (rpm)', where: 'Engraved on the holder.', sim: 'Only stored.' },
    ],
  },
]
