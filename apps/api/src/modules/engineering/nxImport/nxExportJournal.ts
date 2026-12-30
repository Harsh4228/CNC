// The NX Open journal (Python) that writes an NX part's CAM work to a file the MES reads: setups, operations, tools,
// feeds, speeds and the machining time NX has for each operation.
//
// It runs inside the customer's own licensed NX (Tools → Journal → Play), like create_setups.py in nxPackage.ts. NX
// itself never runs here, so this text could not be run against a real NX: every read is guarded, each failure is
// listed in NX's Information window, and the file always has what could be read plus a "debug" part that names the
// properties this NX version offers. The MES shows exactly what it got, so a missing number is visible, never guessed.
//
// Rules for editing: raw string, so no backticks and no "${" inside the Python.

export const NX_EXPORT_VERSION = 1

export const NX_EXPORT_JOURNAL = String.raw`# SpindleIQ NX CAM export (format version 1).
# In NX: open the part, then Tools > Journal > Play > this file > Run.
# It writes <part name>_spindleiq_cam.json next to the part. Upload that file on the item's Routing tab
# (Import from NX). Nothing in the part is changed: the journal only reads.
# Written for NX 12 ... NX 2406+. Each read is guarded: what NX does not answer is left empty and listed below.
import json
import os
import NXOpen
import NXOpen.CAM

FORMAT = "spindleiq-nx-cam"
VERSION = 1

session = NXOpen.Session.GetSession()
lw = session.ListingWindow
lw.Open()
problems = []
debug = {}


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


def builder_value(builder, *path):
    # builder.TlDiameterBuilder.Value  ->  builder_value(b, "TlDiameterBuilder")
    obj = builder
    for p in path:
        obj = getattr(obj, p)
    return number(getattr(obj, "Value", obj))


def name_of(obj):
    return quiet(lambda: obj.Name) if obj is not None else None


# ---------------------------------------------------------------- tools
TOOL_BUILDERS = ["CreateMillToolBuilder", "CreateDrillStdToolBuilder", "CreateDrillTapToolBuilder", "CreateDrillCenterBellToolBuilder",
                 "CreateMillingToolBuilder", "CreateMillToolBuilder"]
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


def read_tool(setup, tool):
    for factory in TOOL_BUILDERS:
        make = getattr(setup.CAMGroupCollection, factory, None)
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
            out["description"] = quiet(lambda: str(b.Description))
            if got:
                return out
        finally:
            quiet(lambda: b.Destroy())
    return {"name": tool.Name, "kind": kind_of("", tool.Name)}


# ---------------------------------------------------------------- operations
OPERATION_BUILDERS = ["CreateFaceMillingBuilder", "CreatePlanarMillingBuilder", "CreateCavityMillingBuilder", "CreateZlevelMillingBuilder",
                      "CreateFixedContourBuilder", "CreateDrillingBuilder", "CreateHoleDrillingBuilder", "CreateMillingBuilder"]
TIME_CALLS = ["GetToolpathTime", "GetMachiningTime", "GetOperationTime", "GetPathTime", "GetToolPathTime", "GetCycleTime"]
FEED_PATHS = {
    "feedMmMin": [("FeedsBuilder", "FeedCutBuilder")],
    "spindleRpm": [("FeedsBuilder", "SpindleRpmBuilder")],
    "surfaceSpeed": [("FeedsBuilder", "SurfaceSpeedBuilder")],
    "feedPerToothMm": [("FeedsBuilder", "FeedPerToothBuilder")],
}


def parent_in(op, view_name):
    view = getattr(NXOpen.CAM.CAMSetup.View, view_name)
    return quiet(lambda: op.GetParent(view))


def time_of(op):
    for call in TIME_CALLS:
        fn = getattr(op, call, None)
        if fn is None:
            continue
        v = quiet(lambda: number(fn()))
        if v is not None:
            return v, call
    return None, None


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
            for key, paths in FEED_PATHS.items():
                for path in paths:
                    v = quiet(lambda: builder_value(b, *path))
                    if v is not None:
                        out[key] = v
                        break
            depth = quiet(lambda: number(b.CutLevel.GlobalDepthPerCut.Value))
            if depth is not None:
                out["depthOfCutMm"] = depth
            out["builder"] = factory
            if len(out) > 1:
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


def main():
    part = session.Parts.Work
    if part is None:
        raise Exception("No part is open")
    log("SpindleIQ NX CAM export  -  part " + str(part.Name))
    setup = quiet(lambda: part.CAMSetup)
    if setup is None:
        raise Exception("This part has no CAM setup (open the Manufacturing application once, or the part has no CAM work)")

    data = {
        "format": FORMAT,
        "version": VERSION,
        "partName": str(part.Name),
        "nxVersion": quiet(lambda: str(session.GetEnvironmentVariableValue("UGII_FULL_VERSION"))),
        "unit": "mm",
        "setups": [],
        "tools": [],
        "programs": [],
    }

    # tools: every tool group in the setup
    seen = set()
    for g in setup.CAMGroupCollection:
        if isinstance(g, NXOpen.CAM.Tool) and g.Name not in seen:
            seen.add(g.Name)
            data["tools"].append(safe("tool " + str(g.Name), lambda: read_tool(setup, g), {"name": g.Name}))

    # programs: program groups with their operations in order
    for g in setup.CAMGroupCollection:
        if isinstance(g, NXOpen.CAM.NCGroup) and not isinstance(g, NXOpen.CAM.Tool):
            members = quiet(lambda: [m.Name for m in g.GetMembers()], [])
            if members and quiet(lambda: g.GetParent(NXOpen.CAM.CAMSetup.View.ProgramOrder), None) is not None:
                data["programs"].append({"name": g.Name, "members": members})

    # operations, grouped into setups by their geometry (MCS / WORKPIECE) group
    setups = {}
    order = []
    first = True
    for op in setup.CAMOperationCollection:
        geometry = parent_in(op, "Geometry")
        mcs = quiet(lambda: geometry.GetParent(NXOpen.CAM.CAMSetup.View.Geometry)) if geometry is not None else None
        group_name = name_of(mcs) or name_of(geometry) or "SETUP"
        if group_name not in setups:
            setups[group_name] = {"name": group_name, "workpiece": name_of(geometry), "operations": []}
            order.append(group_name)
        minutes, how = time_of(op)
        item = {
            "name": op.Name,
            "type": type(op).__name__,
            "tool": name_of(parent_in(op, "MachineTool")),
            "program": name_of(parent_in(op, "ProgramOrder")),
            "method": name_of(parent_in(op, "MachineMethod")),
            "toolpathMin": minutes,
            "timeCall": how,
        }
        item.update(safe("feeds of " + str(op.Name), lambda: feeds_of(setup, op), {}))
        setups[group_name]["operations"].append(item)
        if first:
            first = False
            debug["firstOperation"] = quiet(lambda: explore(op, 0))
    data["setups"] = [setups[k] for k in order]
    data["debug"] = debug
    data["problems"] = problems

    folder = quiet(lambda: os.path.dirname(part.FullPath)) or os.getcwd()
    target = os.path.join(folder, str(part.Name) + "_spindleiq_cam.json")
    with open(target, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
    ops = sum(len(s["operations"]) for s in data["setups"])
    timed = sum(1 for s in data["setups"] for o in s["operations"] if o.get("toolpathMin") is not None)
    log("")
    log("Wrote " + target)
    log("  setups " + str(len(data["setups"])) + ", operations " + str(ops) + " (" + str(timed) + " with a machining time), tools " + str(len(data["tools"])))
    if timed < ops:
        log("  Operations without a time have no generated toolpath: generate them in NX, or the MES estimates the time.")
    if problems:
        log("  " + str(len(problems)) + " values could not be read (listed above and in the file).")
    log("Upload this file on the item's Routing tab: Import from NX.")


try:
    main()
except Exception as e:
    log("FAILED: " + str(e))
`
