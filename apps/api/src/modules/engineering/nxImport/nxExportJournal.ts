// The NX Open journal (Python) that writes an NX part's CAM work to a file the MES reads: setups, operations, tools,
// feeds, speeds, depths of cut and the machining time NX has for each operation.
//
// It runs inside the customer's own licensed NX (Tools → Journal → Play), like create_setups.py in nxPackage.ts. NX
// itself never runs here, so this text has only been run against a stand-in for NXOpen, never in a real NX. What it
// calls was checked against the NX Open reference (names of members, not behaviour):
//   Operation.GetToolpathTime / GetToolpathCuttingTime / GetToolpathLength / GetToolpathCuttingLength,
//   Operation.ParentGeometry / ParentProgramOrder / ParentMachineTool / ParentMachineMethod,
//   NCGroupCollection.Create…ToolBuilder(CAMObject) with TlDiameterBuilder / TlHeightBuilder / TlFluteLnBuilder /
//   TlCor1RadBuilder / TlNumberBuilder / TlDescription, OperationCollection.Create…Builder(CAMObject) with
//   FeedsBuilder.FeedCutBuilder / SpindleRpmBuilder / SurfaceSpeedBuilder / FeedPerToothBuilder and DepthPerCut.
// Every read is guarded: each failure is listed in NX's Information window and in the file, and the file always has
// what could be read plus a "debug" part that names what this NX offers and the raw NX parameter numbers of the first
// operations, so the next version of the journal can be corrected from a real file. The MES shows exactly what it got,
// so a missing number is visible, never guessed.
//
// Rules for editing: raw string, so no backticks and no "${" inside the Python. Plain Python 3 (no f-strings): NX 12
// ships an older Python than current NX.

export const NX_EXPORT_VERSION = 2

