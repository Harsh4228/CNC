// Material name → density (g/cm³) for the stock weight of a chat quote (step 3, reading.ts). The material on a quote
// request is typed by a person in a chat ("EN-8", "en8d bright bar", "SS 304L", "Al 6082 T6", "HE30", "delrin"), so
// the match is tolerant: case, spaces, dashes and dots do not matter and common grades / trade names are known.
// Values are the usual handbook densities; the mill certificate of the real bar wins (the engineer can type it).

export interface MaterialDensity {
  /** What the material was recognised as (shown to the engineer) */
  name: string
  densityGcc: number
}

interface Rule { name: string; densityGcc: number; test: RegExp }

// Checked in this order: the specific grades before the families they would also match ("stainless steel" before
// "steel", "aluminium bronze" before "aluminium" and "bronze", "EN AW-6061" / "EN-GJL" before the EN steels).
const RULES: Rule[] = [
  { name: 'Aluminium bronze', densityGcc: 7.7, test: /\bALUMINI?UM BRONZE\b|\bALU BRONZE\b|\bCUAL\d/ },
  { name: 'Stainless steel 17-4 PH', densityGcc: 7.8, test: /\b17 ?4 ?PH\b|\b630\b|\bSUS ?630\b/ },
  { name: 'Stainless steel (400 series)', densityGcc: 7.75, test: /\b(SS|AISI|SUS)? ?4(10|16|20|30|31|40)[A-Z]?\b/ },
  { name: 'Stainless steel (300 series)', densityGcc: 8.0, test: /\bSTAINLESS\b|\bS ?S ?(30[1-4]|31[06]|321|347)L?\b|\b(AISI|SUS) ?3\d\d|\b(30[1-4]|31[06]|321|347)L?\b|\bSS\b/ },
  // "AL6061", "AA 7075", "6082 T6": the alloy number may be glued to AL / AA
  { name: 'Aluminium 7075', densityGcc: 2.81, test: /(\bA[AL] ?|\b)7075\b/ },
  { name: 'Aluminium 2024', densityGcc: 2.78, test: /(\bA[AL] ?|\b)20[12]4\b|\bHE ?15\b/ },
  { name: 'Aluminium 5083', densityGcc: 2.66, test: /(\bA[AL] ?|\b)(5083|5052|5754)\b/ },
  { name: 'Aluminium 6061 / 6082', densityGcc: 2.7, test: /\bALUMINI?UM\b|\bALU\b|\bAL\b|\bEN ?AW\b|\bHE ?(9|20|30)\b|(\bA[AL] ?|\b)(6061|6082|6063|1100)\b/ },
  { name: 'Brass', densityGcc: 8.5, test: /\bBRASS\b|\bCUZN|\bCZ ?1\d\d\b/ },
  { name: 'Bronze', densityGcc: 8.8, test: /\bBRONZE\b|\bGUN ?METAL\b|\bPHOSPHOR\b|\bPB ?[12]\b|\bLG ?2\b|\bCUSN/ },
  { name: 'Copper', densityGcc: 8.96, test: /\bCOPPER\b|\bCU\b|\bETP\b|\bOFHC\b|\bC ?110\b/ },
  { name: 'SG / ductile iron', densityGcc: 7.1, test: /\bSG ?IRON\b|\bDUCTILE\b|\bGGG ?\d|\bGJS\b|\bSG ?\d{3}\b/ },
  { name: 'Grey cast iron', densityGcc: 7.2, test: /\bCAST ?IRON\b|\bC ?I\b|\bFG ?\d{3}\b|\bGG ?\d{2}\b|\bGJL\b|\bGREY IRON\b/ },
  { name: 'Titanium', densityGcc: 4.43, test: /\bTITANI?UM\b|\bTI ?6 ?AL ?4 ?V\b|\bTI\b|\bGR(ADE)? ?5 TI\b/ },
  { name: 'Nickel alloy (Inconel 718)', densityGcc: 8.19, test: /\bINCONEL\b|\bIN ?718\b|\bALLOY ?718\b/ },
  { name: 'Delrin (POM / acetal)', densityGcc: 1.41, test: /\bDELRIN\b|\bPOM\b|\bACETAL\b/ },
  { name: 'Nylon (PA6 / PA66)', densityGcc: 1.14, test: /\bNYLON\b|\bPA ?66?\b|\bPOLYAMIDE\b/ },
  { name: 'PTFE (Teflon)', densityGcc: 2.2, test: /\bPTFE\b|\bTEFLON\b/ },
  { name: 'PEEK', densityGcc: 1.32, test: /\bPEEK\b/ },
  { name: 'UHMW-PE', densityGcc: 0.94, test: /\bUHMW/ },
  { name: 'Acrylic (PMMA)', densityGcc: 1.18, test: /\bACRYLIC\b|\bPMMA\b/ },
  { name: 'Polycarbonate', densityGcc: 1.2, test: /\bPOLYCARBONATE\b/ },
  { name: 'Tool steel (D2 / D3)', densityGcc: 7.7, test: /\bD ?[23]\b|\bHCHCR\b/ },
  { name: 'Steel', densityGcc: 7.85, test: /\bEN ?\d{1,2}[A-Z]?\b|\bM ?S\b|\bMILD\b|\bSTEEL\b|\bC ?\d{2}[A-Z]?\b|\bCK ?\d{2}\b|\b(10|11|12|15|41|43|51|86)\d{2}\b|MNCR|CRMO|CRNIMO|\bOHNS\b|\bH ?13\b|\bS ?355\b|\bSS ?400\b|\bIS ?2062\b|\bE ?250\b|\bST ?(37|52)\b|\bSAE\b|\bSAE ?\d{4}\b/ },
]

/** "En-8D / C45" → "EN 8D C45": upper case, punctuation to spaces, letters and digits split only where people split them */
export const materialKey = (text: string) => text
  .toUpperCase()
  .replace(/[–—_/\\.,;:()[\]+]/g, ' ')
  .replace(/-/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()

/** The density of a material as people type it, or null when it is not recognised */
export function densityOf(text: string | null | undefined): MaterialDensity | null {
  const key = materialKey(text ?? '')
  if (!key) return null
  const rule = RULES.find((r) => r.test.test(key))
  return rule ? { name: rule.name, densityGcc: rule.densityGcc } : null
}
