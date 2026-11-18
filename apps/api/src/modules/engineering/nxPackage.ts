// "Download for NX": one zip per NC program version with everything an NX CAM programmer needs to start the job —
// the part model, the program, the setup plan and tools as data, and an NX Open journal (create_setups.py) that
// builds the CAM setup inside the programmer's own NX: an MCS + WORKPIECE per setup (blank from the stock size),
// the tools with number, diameter, length and holder note, and a program group per setup.
//
// NX itself never runs here: the journal runs in the customer's licensed NX (Tools → Journal → Play). It is written
// for NX 12 … NX 2406+ and every step is guarded, so a command that differs in one NX version is reported in the
// NX listing window instead of stopping the rest.
import fs from 'fs'
import path from 'path'
import { and, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawings, drawingRevisions, ncProgramVersions, ncPrograms } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { makeZip, type ZipEntry } from '@/utils/zip'
import { readModelGeometry } from '@/services/model3d'
import { generateSetupSheetData, generateToolOffsetSheetData } from './engineeringFlow'
import type { SetupPlan } from '@/services/ai.service'

export const NX_PACKAGE_VERSION = '1.0'

type ToolKind = 'drill' | 'tap' | 'ball' | 'face' | 'mill'
interface NxTool { number: number; name: string; kind: ToolKind; diameterMm: number | null; lengthMm: number | null; cornerRadiusMm: number | null; holder: string | null; description: string }
interface NxSetup { name: string; opNo: string; workOffset: string; workZero: string; clamping: string; fixture: string | null; locating: string | null; stock: string | null; tools: number[] }

const num = (s: string | null | undefined, re: RegExp): number | null => {
  const m = s ? re.exec(s) : null
  return m ? Number(m[1].replace(',', '.')) : null
}
const kindOf = (text: string): ToolKind => {
  const t = text.toLowerCase()
  if (/\btap\b|tapping|\bm\d+(\.\d+)?\s*x/.test(t)) return 'tap'
  if (/drill|spot|centre drill|center drill/.test(t)) return 'drill'
  if (/ball/.test(t)) return 'ball'
  if (/face\s*mill|shell mill/.test(t)) return 'face'
  return 'mill'
}
const toolNumber = (toolNo: string, i: number) => num(toolNo, /(\d+)/) ?? i + 1
const safeName = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'TOOL'

/** Stock text ("Ø50 x 120", "120 x 80 x 50 mm") → sizes in mm, largest first */
const stockSizes = (s: string | null | undefined): number[] =>
  (s?.match(/\d+(?:[.,]\d+)?/g) ?? []).map(v => Number(v.replace(',', '.'))).filter(v => v > 0).slice(0, 3)

/** The model file kept with the item (current revision's 3D model, else a 3D-model document) — STEP first. */
async function itemModelFile(itemId: string): Promise<string | null> {
  const revs = await db.select({ model: drawingRevisions.modelFilePath, file: drawingRevisions.filePath, type: drawings.drawingType, primary: drawings.isPrimary })
    .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .where(and(eq(drawings.itemId, itemId), eq(drawingRevisions.isCurrent, true)))
  const all = [...revs.filter(r => r.primary).map(r => r.model), ...revs.map(r => r.model), ...revs.filter(r => r.type === 'MODEL_3D').map(r => r.file)]
    .filter((p): p is string => !!p && fs.existsSync(p))
  return all.find(p => /\.(step|stp)$/i.test(p)) ?? all[0] ?? null
}

