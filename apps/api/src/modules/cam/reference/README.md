# CAM reference collection

Public, published facts used as starting values for CAM: workholding and tool-holder sizes, M-codes per control and
builder, cutting ranges by ISO material group. Only dimensions and facts; no copied catalogue text or drawings.
Every row in the `.ts` files has a `source` (an id in `sources.ts`) and a `confidence`:

- **high**: read on the maker's or standard body's own page in the research of 2026-12
- **medium**: consistent across several secondary pages, or well-known and not re-fetched
- **low**: reconstructed from a garbled extract, or a typical value

Builder M-codes are examples ("builder default, confirm on your machine"). A value that could not be found is `null` or
left out, never guessed. A test (`tests/cam-reference.test.ts`) checks that every row names a known source.

## Sources

| Id | Maker | Document | URL | What was checked |
|---|---|---|---|---|
| kitagawa-b200 | Kitagawa | Open centre power chucks B-208 / B-212 / B-215 product pages | https://kitagawa.global/in/products/power-chucks/open-centre-chucks/b-215 | Chuck size, through-hole and maximum speed as the maker lists them (search extract of the maker pages) |
| kitagawa-b206-page | Kitagawa | B-206 product page (jaw serration 1.5 mm x 60 degrees) | https://www.kitagawa.global/in/products/power-chucks/open-centre-chucks/b-206 | Only the serration detail; no size table was readable |
| radwell-b210 | Radwell (distributor of Kitagawa) | Kitagawa B-210 listing | https://www.radwell.com/Buy/KITAGAWA/KITAGAWA/B-210 | 75 mm through-hole, 8.8 mm jaw stroke, grip range; no rpm |
| samchully-mh | Samchully | MH Standard Mega Bore 3-jaw high-speed open-centre chuck (catalogue page) | https://cdn.komachine.com/media/product-catalog/samchully_35324_jmewjg.pdf | Table text extracted from the PDF; some columns were scrambled, so those rows are marked low |
| kurt-d688 | Kurt | D688 / D675 / D810 AngLock vise listings (distributors, trade press) | https://www.travers.com/d810-precision-machine-vise/p/61-421-169/ | Jaw width, opening, jaw depth and length as several distributors list them; the D675 opening is disputed between listings |
| haimer-din69871 | Haimer | Technical specifications SK30 / SK40 / SK50 (DIN 69871 / ISO 7388-1) | https://haimer.com/us/products/tool-holders/taper-din-iso-7388-1-sk30-sk40-sk50 | Taper gauge diameter, flange diameter D4, taper length L1 and pull-stud thread for SK40 and SK50 |
| bigdaishowa-steep | Big Daishowa | Steep taper table in the Boring Tools cutting data catalogue | https://catalog.bigdaishowa.com/view/853396/6 | Cross-check of the SK taper and flange diameters (63.55 and 97.5) |
| haimer-hsk | Haimer | Hollow taper shank DIN 69893 HSK-A, HSK-E, HSK-F | https://haimer.com/us/products/tool-holders/hollow-taper-shank-din-69893-hsk-a,-hsk-e,-hsk-f | The HSK-A100 row (100 / 75.013 / M24 x 1.5); column names were not visible in the extract |
| iscar-er | Iscar | ER collet type DIN 6499 (info sheet ER.pdf) | https://www.iscar.com/eCatalog/Ecat/datafileENM/INFO/ER.pdf | Collet outside diameter and length per ER size, read from the PDF text |
| hoffmann-vdi | Hoffmann Group | Toolholder VDI 30 / VDI 40, DIN 69880 / DIN ISO 10889 (catalogue pages) | https://eshop.hoffmann-group.com/US/en/hus/p/319741-3 | VDI 30 collar 68 mm, VDI 40 collar 83 mm, shank diameters |
| iso-5611-square | ISO 5611 (square shank turning tools) | Square-shank turning and boring tool holders: shank sizes 16, 20, 25, 32 mm | none (paid or on request) | Well-known standard sizes, not re-fetched; the standard itself is paid |
| mas403 | JMTBA MAS 403 / ANSI B5.50 (BT and CAT tapers) | BT30 / BT40 / BT50 and CAT40 / CAT50 steep taper holders | none (paid or on request) | Taper gauge diameters (31.75, 44.45, 69.85) agree with the DIN 69871 sources; flange and pull-stud sizes are well-known catalogue values, not re-fetched |
| typical-holder | Typical catalogue values | Typical gauge lengths, nose diameters and speeds of ER, shrink-fit and end-mill holders | none (paid or on request) | Common catalogue ranges across Haimer, Schunk, Big Daishowa, Kennametal; NOT one document. The holder is engraved with its own maximum rpm: use that. |
| haas-lathe-m | Haas Automation | Lathe operator manual: M-codes | https://www.haascnc.com/service/online-operator-s-manuals/lathe-operator-s-manual/lathe---m-codes.html | M03/M04/M05, M08/M09, M19, M23/M24, M33, M35/M36/M37, M38/M39, M41/M42, M133/M134/M135 as listed in the search extract of the manual |
| haas-mill-m | Haas Automation | Mill operator manual: M-codes | https://haascnc.com/ar/service/online-operator-s-manuals/mill-operator-s-manual/mill---m-codes.html | Listed by the search, page body not read; the codes used are the standard ones |
| okuma-mcodes | Okuma (list hosted by Hartwig) | M Code List Okuma (multi-machine sheet) | https://www.hartwiginc.com/wp-content/uploads/2020/07/M-Code-List_Okuma.pdf | PDF text extracted: M12/M13/M14 M-tool spindle, M19 orientation, M55/M56 tailstock, M76/M77 parts catcher, M83/M84 chuck, M90/M91 door |
| okuma-lb | Okuma | Okuma LB2000 C-axis codes (M141, M146, M147) | https://maskin.sde.dk/?p=109 | Seen as a search extract, not read in full |
| mazak-integrex3 | Mazak | Mazak M-code list, INTEGREX 300/400-III (Japanese page) | https://ja.mfgrobots.com/equipment/cnc/1007046497.html | M45 air blow, M48/M49 parts catcher forward/back as listed in the extract; other Mazak controls differ |
| takisawa-m | Takisawa | Takisawa M series M-code list | https://forums.autodesk.com/autodesk/attachments/autodesk/2070/83781/3/Takisawa%20M%20Series.pdf | M68/M69 chuck clamp / unclamp as seen in the search extract |
| iso-6983 | ISO 6983-1 (RS-274 word addresses) | Numerical control of machines: program format, preparatory and miscellaneous functions | none (paid or on request) | M00, M01, M02, M03, M04, M05, M06, M07/M08, M09, M30 are the long-standing standard set; the standard itself is paid |
| fanuc-manual | FANUC | Series 0i / 31i operator and programming manuals (M function chapter) | none (paid or on request) | Fanuc manuals are not freely linkable; the search did not return the M table. M98/M99 and the standard set are the well-known Fanuc usage |
| siemens-prog | Siemens | SINUMERIK 828D / 840D sl programming manual (M functions) | none (paid or on request) | Not re-fetched. M0, M1, M2, M3, M4, M5, M6, M17, M30, M19 (spindle positioning), M40 to M45 (gear stages), M70 are the predefined Siemens M functions |
| heidenhain-tnc | Heidenhain | TNC 640 / 620 user manual (miscellaneous functions M) | none (paid or on request) | Not re-fetched. M3/M4/M5, M6, M8/M9, M13/M14, M30 are the well-known TNC codes |
| mitsubishi-m70 | Mitsubishi Electric | MELDAS M70 / M80 programming manual (M function) | none (paid or on request) | Not re-fetched. Standard set plus M98 / M99 as on Fanuc-style controls |
| iscar-drill-data | Iscar | Drilling Handbook / IC608 machining data (page 150 and 182) | https://www.iscar.com/Catalogs/Publication/english_1/Drilling_Handbook/Drilling_Handbook_flipview/files/basic-html/page182.html | One row read: ISO P, non-alloy steel below 0.25 % C, vc 210 to 300 m/min, fz 0.005 to 0.01 x D |
| toolmaker-ranges | Sandvik Coromant, Kennametal, Iscar, Seco (consolidated) | Typical starting ranges by ISO material group P, M, K, N, S, H | none (paid or on request) | The tool makers publish these per grade, geometry and coolant; the figures here are conservative typical starting ranges, NOT a table from one catalogue. Read your insert or cutter maker for the real value. |
| haas-mill-gcodes | Haas Automation | Mill operator manual: G-codes (G31 skip function) | https://www.haascnc.com/service/online-operator-s-manuals/mill-operator-s-manual/mill---g-codes.html | Read in the earlier research: G31 needs a feed word, no G41/G42, feed below F2500 mm/min. RE-CHECK FAILED in this build (the page answered 403), so these facts were not re-read here |
| haas-macros | Haas Automation | Mill operator manual: macros (system variables #3000, #5061 to #5066) and M78 / M79 | none (paid or on request) | Read in the earlier research on the maker's manual: #3000=n alarm that stops motion, #5061 to #5066 skip position per axis, M79 alarm when G31 got no signal, M78 the opposite. The page URL was not kept and could not be re-read in this build |
| fanuc-secondary | FANUC (secondary sources only) | Third-party reposts and training material on G31, #5061 to #5066 and #3000 | none (paid or on request) | No Fanuc primary manual was readable. Confirm every Fanuc probing word in YOUR control's manual before use |