export const NX_EXPORT_JOURNAL = String.raw`# SpindleIQ NX CAM export (format version 2).
# In NX: open the part, then Tools > Journal > Play > this file > Run.
# It writes <part name>_spindleiq_cam.json next to the part. Upload that file on the item's Routing tab
# (Import from NX). Nothing in the part is changed: the journal only reads.
# Written for NX 12 ... NX 2406+. Each read is guarded: what NX does not answer is left empty and listed below.
import json
import os
import time
import NXOpen
import NXOpen.CAM
try:
    import NXOpen.UF
except Exception:
    pass

FORMAT = "spindleiq-nx-cam"
VERSION = 2

session = NXOpen.Session.GetSession()
lw = session.ListingWindow
lw.Open()
problems = []
debug = {}
data = {}


def log(msg):
    lw.WriteLine(msg)


def note(what, err):
    problems.append(what + ": " + str(err))
    log("  could not read  " + what + "  ->  " + str(err))


def safe(what, fn, default=None):
    try:
        return fn()
    except Exception as e:
        note(what, e)
        return default


def quiet(fn, default=None):
    try:
        return fn()
    except Exception:
        return default


def number(v):
    try:
        f = float(v)
        if f != f or f in (float("inf"), float("-inf")):
            return None
        return round(f, 6)
    except Exception:
        return None


def value_of(obj):
    # NX keeps a number in an Inheritable...Builder as .Value; a StepoverBuilder wraps one
    if obj is None:
        return None
    v = quiet(lambda: obj.Value)
    if v is not None:
        return number(v)
    for inner in ("DistanceBuilder", "Distance", "StepoverDistance", "DepthBuilder"):
        o = quiet(lambda: getattr(obj, inner))
        if o is not None:
            v = quiet(lambda: o.Value)
            if v is not None:
                return number(v)
    return number(obj)


def builder_value(builder, *path):
    # builder_value(b, "FeedsBuilder", "SpindleRpmBuilder")  ->  b.FeedsBuilder.SpindleRpmBuilder.Value
    obj = builder
    for p in path:
        obj = getattr(obj, p)
    return value_of(obj)


def name_of(obj):
    return quiet(lambda: obj.Name) if obj is not None else None


def names_of(obj):
    return sorted([n for n in dir(obj) if not n.startswith("_")])


# ---------------------------------------------------------------- NX's own parameter numbers (UF_PARAM)
# The numbers the .prt stores too: 1000 tool diameter, 1001 length, 1002 flute length, 1005 corner radius; per operation
# 142 machining time (min), 148 its cutting part, 143 path length (mm), 4005 spindle speed, 4003 cutting speed.
UFS = None
TOOL_UF = {"diameterMm": 1000, "lengthMm": 1001, "fluteLengthMm": 1002, "cornerRadiusMm": 1005}
OP_UF = {"toolpathMin": 142, "cuttingMin": 148, "pathLengthMm": 143, "spindleRpm": 4005, "surfaceSpeed": 4003}


def uf_session():
    global UFS
    if UFS is None:
        UFS = quiet(lambda: NXOpen.UF.UFSession.GetUFSession(), False)
    return UFS or None


def uf_double(obj, index):
    ufs = uf_session()
    if ufs is None:
        return None
    return quiet(lambda: number(ufs.Param.AskDoubleValue(obj.Tag, index)))


def uf_values(obj, table):
    out = {}
    for key, index in table.items():
        v = uf_double(obj, index)
        if v is not None:
            out[key] = v
    return out


def uf_scan(obj, seconds=12.0, top=9000):
    # Every numeric parameter NX answers for this object: how the next journal finds depth of cut and the rest
    out = {}
    ufs = uf_session()
    if ufs is None:
        return out
    t0 = time.time()
    for i in range(1, top):
        if time.time() - t0 > seconds:
            out["stoppedAt"] = i
            break
        v = quiet(lambda: ufs.Param.AskDoubleValue(obj.Tag, i))
        if v is not None:
            out[str(i)] = number(v)
    return out


# ---------------------------------------------------------------- tools
TOOL_BUILDERS = ["CreateMillToolBuilder", "CreateDrillStdToolBuilder", "CreateDrillTapToolBuilder", "CreateDrillCenterBellToolBuilder",
                 "CreateDrillSpotdrillToolBuilder", "CreateDrillCtskToolBuilder", "CreateDrillReamerToolBuilder",
                 "CreateDrillCounterboreToolBuilder", "CreateDrillBoreToolBuilder", "CreateDrillThreadMillToolBuilder",
                 "CreateDrillStepToolBuilder", "CreateDrillCoreToolBuilder", "CreateDrillSpotfaceToolBuilder",
                 "CreateMillFormToolBuilder", "CreateBarrelToolBuilder", "CreateThreadToolBuilder"]
TOOL_FIELDS = {
    "diameterMm": "TlDiameterBuilder",
    "cornerRadiusMm": "TlCor1RadBuilder",
    "lengthMm": "TlHeightBuilder",
    "fluteLengthMm": "TlFluteLnBuilder",
    "flutes": "TlNumFlutesBuilder",
    "number": "TlNumberBuilder",
    "adjustRegister": "TlAdjRegBuilder",
    "cutcomRegister": "TlCutcomRegBuilder",
}


def kind_of(builder_name, tool_name):
    t = (str(builder_name) + " " + str(tool_name)).upper()
    if "TAP" in t:
        return "tap"
    if "CENTER" in t or "SPOT" in t:
        return "spot"
    if "DRILL" in t:
        return "drill"
    if "CHAMFER" in t:
        return "chamfer"
    if "BALL" in t:
        return "ball"
    if "FACE" in t:
        return "face"
    return "mill"


def tool_factories(coll):
    available = [n for n in dir(coll) if n.startswith("Create") and n.endswith("ToolBuilder")]
    first = [n for n in TOOL_BUILDERS if n in available]
    return first + [n for n in available if n not in first]


def read_tool(setup, tool):
    coll = setup.CAMGroupCollection
    for factory in tool_factories(coll):
        make = getattr(coll, factory, None)
        if make is None:
            continue
        try:
            b = make(tool)
        except Exception:
            continue
        try:
            out = {"name": tool.Name, "kind": kind_of(factory, tool.Name), "builder": factory}
            got = 0
            for key, attr in TOOL_FIELDS.items():
                v = quiet(lambda: builder_value(b, attr))
                out[key] = v
                if v is not None:
                    got += 1
            out["description"] = quiet(lambda: str(b.TlDescription))
            if got:
                return out
        finally:
            quiet(lambda: b.Destroy())
    return {"name": tool.Name, "kind": kind_of("", tool.Name)}


# ---------------------------------------------------------------- operations
OPERATION_BUILDERS = ["CreateFaceMillingBuilder", "CreatePlanarMillingBuilder", "CreateCavityMillingBuilder", "CreateZlevelMillingBuilder",
                      "CreateSurfaceContourBuilder", "CreateHoleDrillingBuilder", "CreateHoleMakingBuilder", "CreatePointToPointBuilder",
                      "CreateChamferMillingBuilder", "CreateCylinderMillingBuilder", "CreateFeatureMillingBuilder", "CreateThreadMillingBuilder",
                      "CreatePlanarRoughingBuilder", "CreateGrooveMillingBuilder", "CreateEdgeChamferBuilder", "CreateEngravingBuilder",
                      "CreateWallMillingBuilder", "CreatePlungeMillingBuilder", "CreateVolumeBased25dMillingOperationBuilder"]
TIMES = [("toolpathMin", "GetToolpathTime"), ("cuttingMin", "GetToolpathCuttingTime"),
         ("pathLengthMm", "GetToolpathLength"), ("cuttingLengthMm", "GetToolpathCuttingLength")]
FEED_FIELDS = [
    ("feedValue", ("FeedsBuilder", "FeedCutBuilder")),
    ("spindleRpm", ("FeedsBuilder", "SpindleRpmBuilder")),
    ("surfaceSpeed", ("FeedsBuilder", "SurfaceSpeedBuilder")),
    ("feedPerToothMm", ("FeedsBuilder", "FeedPerToothBuilder")),
]
DEPTH_PATHS = [("DepthPerCut",), ("CutLevel", "GlobalDepthPerCut"), ("CutLevel", "CommonDepth")]
ROOT_NAMES = ("GEOMETRY", "NC_PROGRAM", "METHOD", "MACHINE_TOOL", "PROGRAM", "NONE")


def view_of(view_name):
    return quiet(lambda: getattr(NXOpen.CAM.CAMSetup.View, view_name))


def parent_of(op, prop, view_name):
    v = quiet(lambda: getattr(op, prop))
    if v is None:
        view = view_of(view_name)
        if view is not None:
            v = quiet(lambda: op.GetParent(view))
    return v


def chain_names(group, view_name):
    # The group and its parents up to (not including) NX's root group: ["WORKPIECE_1", "MCS_TOP"]
    out = []
    view = view_of(view_name)
    seen = 0
    while group is not None and seen < 12:
        name = name_of(group)
        if name is None or str(name).upper() in ROOT_NAMES:
            break
        out.append(str(name))
        group = quiet(lambda: group.GetParent(view)) if view is not None else None
        seen += 1
    return out


def times_of(op):
    out = {}
    for key, call in TIMES:
        fn = getattr(op, call, None)
        if fn is None:
            continue
        v = quiet(lambda: number(fn()))
        if v is not None and v > 0:
            out[key] = v
    return out


def feeds_of(setup, op):
    coll = setup.CAMOperationCollection
    for factory in OPERATION_BUILDERS:
        make = getattr(coll, factory, None)
        if make is None:
            continue
        try:
            b = make(op)
        except Exception:
            continue
        try:
            out = {}
            for key, path in FEED_FIELDS:
                v = quiet(lambda: builder_value(b, *path))
                if v is not None:
                    out[key] = v
            unit = quiet(lambda: str(b.FeedsBuilder.FeedCutBuilder.Unit))
            if unit is not None:
                out["feedUnit"] = unit
            for path in DEPTH_PATHS:
                v = quiet(lambda: builder_value(b, *path))
                if v is not None and v > 0:
                    out["depthOfCutMm"] = v
                    out["depthFrom"] = ".".join(path)
                    break
            out["builder"] = factory
            if "builder" in out and len(out) > 1:
                if "firstBuilder" not in debug:
                    debug["firstBuilder"] = {
                        "factory": factory,
                        "members": names_of(b),
                        "feeds": quiet(lambda: names_of(b.FeedsBuilder)),
                        "cutLevel": quiet(lambda: names_of(b.CutLevel)),
                        "globalDepthPerCut": quiet(lambda: names_of(b.CutLevel.GlobalDepthPerCut)),
                    }
                return out
        finally:
            quiet(lambda: b.Destroy())
    return {}


def explore(obj, depth=1):
    # What this NX version offers on an object: the attribute names and the plain values, for the first operation only
    out = {}
    for n in dir(obj):
        if n.startswith("_"):
            continue
        v = quiet(lambda: getattr(obj, n))
        if callable(v):
            out[n] = "()"
        elif isinstance(v, (int, float, str, bool)) or v is None:
            out[n] = v
        elif depth > 0:
            out[n] = explore(v, depth - 1) if hasattr(v, "__class__") else str(v)
    return out


def save(part):
    folder = quiet(lambda: os.path.dirname(part.FullPath)) or os.getcwd()
    target = os.path.join(folder, str(part.Name) + "_spindleiq_cam.json")
    data["debug"] = debug
    data["problems"] = problems
    with open(target, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
    return target


def main():
    part = session.Parts.Work
    if part is None:
        raise Exception("No part is open")
    log("SpindleIQ NX CAM export  -  part " + str(part.Name))
    setup = quiet(lambda: part.CAMSetup)
    if setup is None:
        raise Exception("This part has no CAM setup (open the Manufacturing application once, or the part has no CAM work)")

    units = quiet(lambda: str(part.PartUnits))
    data.update({
        "format": FORMAT,
        "version": VERSION,
        "partName": str(part.Name),
        "nxVersion": quiet(lambda: str(session.GetEnvironmentVariableValue("UGII_FULL_VERSION"))),
        "partUnits": units,
        "unit": "mm",
        "setups": [],
        "tools": [],
        "programs": [],
    })
    if units and "inch" in units.lower():
        problems.append("The part is in inches: lengths, feeds and depths are written as NX has them, NOT converted to mm")
    debug["uf"] = uf_session() is not None

    # tools: every tool group in the setup
    seen = set()
    first_tool = None
    for g in setup.CAMGroupCollection:
        if isinstance(g, NXOpen.CAM.Tool) and g.Name not in seen:
            seen.add(g.Name)
            t = safe("tool " + str(g.Name), lambda: read_tool(setup, g), {"name": g.Name})
            t["uf"] = quiet(lambda: uf_values(g, TOOL_UF), {})
            data["tools"].append(t)
            if first_tool is None:
                first_tool = g

    # programs: program groups with their operations in order
    program_view = view_of("ProgramOrder")
    for g in setup.CAMGroupCollection:
        if isinstance(g, NXOpen.CAM.NCGroup) and not isinstance(g, NXOpen.CAM.Tool):
            members = quiet(lambda: [m.Name for m in g.GetMembers()], [])
            if members and program_view is not None and quiet(lambda: g.GetParent(program_view)) is not None:
                data["programs"].append({"name": g.Name, "members": members})

    # operations, grouped into setups by the top group of their geometry branch (the MCS)
    setups = {}
    order = []
    scanned = 0
    for op in setup.CAMOperationCollection:
        geometry = parent_of(op, "ParentGeometry", "Geometry")
        program = parent_of(op, "ParentProgramOrder", "ProgramOrder")
        geometry_path = chain_names(geometry, "Geometry")
        group_name = geometry_path[-1] if geometry_path else "SETUP"
        if group_name not in setups:
            setups[group_name] = {"name": group_name, "workpiece": name_of(geometry), "operations": []}
            order.append(group_name)
        item = {
            "name": op.Name,
            "type": type(op).__name__,
            "nxType": quiet(lambda: str(op.GetNameOfType())),
            "tool": name_of(parent_of(op, "ParentMachineTool", "MachineTool")),
            "program": name_of(program),
            "programPath": chain_names(program, "ProgramOrder"),
            "geometryPath": geometry_path,
            "method": name_of(parent_of(op, "ParentMachineMethod", "MachineMethod")),
        }
        item.update(times_of(op))
        item["timeCall"] = "GetToolpathTime"
        item.update(safe("feeds of " + str(op.Name), lambda: feeds_of(setup, op), {}))
        item["uf"] = quiet(lambda: uf_values(op, OP_UF), {})
        if item.get("toolpathMin") is None and item["uf"].get("toolpathMin"):
            item["toolpathMin"] = item["uf"]["toolpathMin"]
            item["timeCall"] = "UF_PARAM 142"
        setups[group_name]["operations"].append(item)
        if "firstOperation" not in debug:
            debug["firstOperation"] = quiet(lambda: explore(op, 0))
        if scanned < 2 and quiet(lambda: uf_session() is not None):
            scanned += 1
            debug.setdefault("ufScan", {})[str(op.Name)] = quiet(lambda: uf_scan(op), {})
    if first_tool is not None and uf_session() is not None:
        debug.setdefault("ufScan", {})["tool " + str(first_tool.Name)] = quiet(lambda: uf_scan(first_tool, 6.0), {})
    data["setups"] = [setups[k] for k in order]

    target = save(part)
    ops = sum(len(s["operations"]) for s in data["setups"])
    timed = sum(1 for s in data["setups"] for o in s["operations"] if o.get("toolpathMin") is not None)
    log("")
    log("Wrote " + target)
    log("  setups " + str(len(data["setups"])) + ", operations " + str(ops) + " (" + str(timed) + " with a machining time), tools " + str(len(data["tools"])) + ", programs " + str(len(data["programs"])))
    if timed < ops:
        log("  Operations without a time have no generated toolpath: generate them in NX, or the MES estimates the time.")
    if problems:
        log("  " + str(len(problems)) + " values could not be read (listed above and in the file).")
    log("Upload this file on the item's Routing tab: Import from NX.")


try:
    main()
except Exception as e:
    log("FAILED: " + str(e))
    problems.append("journal stopped: " + str(e))
    if data.get("format"):
        try:
            log("Partial result written to " + save(session.Parts.Work))
        except Exception as e2:
            log("Could not write the file: " + str(e2))
`