export async function buildNxPackage(programId: string, versionId: string): Promise<{ fileName: string; zip: Buffer }> {
  const sheet = await generateSetupSheetData(programId, versionId)
  const offsets = await generateToolOffsetSheetData(programId, versionId)
  const [ver] = await db.select({ filePath: ncProgramVersions.filePath }).from(ncProgramVersions).where(eq(ncProgramVersions.id, versionId)).limit(1)
  const [prog] = await db.select({ itemId: ncPrograms.itemId }).from(ncPrograms).where(eq(ncPrograms.id, programId)).limit(1)
  if (!prog) throw new AppError('NC program not found', 404)
  const plan = (sheet.version.setupPlan ?? null) as SetupPlan | null
  if (!plan?.operations?.length) throw new AppError('This version has no setup plan yet — make the setup plan first (tab 1)', 409)

  // Tools: the setup plan's tools, sized from the tool offset sheet (expected Ø / length) or the description
  const sheetRows = (offsets as { tools?: Array<{ toolNo: string; description: string; holder: string | null; expectedDiameterMm: number | null; expectedLengthMm: number | null }> }).tools ?? []
  const byNo = new Map<number, NxTool>()
  const setups: NxSetup[] = plan.operations.map((op, s) => {
    const numbers: number[] = []
    ;(op.tools ?? []).forEach((t, i) => {
      const n = toolNumber(t.toolNo, i)
      numbers.push(n)
      if (byNo.has(n)) return
      const row = sheetRows.find(r => toolNumber(r.toolNo, -1) === n)
      const text = `${t.description} ${row?.description ?? ''}`
      byNo.set(n, {
        number: n,
        name: `T${String(n).padStart(2, '0')}_${safeName(t.description)}`,
        kind: kindOf(text),
        diameterMm: row?.expectedDiameterMm ?? num(text, /[Øø⌀]\s*(\d+(?:[.,]\d+)?)/) ?? num(text, /\bD\s*=?\s*(\d+(?:[.,]\d+)?)/i) ?? num(text, /\bM(\d+(?:[.,]\d+)?)/),
        lengthMm: t.stickOutMm ?? row?.expectedLengthMm ?? null,
        cornerRadiusMm: num(text, /\bR\s*(\d+(?:[.,]\d+)?)/i),
        holder: t.holder ?? row?.holder ?? null,
        description: t.description,
      })
    })
    return {
      name: `SETUP_${s + 1}`, opNo: op.opNo, workOffset: op.workOffset || `G${54 + s}`, workZero: op.workZeroDescription,
      clamping: op.clampingMethod, fixture: op.fixtureCode ? `${op.fixtureCode}${op.fixtureName ? ` ${op.fixtureName}` : ''}` : op.fixtureSuggestion ?? null,
      locating: op.locatingSurfaces ?? null, stock: op.stockDimensions, tools: numbers,
    }
  })
  const toolList = [...byNo.values()].sort((a, b) => a.number - b.number)

  // Blank: stock size minus the part's size, split equally on both sides (auto block offsets); 0 when unknown
  const modelPath = await itemModelFile(prog.itemId)
  const geom = modelPath ? await readModelGeometry(modelPath) : null
  const stock = stockSizes(setups[0]?.stock)
  let blankOffsetMm: number[] | null = null
  if (geom && stock.length === 3) {
    const part = [geom.sizeMm.x, geom.sizeMm.y, geom.sizeMm.z]
    const order = part.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0])
    const per = [0, 0, 0]
    order.forEach(([v, axis], k) => { per[axis] = Math.max(0, (stock[k] - v) / 2) })
    blankOffsetMm = [per[0], per[0], per[1], per[1], per[2], per[2]].map(v => Math.round(v * 100) / 100)
  }

  const programNo = sheet.program.programNo
  const data = {
    packageVersion: NX_PACKAGE_VERSION,
    item: { code: sheet.item?.code ?? '', name: sheet.item?.name ?? '', material: sheet.item?.materialSpec ?? null, drawingNo: sheet.item?.drawingNo ?? null },
    program: { programNo, version: sheet.version.version, machineType: sheet.program.machineType, controller: sheet.program.controller, machine: sheet.machine ? `${sheet.machine.code} ${sheet.machine.name}` : null },
    turning: /LATHE|TURN|VTL/.test(sheet.program.machineType ?? ''),
    blankOffsetMm,
    setups,
    tools: toolList,
    notes: [plan.programmingNotes, ...(plan.assumptions ?? [])].filter(Boolean),
  }

  const entries: ZipEntry[] = [
    { name: 'README.txt', data: readme(data, !!modelPath, !!ver?.filePath) },
    { name: 'create_setups.py', data: nxJournal(data) },
    { name: 'setup_plan.json', data: JSON.stringify(data, null, 2) },
    { name: 'tools.csv', data: toolsCsv(toolList) },
  ]
  if (modelPath) entries.push({ name: `part${path.extname(modelPath).toLowerCase()}`, data: await fs.promises.readFile(modelPath) })
  if (ver?.filePath && fs.existsSync(ver.filePath)) entries.push({ name: `${safeName(programNo)}${path.extname(ver.filePath) || '.nc'}`, data: await fs.promises.readFile(ver.filePath) })
  const base = `${safeName(sheet.item?.code ?? 'ITEM')}_${safeName(programNo)}_v${sheet.version.version}_NX`
  return { fileName: `${base}.zip`, zip: makeZip(entries) }
}

