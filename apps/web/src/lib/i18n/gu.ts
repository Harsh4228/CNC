// Gujarati (ગુજરાતી) for the office screens — keys are the English text on screen (lib/i18n.ts).
// Shop words people say in English on the floor (WO, Job card, Lot, GRN, OEE, VMC, PIN) are kept as they are.
// Machine draft: should be read once by a Gujarati-speaking supervisor before going to customers.
export const gu: Record<string, string> = {
  // ── Menu ──
  'Dashboard': 'ડેશબોર્ડ', 'Master': 'માસ્ટર', 'Master Data': 'માસ્ટર ડેટા', 'Business': 'વ્યવસાય', 'Operations': 'કામગીરી',
  'Quality & Tools': 'ગુણવત્તા અને ટૂલ્સ', 'Finance & HR': 'ફાઇનાન્સ અને HR', 'Reports & Admin': 'રિપોર્ટ અને એડમિન',
  'Customers': 'ગ્રાહકો', 'Vendors': 'વેન્ડર', 'Machines': 'મશીનો', 'Items': 'આઇટમ', 'Routings': 'રૂટિંગ',
  'Materials': 'મટીરીયલ', 'Tools': 'ટૂલ્સ', 'Gauges': 'ગેજ', 'Cutting Inserts': 'કટિંગ ઇન્સર્ટ', 'Shifts': 'શિફ્ટ',
  'Sales': 'વેચાણ', 'RFQ': 'RFQ', 'Quotations': 'ક્વોટેશન', 'Sales Orders': 'સેલ્સ ઓર્ડર', 'Complaints': 'ફરિયાદો',
  'Engineering': 'એન્જિનિયરિંગ', 'Drawings': 'ડ્રોઇંગ', 'NC Programs': 'NC પ્રોગ્રામ', 'PPAP': 'PPAP',
  'Procurement': 'ખરીદી', 'Purchase Orders': 'પરચેઝ ઓર્ડર', 'Goods Receipt': 'માલ આવક (GRN)',
  'Production': 'ઉત્પાદન', 'Live Board': 'લાઇવ બોર્ડ', 'Work Orders': 'વર્ક ઓર્ડર', 'Job Cards': 'જોબ કાર્ડ',
  'Machine Queues': 'મશીન કતાર', 'Scheduling': 'શેડ્યૂલિંગ',
  'Stores': 'સ્ટોર', 'Item Inward': 'આઇટમ આવક', 'Stock': 'સ્ટોક', 'Material Requests': 'મટીરીયલ માંગણી',
  'Issuance': 'મટીરીયલ ઇશ્યુ', 'Ledger': 'લેજર', 'Scrap': 'સ્ક્રેપ', 'Scrap Stock': 'સ્ક્રેપ સ્ટોક',
  'By Sales Order': 'સેલ્સ ઓર્ડર મુજબ', 'Sell Scrap': 'સ્ક્રેપ વેચો', 'Scrap Ledger': 'સ્ક્રેપ લેજર', 'Scrap Types': 'સ્ક્રેપ પ્રકાર',
  'Quality': 'ગુણવત્તા', 'Inspections': 'ઇન્સ્પેક્શન', 'Piece-Wise Insp.': 'નંગવાર ઇન્સ્પેક્શન', 'First-off': 'ફર્સ્ટ-ઓફ',
  'Piece Records': 'નંગ રેકોર્ડ', 'Setting Approval': 'સેટિંગ મંજૂરી', 'SPC / Cpk': 'SPC / Cpk', 'NCR': 'NCR', 'CAPA': 'CAPA',
  'Tool Room': 'ટૂલ રૂમ', 'Maintenance': 'મેન્ટેનન્સ', 'Dispatch': 'ડિસ્પેચ', 'Finance': 'ફાઇનાન્સ', 'HR': 'HR',
  'Safety': 'સલામતી', 'Reports': 'રિપોર્ટ', 'Admin': 'એડમિન',

  // ── Top bar ──
  'Notifications': 'સૂચનાઓ', 'Mark all read': 'બધું વાંચ્યું', 'No notifications': 'કોઈ સૂચના નથી', 'My Account': 'મારું ખાતું',
  'Go back': 'પાછા જાઓ', 'Profile': 'પ્રોફાઇલ', 'Change Password': 'પાસવર્ડ બદલો', 'Logout': 'લૉગઆઉટ', 'Language': 'ભાષા', 'Toggle navigation': 'મેનુ ખોલો/બંધ કરો',

  // ── Tables ──
  'Search all columns…': 'બધા કૉલમમાં શોધો…', 'No records found.': 'કોઈ રેકોર્ડ મળ્યો નથી.', 'Clear all': 'બધું સાફ કરો',
  'Columns': 'કૉલમ', 'Show, hide and reorder columns': 'કૉલમ બતાવો, છુપાવો, ક્રમ બદલો', 'Reset columns': 'કૉલમ મૂળ મુજબ',
  'Export CSV': 'CSV ડાઉનલોડ', 'Exporting…': 'ડાઉનલોડ થાય છે…', 'Try again': 'ફરી પ્રયાસ કરો', 'Loading records...': 'રેકોર્ડ લોડ થાય છે...',
  'Rows': 'હરોળ', 'Previous': 'પાછળ', 'Next': 'આગળ', 'Page {page} of {total}': 'પાનું {page} / {total}',
  'Showing {from}–{to} of {total} results': '{total} માંથી {from}–{to} બતાવે છે', 'Clear search': 'શોધ સાફ કરો',

  // ── Statuses ──
  'Open': 'ખુલ્લું', 'Available': 'ઉપલબ્ધ', 'Active': 'ચાલુ', 'Approved': 'મંજૂર', 'Resolved': 'ઉકેલાયું', 'OK': 'OK',
  'In Progress': 'ચાલુ છે', 'Running': 'ચાલુ', 'Released': 'રિલીઝ', 'Assigned': 'સોંપેલ', 'Sent': 'મોકલ્યું',
  'Paused': 'થોભાવેલ', 'On Hold': 'હોલ્ડ પર', 'Draft': 'ડ્રાફ્ટ', 'Partial': 'આંશિક',
  'Completed': 'પૂર્ણ', 'Closed': 'બંધ', 'Paid': 'ચૂકવેલ', 'Dispatched': 'ડિસ્પેચ થયું', 'Invoiced': 'બિલ થયું',
  'Breakdown': 'બ્રેકડાઉન', 'Rejected': 'રિજેક્ટ', 'Overdue': 'મુદત વીતી', 'Cancelled': 'રદ', 'Out of Stock': 'સ્ટોક નથી',
  'Pending': 'બાકી', 'Planned': 'આયોજિત', 'Low': 'ઓછું', 'Idle': 'ખાલી', 'Offline': 'ઓફલાઇન',
  'Urgent': 'તાત્કાલિક', 'High': 'ઊંચી', 'Normal': 'સામાન્ય', 'Raw Material': 'કાચો માલ', 'Consumable': 'કન્ઝ્યુમેબલ',
  'Spare Part': 'સ્પેર પાર્ટ', 'Own': 'પોતાનો', 'Customer': 'ગ્રાહક', 'In-House': 'ઇન-હાઉસ', 'Job Work': 'જોબ વર્ક',
  'Issued': 'ઇશ્યુ થયું', 'Depleted': 'ખતમ', 'Quarantine': 'અલગ રાખેલ',

  // ── Live Board ──
  'Live Floor': 'લાઇવ ફ્લોર', 'Updated {time}': '{time} એ અપડેટ', 'Refresh': 'રિફ્રેશ', 'Open TV mode ↗': 'TV મોડ ખોલો ↗',
  '{n} Running': '{n} ચાલુ', '{n} Breakdown': '{n} બ્રેકડાઉન', '{n} To check': '{n} તપાસવા',
  'Loading live floor...': 'લાઇવ ફ્લોર લોડ થાય છે...', 'Failed to load live board data': 'લાઇવ બોર્ડ લોડ ન થયું',
  'No active machines found': 'કોઈ ચાલુ મશીન નથી', 'No active task': 'કોઈ ચાલુ કામ નથી', 'Operator: {name}': 'ઓપરેટર: {name}',
  'Today:': 'આજે:', '{n} OK': '{n} OK', '{n} Rejected': '{n} રિજેક્ટ', '{done} / {planned} pcs': '{done} / {planned} નંગ',
  '({n} rej)': '({n} રિજેક્ટ)', 'In process:': 'ચાલુ નંગ:',
  'Running, but still marked breakdown.': 'ચાલુ છે, પણ હજી બ્રેકડાઉન તરીકે છે.',
  'Ticket {no} is still open — close it if the machine is fixed.': 'ટિકિટ {no} હજી ખુલ્લી છે — મશીન ઠીક થયું હોય તો બંધ કરો.',
  'No open ticket — check the machine and set its status.': 'કોઈ ખુલ્લી ટિકિટ નથી — મશીન તપાસીને સ્થિતિ નક્કી કરો.',
  'Running, but a breakdown ticket is still open': 'ચાલુ છે, પણ બ્રેકડાઉન ટિકિટ હજી ખુલ્લી છે',
  'Machine not reporting': 'મશીન માહિતી નથી મોકલતું', 'last heard {time}': 'છેલ્લે {time} એ', 'never connected': 'ક્યારેય જોડાયું નથી',
  'Reported by the machine': 'મશીને મોકલેલું', 'Part counter of the controller': 'કંટ્રોલરનો પાર્ટ કાઉન્ટર',
  "Waiting for the operator's reason": 'ઓપરેટરના કારણની રાહ', 'Stopped': 'બંધ', 'Alarm': 'એલાર્મ', 'Switched off': 'સ્વિચ ઓફ',

  // ── Work orders ──
  'New WO': 'નવો WO', 'Open board': 'બોર્ડ ખોલો', 'All': 'બધા', 'In progress': 'ચાલુ છે', 'On hold': 'હોલ્ડ પર',
  'Loading work orders...': 'વર્ક ઓર્ડર લોડ થાય છે...', 'Search work orders': 'વર્ક ઓર્ડર શોધો',
  'Search WO no., item code or name…': 'WO નં., આઇટમ કોડ કે નામ શોધો…', 'Could not release the work order': 'વર્ક ઓર્ડર રિલીઝ ન થયો',
  'Due This Week': 'આ અઠવાડિયે બાકી', 'Total Open': 'કુલ ખુલ્લા',

  // ── Job cards ──
  'Live overview of every operation on the shop floor.': 'શોપ ફ્લોર પરની દરેક કામગીરીનો લાઇવ સાર.',
  'Item': 'આઇટમ', 'Machine': 'મશીન', 'Operation': 'ઓપરેશન', 'Operator': 'ઓપરેટર', 'Progress': 'પ્રગતિ', 'Status': 'સ્થિતિ',
  'No machine assigned': 'કોઈ મશીન સોંપ્યું નથી', 'Filter by status': 'સ્થિતિ મુજબ', 'Loading job cards...': 'જોબ કાર્ડ લોડ થાય છે...',
  'Running now': 'હમણાં ચાલુ', 'Up next': 'હવે પછી',

  // ── Machine queues ──
  'Machine queues': 'મશીન કતાર', 'Open work order board': 'વર્ક ઓર્ડર બોર્ડ ખોલો', 'Unassigned': 'સોંપ્યું નથી',
  'Loading machine queues...': 'મશીન કતાર લોડ થાય છે...', 'Move up': 'ઉપર ખસેડો', 'Move down': 'નીચે ખસેડો',
  'Could not change the order': 'ક્રમ બદલી ન શકાયો',

  // ── Stock ──
  'Material lots': 'મટીરીયલ લૉટ', 'What is on the shelf: materials, items and material lots': 'શેલ્ફ પર શું છે: મટીરીયલ, આઇટમ અને લૉટ',
  'Material': 'મટીરીયલ', 'Type': 'પ્રકાર', 'Unit': 'એકમ', 'Available Qty': 'ઉપલબ્ધ જથ્થો', 'Lots': 'લૉટ',
  'Total Materials': 'કુલ મટીરીયલ', 'Lot': 'લૉટ', 'Lot No.': 'લૉટ નં.', 'Location': 'જગ્યા', 'Owner': 'માલિક',
  'Certificate': 'સર્ટિફિકેટ', 'Challan': 'ચલણ', 'Heat / Supplier Lot': 'હીટ / સપ્લાયર લૉટ', 'In production': 'ઉત્પાદનમાં',
  'Received / Available': 'આવ્યું / ઉપલબ્ધ', 'GRN': 'GRN', 'Expiry': 'મુદત', 'All owners': 'બધા માલિક', "Customers'": 'ગ્રાહકોનો',
  'Cancel': 'રદ કરો', 'Save': 'સેવ કરો', 'Correct': 'સુધારો', 'Issue to work order': 'વર્ક ઓર્ડરને ઇશ્યુ કરો',
  'Make work order': 'વર્ક ઓર્ડર બનાવો', 'Adjust Stock': 'સ્ટોક સુધારો', 'Adjust qty': 'જથ્થો સુધારો',
  'Change Lot Status': 'લૉટ સ્થિતિ બદલો', 'Change status': 'સ્થિતિ બદલો', 'Filter by Material': 'મટીરીયલ મુજબ',
  'All materials': 'બધા મટીરીયલ', 'Stock corrected': 'સ્ટોક સુધાર્યો', 'Not corrected': 'સુધારો ન થયો', 'Could not issue': 'ઇશ્યુ ન થયું',
  'Stock adjusted': 'સ્ટોક સુધાર્યો', 'Lot status updated': 'લૉટ સ્થિતિ બદલાઈ', 'Error': 'ભૂલ',

  // ── Material requests ──
  'From lot': 'લૉટમાંથી', 'Quantity to issue': 'ઇશ્યુ જથ્થો', 'Reject': 'રિજેક્ટ કરો', 'Asked': 'માંગ્યું', 'By': 'દ્વારા',
  'In stock': 'સ્ટોકમાં', 'Job': 'જોબ', 'Reason': 'કારણ', 'Loading requests...': 'માંગણી લોડ થાય છે...',
  'Not enough stock for the full quantity': 'પૂરા જથ્થા માટે સ્ટોક નથી', 'Could not reject': 'રિજેક્ટ ન થયું',
  'Request no, material, WO, operator…': 'માંગણી નં., મટીરીયલ, WO, ઓપરેટર…',

  // ── Issuance ──
  'Material Issuance': 'મટીરીયલ ઇશ્યુ', 'Issue materials from stock to job cards; track returns': 'સ્ટોકમાંથી જોબ કાર્ડને મટીરીયલ આપો; પરત નોંધો',
  'Issue No.': 'ઇશ્યુ નં.', 'Issued At': 'ઇશ્યુ સમય', 'Job Card / WO': 'જોબ કાર્ડ / WO', 'Qty Issued': 'ઇશ્યુ જથ્થો',
  'Issue Material to Job Card': 'જોબ કાર્ડને મટીરીયલ ઇશ્યુ', 'Return Material to Stock': 'મટીરીયલ સ્ટોકમાં પરત',
  'Material issued successfully': 'મટીરીયલ ઇશ્યુ થયું', 'Material returned to stock': 'મટીરીયલ સ્ટોકમાં પરત આવ્યું',

  // ── Ledger ──
  'Every stock movement: materials and items': 'સ્ટોકની દરેક હલચલ: મટીરીયલ અને આઇટમ', 'Date / Time': 'તારીખ / સમય',
  'Qty': 'જથ્થો', 'Reference': 'રેફરન્સ', 'Notes': 'નોંધ', 'Balance After': 'પછીનું બેલેન્સ', 'Balance after': 'પછીનું બેલેન્સ',
  'When': 'ક્યારે', 'Done by': 'કરનાર', 'All items': 'બધી આઇટમ',

  // ── Item inward ──
  'Items received on a challan, from vendors and customers': 'ચલણ પર આવેલી આઇટમ, વેન્ડર અને ગ્રાહકો પાસેથી',
  'Receive Items': 'આઇટમ જમા કરો', 'Receipt': 'આવક', 'From': 'કોની પાસેથી', 'Lines': 'લાઇન', 'Name': 'નામ',
  'Accepted qty': 'સ્વીકારેલ જથ્થો', 'Vendor': 'વેન્ડર', 'View': 'જુઓ',

  // ── Screens (second pass) ──
  'Plan and follow production: open a work order to see its operations, tasks and pieces': 'ઉત્પાદનનું આયોજન અને દેખરેખ: કામગીરી, ટાસ્ક અને નંગ જોવા વર્ક ઓર્ડર ખોલો',
  'For stock': 'સ્ટોક માટે',
  'Plan machines': 'મશીન નક્કી કરો',
  'Change machine(s)': 'મશીન બદલો',
  'Board': 'બોર્ડ',
  'Table': 'ટેબલ',
  'Nothing completed yet.': 'હજી કંઈ પૂર્ણ નથી.',
  "What runs next on every machine. Reorder a queue, or move a task to another machine. Operators pick their next job from the machine's queue.": 'દરેક મશીન પર હવે શું ચાલશે. કતારનો ક્રમ બદલો કે ટાસ્ક બીજા મશીન પર ખસેડો. ઓપરેટર મશીનની કતારમાંથી આગળનું કામ લે છે.',
  'All machine types': 'બધા મશીન પ્રકાર',
  'Hide machines with an empty queue': 'ખાલી કતારવાળા મશીન છુપાવો',
  'Open tasks without a machine — most urgent first': 'મશીન વગરના ખુલ્લા ટાસ્ક — સૌથી તાત્કાલિક પહેલા',
  'Return Material': 'મટીરીયલ પરત',
  'Issue Material': 'મટીરીયલ ઇશ્યુ કરો',
  'Material the shop floor asked for — issue it (stock is deducted) or reject it with a reason.': 'શોપ ફ્લોરે માંગેલું મટીરીયલ — ઇશ્યુ કરો (સ્ટોક ઘટશે) અથવા કારણ સાથે રિજેક્ટ કરો.',
  'No pending requests': 'કોઈ બાકી માંગણી નથી',
  'Nothing here': 'અહીં કંઈ નથી',
  'When an operator asks for material from the shop floor, it shows up here.': 'ઓપરેટર શોપ ફ્લોરથી મટીરીયલ માંગે ત્યારે અહીં દેખાશે.',
  'No requests match.': 'કોઈ માંગણી મેળ ખાતી નથી.',
  'Search materials master…': 'મટીરીયલ માસ્ટરમાં શોધો…',
  'Search materials...': 'મટીરીયલ શોધો...',

  // ── Board badges and machine types ──
  'Not assigned': 'સોંપ્યું નથી',
  'Done': 'થઈ ગયું',
  'Unknown': 'અજાણ',
  'First-off pending': 'ફર્સ્ટ-ઓફ બાકી',
  'First-off requested': 'ફર્સ્ટ-ઓફ માંગ્યું',
  'First-off approved': 'ફર્સ્ટ-ઓફ મંજૂર',
  'First-off rejected': 'ફર્સ્ટ-ઓફ રિજેક્ટ',
  'First-off overridden': 'ફર્સ્ટ-ઓફ ઓવરરાઇડ',
  'First-off reused': 'ફર્સ્ટ-ઓફ ફરી વાપર્યું',
  'First-off not required': 'ફર્સ્ટ-ઓફ જરૂરી નથી',
  'Lathe': 'લેથ',
  'Drilling': 'ડ્રિલિંગ',
  'Inspection': 'ઇન્સ્પેક્શન',
  'Milling': 'મિલિંગ',
  'Grinding': 'ગ્રાઇન્ડિંગ',
  'Turning Center': 'ટર્નિંગ સેન્ટર',
  'started {time}': '{time} એ શરૂ',

  // ── Task cards ──
  'Outsourced': 'બહારથી કરાવેલ',
  'No vendor yet': 'હજી વેન્ડર નથી',
  'In-house': 'ઇન-હાઉસ',
  'no machine': 'મશીન વગર',
  'Any operator takes it': 'કોઈ પણ ઓપરેટર લઈ શકે',
  'Any operator at the machine': 'મશીન પરનો કોઈ પણ ઓપરેટર',
  'Due {date}': '{date} સુધીમાં',
  'overdue': 'મુદત વીતી',
  'ready': 'તૈયાર',
  'done': 'થયા',
  'rej': 'રિજેક્ટ',
  '{n} pcs': '{n} નંગ',
  '{n} in process': '{n} ચાલુ',
  '{n} waiting for previous op': '{n} આગલા ઓપરેશનની રાહમાં',
  '{n} at vendor': '{n} વેન્ડર પાસે',
  '{n} rework': '{n} રીવર્ક',
  'Queue empty — assign a task from Unassigned.': 'કતાર ખાલી — "સોંપ્યું નથી" માંથી ટાસ્ક સોંપો.',
}
