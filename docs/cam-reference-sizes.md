# Reference sizes from public sources

Standard tool holder tapers, some lathe chucks and some milling vices, read from public maker pages and tables. Every row has a source and a confidence level in `apps/api/src/modules/cam/reference/` (`fixtures.ts`, `sources.ts`). A number that could not be read stays empty.

- **Holders:** SK/BT/CAT/HSK flange, gauge diameter, taper length and pull-stud thread where a table was read. CAT taper length was not found, so the simulator draws it like the DIN 69871 taper (said in the row note).
- **Chucks and vices:** a few makers only (Kitagawa B-206 / B-210, LANG Makro-Grip). Some pages answered 403 and were read only as search extracts, so those rows are medium confidence.
- **Simulator:** a library holder with a taper type is drawn with its flange and taper above the gauge length. This is drawn only; the collision check is unchanged.
- **Measured sizes form:** catalog values are offered as starting values and are labelled differently from "Measured by you". Always replace them with your own measurements.
- **Not verified:** nothing was checked in a browser or against real hardware.