const csvCell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
function toolsCsv(tools: NxTool[]): string {
  const rows = [['tool_no', 'nx_name', 'type', 'diameter_mm', 'corner_radius_mm', 'stick_out_mm', 'holder', 'description']]
  for (const t of tools) rows.push([`T${t.number}`, t.name, t.kind, t.diameterMm, t.cornerRadiusMm, t.lengthMm, t.holder, t.description].map(csvCell) as string[])
  return rows.map(r => r.join(',')).join('\r\n') + '\r\n'
}

function readme(d: { item: { code: string; name: string }; program: { programNo: string; version: number }; setups: NxSetup[]; turning: boolean }, hasModel: boolean, hasCode: boolean): string {
  return [
    `SpindleIQ → NX package · ${d.item.code} ${d.item.name} · program ${d.program.programNo} v${d.program.version}`,
    '',
    'Files',
    hasModel ? '  part.stp            the part model (customer 3D)' : '  (no 3D model on this item — open or model the part in NX first)',
    hasCode ? `  ${safeName(d.program.programNo)}.nc   the program of this version, to simulate` : '  (no program file yet on this version)',
    '  create_setups.py    NX journal that builds the setups, workpiece, tools and program groups',
    '  setup_plan.json     the same data, readable',
    '  tools.csv           tool list (number, type, diameter, stick-out, holder)',
    '',
    'How to use (NX 12, NX 1800-series, NX 2007-2312, NX 2406 and later)',
    '  1. Unzip into one folder.',
    '  2. In NX: File > Open > part.stp (check the unit and size against the drawing).',
    '  3. Tools > Journal > Play > create_setups.py > Run.',
    '  4. Read the Information window: every step says OK or FAILED.',
    `  5. In the Geometry view you now have ${d.setups.map(s => `MCS_${s.name}`).join(', ')}.`,
    '     Each MCS starts at the top centre of the part: move it onto the work zero written in its name',
    '     note (Information window / setup sheet) and turn it to match how the part sits on the table.',
    '  6. Add the fixture / vice / chuck model and put it in the WORKPIECE check geometry.',
    '  7. Make the toolpaths in each SETUP_n program group, post-process, simulate (ISV).',
    '  8. Upload the posted program and the simulation report on the SpindleIQ Code / Simulation tabs.',
    '',
    d.turning ? 'Note: this is a turning job. The journal makes a milling setup only in this version; set up turning by hand.\n' : '',
    'If a step says FAILED: copy the whole Information window and send it to SpindleIQ support with your NX version',
    '(Help > About NX). The rest of the setup is still built.',
  ].join('\r\n')
}

