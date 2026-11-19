# SpindleIQ Connector

Reads your machines' controls on the shop network and sends their state to SpindleIQ every few seconds: **running / idle / stopped / alarm**, the **program**, the **part count**, spindle speed and alarm text. Run it on one Windows or Linux PC that can reach both the machines and the internet.

## What you need

| Machine | What the connector uses | What the machine needs |
|---|---|---|
| **Fanuc** 0i-D/F, 30i/31i/32i | FOCAS2 over Ethernet, port 8193 | The control's Ethernet port with **FOCAS** enabled (ask the machine builder), and Fanuc's 64-bit FOCAS library **Fwlib64.dll** (Windows) or **libfwlib32.so** (Linux) — licensed by Fanuc, supplied with the control or by the machine builder. Put it next to the connector. |
| **Haas, Mazak, Okuma, DMG MORI**, others | MTConnect | The machine's MTConnect agent switched on (Haas NGC: Settings → Network → MTConnect), its address, e.g. `http://192.168.1.60:8082` |
| Fanuc without FOCAS access | MTConnect | An MTConnect adapter for Fanuc (from the machine builder or an integrator), then use `mtconnect` |
| No machine yet | `simulator` | Nothing — a pretend machine to test the whole chain |

## Set up (10 minutes)

1. In SpindleIQ: **Master Data → Machines → the machine → Machine connection → Make connector key**. Copy the key (it is shown once).
2. Install [Bun](https://bun.sh) on the shop PC, or use the built `spindleiq-connector.exe`.
3. Copy `config.example.json` to `config.json` and fill in:
   - `server`: your SpindleIQ address, e.g. `https://mes.cellbe.in`
   - `company`: your company code
   - one entry per machine: `name`, the `key` from step 1, `source` (`fanuc`, `mtconnect` or `simulator`), the control's `address` (and `port` for Fanuc).
4. Test: `bun spindleiq-connector.ts --test` — each machine says *key OK … reads RUNNING / IDLE* or what is wrong.
5. Run it: `bun spindleiq-connector.ts`. Set it to start with Windows (Task Scheduler → At startup) or as a Linux service.

The machine page in SpindleIQ then shows **Connected** with the live state, part count and the last changes.

## When something is wrong

| Message | What to do |
|---|---|
| `key refused` | Make a new key for that machine in SpindleIQ and paste it into `config.json` |
| `FOCAS connect … failed (code -16)` | Wrong IP / port, the machine is off, or FOCAS is not enabled — ping the IP, check the Ethernet settings on the control |
| `FOCAS library not found` | Put `Fwlib64.dll` next to the connector, or set `FOCAS_LIB` to its path |
| `MTConnect agent answered 404` | Wrong agent URL or device name — open the URL + `/current` in a browser |
| `not sent … reading(s) kept` | SpindleIQ or the internet is down — readings are kept in `buffer.json` and sent when it is back |

## Build an .exe

```
bun build spindleiq-connector.ts --compile --outfile spindleiq-connector.exe
```

## Status

Version 1.0. The simulator and MTConnect parts are tested with sample data. The Fanuc FOCAS part follows the FOCAS2 manual but has **not yet been run against a real control** — test it on one machine first (`--test`) and send the output to SpindleIQ support if it fails.
