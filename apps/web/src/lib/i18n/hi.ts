// Hindi (हिंदी) for the office screens — keys are the English text on screen (lib/i18n.ts).
// Shop words people say in English on the floor (WO, Job card, Lot, GRN, OEE, VMC, PIN) are kept as they are.
// Machine draft: should be read once by a Hindi-speaking supervisor before going to customers.
export const hi: Record<string, string> = {
  // ── Menu ──
  'Dashboard': 'डैशबोर्ड', 'Master': 'मास्टर', 'Master Data': 'मास्टर डेटा', 'Business': 'व्यापार', 'Operations': 'संचालन',
  'Quality & Tools': 'गुणवत्ता और टूल्स', 'Finance & HR': 'वित्त और HR', 'Reports & Admin': 'रिपोर्ट और एडमिन',
  'Customers': 'ग्राहक', 'Vendors': 'वेंडर', 'Machines': 'मशीनें', 'Items': 'आइटम', 'Routings': 'रूटिंग',
  'Materials': 'मटीरियल', 'Tools': 'टूल्स', 'Gauges': 'गेज', 'Cutting Inserts': 'कटिंग इंसर्ट', 'Shifts': 'शिफ्ट',
  'Sales': 'बिक्री', 'RFQ': 'RFQ', 'Quotations': 'कोटेशन', 'Sales Orders': 'सेल्स ऑर्डर', 'Complaints': 'शिकायतें',
  'Engineering': 'इंजीनियरिंग', 'Drawings': 'ड्रॉइंग', 'NC Programs': 'NC प्रोग्राम', 'PPAP': 'PPAP',
  'Procurement': 'खरीद', 'Purchase Orders': 'परचेज़ ऑर्डर', 'Goods Receipt': 'माल प्राप्ति (GRN)',
  'Production': 'उत्पादन', 'Live Board': 'लाइव बोर्ड', 'Work Orders': 'वर्क ऑर्डर', 'Job Cards': 'जॉब कार्ड',
  'Machine Queues': 'मशीन कतार', 'Scheduling': 'शेड्यूलिंग',
  'Stores': 'स्टोर', 'Item Inward': 'आइटम आवक', 'Stock': 'स्टॉक', 'Material Requests': 'मटीरियल मांग',
  'Issuance': 'मटीरियल जारी', 'Ledger': 'लेजर', 'Scrap': 'स्क्रैप', 'Scrap Stock': 'स्क्रैप स्टॉक',
  'By Sales Order': 'सेल्स ऑर्डर अनुसार', 'Sell Scrap': 'स्क्रैप बेचें', 'Scrap Ledger': 'स्क्रैप लेजर', 'Scrap Types': 'स्क्रैप प्रकार',
  'Quality': 'गुणवत्ता', 'Inspections': 'निरीक्षण', 'Piece-Wise Insp.': 'पीसवार निरीक्षण', 'First-off': 'फर्स्ट-ऑफ',
  'Piece Records': 'पीस रिकॉर्ड', 'Setting Approval': 'सेटिंग मंज़ूरी', 'SPC / Cpk': 'SPC / Cpk', 'NCR': 'NCR', 'CAPA': 'CAPA',
  'Tool Room': 'टूल रूम', 'Maintenance': 'मेंटेनेंस', 'Dispatch': 'डिस्पैच', 'Finance': 'वित्त', 'HR': 'HR',
  'Safety': 'सुरक्षा', 'Reports': 'रिपोर्ट', 'Admin': 'एडमिन',

  // ── Top bar ──
  'Notifications': 'सूचनाएं', 'Mark all read': 'सब पढ़ा हुआ', 'No notifications': 'कोई सूचना नहीं', 'My Account': 'मेरा खाता',
  'Go back': 'वापस जाएं', 'Profile': 'प्रोफ़ाइल', 'Change Password': 'पासवर्ड बदलें', 'Logout': 'लॉगआउट', 'Language': 'भाषा', 'Toggle navigation': 'मेनू खोलें/बंद करें',

  // ── Tables ──
  'Search all columns…': 'सभी कॉलम में खोजें…', 'No records found.': 'कोई रिकॉर्ड नहीं मिला।', 'Clear all': 'सब साफ़ करें',
  'Columns': 'कॉलम', 'Show, hide and reorder columns': 'कॉलम दिखाएं, छिपाएं, क्रम बदलें', 'Reset columns': 'कॉलम पहले जैसे',
  'Export CSV': 'CSV डाउनलोड', 'Exporting…': 'डाउनलोड हो रहा है…', 'Try again': 'फिर कोशिश करें', 'Loading records...': 'रिकॉर्ड लोड हो रहे हैं...',
  'Rows': 'पंक्तियां', 'Previous': 'पिछला', 'Next': 'अगला', 'Page {page} of {total}': 'पेज {page} / {total}',
  'Showing {from}–{to} of {total} results': '{total} में से {from}–{to} दिखा रहे हैं', 'Clear search': 'खोज साफ़ करें',

  // ── Statuses ──
  'Open': 'खुला', 'Available': 'उपलब्ध', 'Active': 'सक्रिय', 'Approved': 'मंज़ूर', 'Resolved': 'हल हुआ', 'OK': 'OK',
  'In Progress': 'चल रहा है', 'Running': 'चालू', 'Released': 'रिलीज़', 'Assigned': 'सौंपा', 'Sent': 'भेजा',
  'Paused': 'रुका', 'On Hold': 'होल्ड पर', 'Draft': 'ड्राफ्ट', 'Partial': 'आंशिक',
  'Completed': 'पूरा', 'Closed': 'बंद', 'Paid': 'भुगतान हुआ', 'Dispatched': 'डिस्पैच हुआ', 'Invoiced': 'बिल हुआ',
  'Breakdown': 'ब्रेकडाउन', 'Rejected': 'रिजेक्ट', 'Overdue': 'समय निकल गया', 'Cancelled': 'रद्द', 'Out of Stock': 'स्टॉक नहीं',
  'Pending': 'बाकी', 'Planned': 'योजना में', 'Low': 'कम', 'Idle': 'खाली', 'Offline': 'ऑफ़लाइन',
  'Urgent': 'तुरंत', 'High': 'ऊंची', 'Normal': 'सामान्य', 'Raw Material': 'कच्चा माल', 'Consumable': 'कंज़्यूमेबल',
  'Spare Part': 'स्पेयर पार्ट', 'Own': 'अपना', 'Customer': 'ग्राहक', 'In-House': 'इन-हाउस', 'Job Work': 'जॉब वर्क',
  'Issued': 'जारी हुआ', 'Depleted': 'खत्म', 'Quarantine': 'अलग रखा',

  // ── Live Board ──
  'Live Floor': 'लाइव फ़्लोर', 'Updated {time}': '{time} पर अपडेट', 'Refresh': 'रिफ़्रेश', 'Open TV mode ↗': 'TV मोड खोलें ↗',
  '{n} Running': '{n} चालू', '{n} Breakdown': '{n} ब्रेकडाउन', '{n} To check': '{n} जांचने हैं',
  'Loading live floor...': 'लाइव फ़्लोर लोड हो रहा है...', 'Failed to load live board data': 'लाइव बोर्ड लोड नहीं हुआ',
  'No active machines found': 'कोई चालू मशीन नहीं', 'No active task': 'कोई चालू काम नहीं', 'Operator: {name}': 'ऑपरेटर: {name}',
  'Today:': 'आज:', '{n} OK': '{n} OK', '{n} Rejected': '{n} रिजेक्ट', '{done} / {planned} pcs': '{done} / {planned} पीस',
  '({n} rej)': '({n} रिजेक्ट)', 'In process:': 'चालू पीस:',
  'Running, but still marked breakdown.': 'चालू है, पर अभी भी ब्रेकडाउन दिख रहा है।',
  'Ticket {no} is still open — close it if the machine is fixed.': 'टिकट {no} अभी खुला है — मशीन ठीक हो गई हो तो बंद करें।',
  'No open ticket — check the machine and set its status.': 'कोई खुला टिकट नहीं — मशीन जांचकर स्थिति तय करें।',
  'Running, but a breakdown ticket is still open': 'चालू है, पर ब्रेकडाउन टिकट अभी खुला है',
  'Machine not reporting': 'मशीन जानकारी नहीं भेज रही', 'last heard {time}': 'आखिरी बार {time} पर', 'never connected': 'कभी नहीं जुड़ी',
  'Reported by the machine': 'मशीन द्वारा भेजा', 'Part counter of the controller': 'कंट्रोलर का पार्ट काउंटर',
  "Waiting for the operator's reason": 'ऑपरेटर के कारण का इंतज़ार', 'Stopped': 'बंद', 'Alarm': 'अलार्म', 'Switched off': 'स्विच ऑफ़',

  // ── Work orders ──
  'New WO': 'नया WO', 'Open board': 'बोर्ड खोलें', 'All': 'सभी', 'In progress': 'चल रहा है', 'On hold': 'होल्ड पर',
  'Loading work orders...': 'वर्क ऑर्डर लोड हो रहे हैं...', 'Search work orders': 'वर्क ऑर्डर खोजें',
  'Search WO no., item code or name…': 'WO नं., आइटम कोड या नाम खोजें…', 'Could not release the work order': 'वर्क ऑर्डर रिलीज़ नहीं हुआ',
  'Due This Week': 'इस हफ़्ते बाकी', 'Total Open': 'कुल खुले',

  // ── Job cards ──
  'Live overview of every operation on the shop floor.': 'शॉप फ़्लोर के हर ऑपरेशन का लाइव सार।',
  'Item': 'आइटम', 'Machine': 'मशीन', 'Operation': 'ऑपरेशन', 'Operator': 'ऑपरेटर', 'Progress': 'प्रगति', 'Status': 'स्थिति',
  'No machine assigned': 'कोई मशीन नहीं सौंपी', 'Filter by status': 'स्थिति अनुसार', 'Loading job cards...': 'जॉब कार्ड लोड हो रहे हैं...',
  'Running now': 'अभी चालू', 'Up next': 'इसके बाद',

  // ── Machine queues ──
  'Machine queues': 'मशीन कतार', 'Open work order board': 'वर्क ऑर्डर बोर्ड खोलें', 'Unassigned': 'नहीं सौंपा',
  'Loading machine queues...': 'मशीन कतार लोड हो रही है...', 'Move up': 'ऊपर करें', 'Move down': 'नीचे करें',
  'Could not change the order': 'क्रम नहीं बदला जा सका',

  // ── Stock ──
  'Material lots': 'मटीरियल लॉट', 'What is on the shelf: materials, items and material lots': 'शेल्फ़ पर क्या है: मटीरियल, आइटम और लॉट',
  'Material': 'मटीरियल', 'Type': 'प्रकार', 'Unit': 'इकाई', 'Available Qty': 'उपलब्ध मात्रा', 'Lots': 'लॉट',
  'Total Materials': 'कुल मटीरियल', 'Lot': 'लॉट', 'Lot No.': 'लॉट नं.', 'Location': 'जगह', 'Owner': 'मालिक',
  'Certificate': 'सर्टिफ़िकेट', 'Challan': 'चालान', 'Heat / Supplier Lot': 'हीट / सप्लायर लॉट', 'In production': 'उत्पादन में',
  'Received / Available': 'आया / उपलब्ध', 'GRN': 'GRN', 'Expiry': 'समाप्ति', 'All owners': 'सभी मालिक', "Customers'": 'ग्राहकों का',
  'Cancel': 'रद्द करें', 'Save': 'सेव करें', 'Correct': 'सुधारें', 'Issue to work order': 'वर्क ऑर्डर को जारी करें',
  'Make work order': 'वर्क ऑर्डर बनाएं', 'Adjust Stock': 'स्टॉक सुधारें', 'Adjust qty': 'मात्रा सुधारें',
  'Change Lot Status': 'लॉट स्थिति बदलें', 'Change status': 'स्थिति बदलें', 'Filter by Material': 'मटीरियल अनुसार',
  'All materials': 'सभी मटीरियल', 'Stock corrected': 'स्टॉक सुधारा', 'Not corrected': 'सुधार नहीं हुआ', 'Could not issue': 'जारी नहीं हुआ',
  'Stock adjusted': 'स्टॉक सुधारा', 'Lot status updated': 'लॉट स्थिति बदली', 'Error': 'त्रुटि',

  // ── Material requests ──
  'From lot': 'लॉट से', 'Quantity to issue': 'जारी मात्रा', 'Reject': 'रिजेक्ट करें', 'Asked': 'मांगा', 'By': 'द्वारा',
  'In stock': 'स्टॉक में', 'Job': 'जॉब', 'Reason': 'कारण', 'Loading requests...': 'मांगें लोड हो रही हैं...',
  'Not enough stock for the full quantity': 'पूरी मात्रा के लिए स्टॉक नहीं है', 'Could not reject': 'रिजेक्ट नहीं हुआ',
  'Request no, material, WO, operator…': 'मांग नं., मटीरियल, WO, ऑपरेटर…',

  // ── Issuance ──
  'Material Issuance': 'मटीरियल जारी', 'Issue materials from stock to job cards; track returns': 'स्टॉक से जॉब कार्ड को मटीरियल दें; वापसी दर्ज करें',
  'Issue No.': 'जारी नं.', 'Issued At': 'जारी समय', 'Job Card / WO': 'जॉब कार्ड / WO', 'Qty Issued': 'जारी मात्रा',
  'Issue Material to Job Card': 'जॉब कार्ड को मटीरियल जारी', 'Return Material to Stock': 'मटीरियल स्टॉक में वापस',
  'Material issued successfully': 'मटीरियल जारी हुआ', 'Material returned to stock': 'मटीरियल स्टॉक में वापस आया',

  // ── Ledger ──
  'Every stock movement: materials and items': 'स्टॉक की हर हलचल: मटीरियल और आइटम', 'Date / Time': 'तारीख / समय',
  'Qty': 'मात्रा', 'Reference': 'रेफ़रेंस', 'Notes': 'नोट', 'Balance After': 'बाद का बैलेंस', 'Balance after': 'बाद का बैलेंस',
  'When': 'कब', 'Done by': 'किसने', 'All items': 'सभी आइटम',

  // ── Item inward ──
  'Items received on a challan, from vendors and customers': 'चालान पर आए आइटम, वेंडर और ग्राहकों से',
  'Receive Items': 'आइटम जमा करें', 'Receipt': 'प्राप्ति', 'From': 'किससे', 'Lines': 'लाइन', 'Name': 'नाम',
  'Accepted qty': 'स्वीकृत मात्रा', 'Vendor': 'वेंडर', 'View': 'देखें',

  // ── Screens (second pass) ──
  'Plan and follow production: open a work order to see its operations, tasks and pieces': 'उत्पादन की योजना और निगरानी: ऑपरेशन, टास्क और पीस देखने के लिए वर्क ऑर्डर खोलें',
  'For stock': 'स्टॉक के लिए',
  'Plan machines': 'मशीन तय करें',
  'Change machine(s)': 'मशीन बदलें',
  'Board': 'बोर्ड',
  'Table': 'टेबल',
  'Nothing completed yet.': 'अभी कुछ पूरा नहीं हुआ।',
  "What runs next on every machine. Reorder a queue, or move a task to another machine. Operators pick their next job from the machine's queue.": 'हर मशीन पर आगे क्या चलेगा। कतार का क्रम बदलें या टास्क दूसरी मशीन पर भेजें। ऑपरेटर मशीन की कतार से अगला काम लेते हैं।',
  'All machine types': 'सभी मशीन प्रकार',
  'Hide machines with an empty queue': 'खाली कतार वाली मशीनें छिपाएं',
  'Open tasks without a machine — most urgent first': 'बिना मशीन के खुले टास्क — सबसे ज़रूरी पहले',
  'Return Material': 'मटीरियल वापस',
  'Issue Material': 'मटीरियल जारी करें',
  'Material the shop floor asked for — issue it (stock is deducted) or reject it with a reason.': 'शॉप फ़्लोर ने जो मटीरियल मांगा — जारी करें (स्टॉक घटेगा) या कारण के साथ रिजेक्ट करें।',
  'No pending requests': 'कोई बाकी मांग नहीं',
  'Nothing here': 'यहां कुछ नहीं',
  'When an operator asks for material from the shop floor, it shows up here.': 'जब ऑपरेटर शॉप फ़्लोर से मटीरियल मांगेगा, वह यहां दिखेगा।',
  'No requests match.': 'कोई मांग मेल नहीं खाती।',
  'Search materials master…': 'मटीरियल मास्टर में खोजें…',
  'Search materials...': 'मटीरियल खोजें...',

  // ── Board badges and machine types ──
  'Not assigned': 'नहीं सौंपा',
  'Done': 'हो गया',
  'Unknown': 'अज्ञात',
  'First-off pending': 'फर्स्ट-ऑफ बाकी',
  'First-off requested': 'फर्स्ट-ऑफ मांगा',
  'First-off approved': 'फर्स्ट-ऑफ मंज़ूर',
  'First-off rejected': 'फर्स्ट-ऑफ रिजेक्ट',
  'First-off overridden': 'फर्स्ट-ऑफ ओवरराइड',
  'First-off reused': 'फर्स्ट-ऑफ दोबारा इस्तेमाल',
  'First-off not required': 'फर्स्ट-ऑफ ज़रूरी नहीं',
  'Lathe': 'लेथ',
  'Drilling': 'ड्रिलिंग',
  'Inspection': 'निरीक्षण',
  'Milling': 'मिलिंग',
  'Grinding': 'ग्राइंडिंग',
  'Turning Center': 'टर्निंग सेंटर',
  'started {time}': '{time} पर शुरू',

  // ── Task cards ──
  'Outsourced': 'बाहर से करवाया',
  'No vendor yet': 'अभी वेंडर नहीं',
  'In-house': 'इन-हाउस',
  'no machine': 'बिना मशीन',
  'Any operator takes it': 'कोई भी ऑपरेटर ले सकता है',
  'Any operator at the machine': 'मशीन पर कोई भी ऑपरेटर',
  'Due {date}': '{date} तक',
  'overdue': 'समय निकल गया',
  'ready': 'तैयार',
  'done': 'हो गए',
  'rej': 'रिजेक्ट',
  '{n} pcs': '{n} पीस',
  '{n} in process': '{n} चालू',
  '{n} waiting for previous op': '{n} पिछले ऑपरेशन के इंतज़ार में',
  '{n} at vendor': '{n} वेंडर के पास',
  '{n} rework': '{n} रीवर्क',
  'Queue empty — assign a task from Unassigned.': 'कतार खाली — "नहीं सौंपा" से टास्क सौंपें।',
}