/** The NX Open Python journal, with the package data embedded (no file paths to resolve inside NX). */
export function nxJournal(data: unknown): string {
  // Inside a raw triple-quoted string: escape quotes as JSON unicode escapes, json.loads turns them back
  const json = JSON.stringify(data).replace(/'/g, '\\u0027')
  return `# SpindleIQ → NX setup journal (package ${NX_PACKAGE_VERSION}). Run in NX: Tools > Journal > Play.
# Builds, in the open part: CAM setup, an MCS + WORKPIECE per setup, the tools, and a program group per setup.
# Written for NX 12 ... NX 2406+. Every step is guarded: a command that differs in your NX version is reported
# as FAILED in the Information window and the rest still runs. Nothing is deleted or overwritten.
import json
import NXOpen
import NXOpen.CAM
import NXOpen.UF

DATA = json.loads(r'''${json}''')

session = NXOpen.Session.GetSession()
lw = session.ListingWindow
lw.Open()
results = []

def log(msg):
    lw.WriteLine(msg)

def step(label, fn):
    try:
        value = fn()
        results.append((label, True))
        log("  OK      " + label)
        return value
    except Exception as e:
        results.append((label, False))
        log("  FAILED  " + label + "  ->  " + str(e))
        return None

def no_default():
    # The enum value is FalseValue in NX Python (False is a reserved word)
    return NXOpen.CAM.NCGroupCollection.UseDefaultName.FalseValue

def version_text():
    for var in ("UGII_FULL_VERSION", "UGII_VERSION"):
        try:
            v = session.GetEnvironmentVariableValue(var)
            if v:
                return v
        except Exception:
            pass
    return "unknown"

def solid_bodies(part):
    return [b for b in part.Bodies if b.IsSolidBody]

def part_box(part):
    uf = NXOpen.UF.UFSession.GetUFSession()
    box = None
    for b in solid_bodies(part):
        bb = uf.Modl.AskBoundingBox(b.Tag)
        box = list(bb) if box is None else [min(box[0], bb[0]), min(box[1], bb[1]), min(box[2], bb[2]), max(box[3], bb[3]), max(box[4], bb[4]), max(box[5], bb[5])]
    return box

def find_group(setup, names):
    for n in names:
        try:
            g = setup.CAMGroupCollection.FindObject(n)
            if g is not None:
                return g
        except Exception:
            pass
    raise Exception("group not found: " + "/".join(names))

def make_mcs(part, setup, parent, s, origin):
    group = setup.CAMGroupCollection.CreateGeometry(parent, "mill_planar", "MCS", no_default(), "MCS_" + s["name"])
    b = setup.CAMGroupCollection.CreateMillOrientGeomBuilder(group)
    try:
        m = NXOpen.Matrix3x3()
        m.Xx, m.Xy, m.Xz = 1.0, 0.0, 0.0
        m.Yx, m.Yy, m.Yz = 0.0, 1.0, 0.0
        m.Zx, m.Zy, m.Zz = 0.0, 0.0, 1.0
        nx_matrix = part.NXMatrices.Create(m)
        csys = part.CoordinateSystems.CreateCoordinateSystem(NXOpen.Point3d(origin[0], origin[1], origin[2]), nx_matrix, True)
        b.Mcs = csys
        b.Commit()
    finally:
        b.Destroy()
    return group

def make_workpiece(part, setup, mcs, s):
    group = setup.CAMGroupCollection.CreateGeometry(mcs, "mill_planar", "WORKPIECE", no_default(), "WORKPIECE_" + s["name"])
    b = setup.CAMGroupCollection.CreateMillGeomBuilder(group)
    try:
        bodies = solid_bodies(part)
        if bodies:
            gset = b.PartGeometry.GeometryList.FindItem(0)
            try:
                rule = part.ScRuleFactory.CreateRuleBodyDumb(bodies, True)
            except Exception:
                rule = part.ScRuleFactory.CreateRuleBodyDumb(bodies)
            gset.ScCollector.ReplaceRules([rule], False)
        try:
            b.BlankGeometry.BlankDefinitionType = NXOpen.CAM.GeometryGroup.BlankDefinitionTypes.AutoBlock
            off = DATA.get("blankOffsetMm")
            if off:
                b.BlankGeometry.AutoBlockOffset = off
        except Exception as e:
            log("          (blank not set automatically: " + str(e) + " - pick the stock in WORKPIECE > Specify Blank)")
        b.Commit()
    finally:
        b.Destroy()
    return group

TEMPLATES = {
    "drill": [("hole_making", "STD_DRILL", "drill"), ("drill", "DRILLING_TOOL", "drill"), ("mill_planar", "MILL", "mill")],
    "tap": [("hole_making", "TAP", "tap"), ("drill", "TAP", "tap"), ("mill_planar", "MILL", "mill")],
    "ball": [("mill_contour", "BALL_MILL", "mill"), ("mill_planar", "MILL", "mill")],
    "face": [("mill_planar", "MILL", "mill")],
    "mill": [("mill_planar", "MILL", "mill")],
}

def set_value(builder, attr, value):
    if value is None:
        return
    try:
        getattr(builder, attr).Value = value
    except Exception:
        pass

def make_tool(part, setup, root, t):
    last = None
    for template, subtype, family in TEMPLATES.get(t["kind"], TEMPLATES["mill"]):
        try:
            tool = setup.CAMGroupCollection.CreateTool(root, template, subtype, no_default(), t["name"])
        except Exception as e:
            last = e
            continue
        coll = setup.CAMGroupCollection
        if family == "drill":
            b = coll.CreateDrillStdToolBuilder(tool)
        elif family == "tap":
            b = coll.CreateDrillTapToolBuilder(tool)
        else:
            b = coll.CreateMillToolBuilder(tool)
        try:
            set_value(b, "TlDiameterBuilder", t.get("diameterMm"))
            set_value(b, "TlCor1RadBuilder", t.get("cornerRadiusMm"))
            set_value(b, "TlHeightBuilder", t.get("lengthMm"))
            set_value(b, "TlNumberBuilder", t["number"])
            set_value(b, "TlAdjRegBuilder", t["number"])
            set_value(b, "TlCutcomRegBuilder", t["number"])
            try:
                b.Description = (t.get("description") or "")[:120]
            except Exception:
                pass
            b.Commit()
        finally:
            b.Destroy()
        try:
            tool.SetUserAttribute("SPINDLEIQ_HOLDER", -1, t.get("holder") or "-", NXOpen.Update.Option.Now)
        except Exception:
            pass
        return template + "/" + subtype
    raise Exception("no tool template worked (" + str(last) + ")")

def make_program(setup, root, s):
    return setup.CAMGroupCollection.CreateProgram(root, "mill_planar", "PROGRAM", no_default(), s["name"])

def note(group, key, value):
    try:
        group.SetUserAttribute(key, -1, value or "-", NXOpen.Update.Option.Now)
    except Exception:
        pass

def main():
    log("SpindleIQ -> NX setup  (package " + DATA["packageVersion"] + ")")
    log("Item " + DATA["item"]["code"] + "  " + DATA["item"]["name"] + "   program " + DATA["program"]["programNo"] + " v" + str(DATA["program"]["version"]))
    log("NX version: " + version_text())
    part = session.Parts.Work
    if part is None:
        log("Open part.stp first (File > Open), then play this journal again.")
        return
    if DATA.get("turning"):
        log("NOTE: this is a turning job - this package version builds a milling setup only.")

    step("Manufacturing application", lambda: session.ApplicationSwitchImmediate("UG_APP_MANUFACTURING"))
    def ensure_setup():
        try:
            if not session.IsCamSessionInitialized():
                session.CreateCamSession()
        except Exception:
            pass
        try:
            if part.CAMSetup is not None:
                return part.CAMSetup
        except Exception:
            pass
        return part.CreateCamSetup("mill_planar")
    setup = step("CAM setup (mill_planar)", ensure_setup)
    if setup is None:
        log("Cannot continue without a CAM setup.")
        return

    box = step("Part size (bounding box)", lambda: part_box(part))
    origin = [0.0, 0.0, 0.0]
    if box:
        origin = [(box[0] + box[3]) / 2.0, (box[1] + box[4]) / 2.0, box[5]]
        log("          part " + "{:.1f} x {:.1f} x {:.1f} mm".format(box[3] - box[0], box[4] - box[1], box[5] - box[2]))

    geometry_root = step("Geometry view root", lambda: find_group(setup, ["GEOMETRY"]))
    machine_root = step("Machine tool view root", lambda: find_group(setup, ["GENERIC_MACHINE", "MACHINE"]))
    program_root = step("Program order view root", lambda: find_group(setup, ["NC_PROGRAM", "PROGRAM_ORDER"]))

    for s in DATA["setups"]:
        log("")
        log(s["name"] + "  (" + s["opNo"] + ", " + s["workOffset"] + ")")
        log("   work zero : " + (s["workZero"] or "-"))
        log("   clamping  : " + (s["clamping"] or "-") + ("   fixture: " + s["fixture"] if s.get("fixture") else ""))
        if s.get("locating"):
            log("   locate on : " + s["locating"])
        if s.get("stock"):
            log("   stock     : " + s["stock"])
        mcs = None
        if geometry_root is not None:
            mcs = step("MCS_" + s["name"] + " at the top centre of the part - move it to the work zero above", lambda: make_mcs(part, setup, geometry_root, s, origin))
        if mcs is not None:
            note(mcs, "SPINDLEIQ_WORK_ZERO", s["workZero"])
            note(mcs, "SPINDLEIQ_WORK_OFFSET", s["workOffset"])
            note(mcs, "SPINDLEIQ_CLAMPING", s["clamping"])
            step("WORKPIECE_" + s["name"] + " (part + blank)", lambda: make_workpiece(part, setup, mcs, s))
        if program_root is not None:
            step("Program group " + s["name"], lambda: make_program(setup, program_root, s))

    log("")
    log("Tools")
    if machine_root is not None:
        for t in DATA["tools"]:
            label = "T{} {} (D {} mm, stick-out {} mm, holder {})".format(t["number"], t["kind"], t.get("diameterMm") or "?", t.get("lengthMm") or "?", t.get("holder") or "?")
            step(label, lambda: make_tool(part, setup, machine_root, t))

    ok = sum(1 for _, r in results if r)
    log("")
    log("Done: {} of {} steps OK.".format(ok, len(results)))
    if ok < len(results):
        log("Some steps FAILED: copy this whole window and send it to SpindleIQ support with your NX version.")
    log("Next: move each MCS to its work zero, add the fixture, make the toolpaths, post, simulate (ISV).")

main()
`
}
