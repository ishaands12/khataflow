// Offline understanding engine: real merchant phrasing, with no API key.
const assert = require('node:assert/strict');
const P = require('../parser.js');
const today = '2026-11-29'; // a Sunday
const customers = [{id:1,name:'Ramesh Sharma'},{id:2,name:'Meena Gupta'},{id:3,name:'Suresh Kumar'},{id:4,name:'Neha Demo Retail'},{id:5,name:'Ramesh Kumar'}];
const stock = [{id:1,name:'Demo Rice',unit:'bags'},{id:2,name:'Demo Sugar',unit:'kg'},{id:3,name:'Demo Tea',unit:'boxes'},{id:4,name:'Demo Oil',unit:'bottles'}];
const parse = (text, extra={}) => P.parse(text, {customers, stock, today, ...extra});
const rs = r => r * 100;
let n = 0;
function check(text, expected, extra) {
  const r = parse(text, extra);
  for (const [key, want] of Object.entries(expected)) {
    const got = key === 'customer' ? (r.customer.match ? r.customer.match.name : r.customer.spoken)
      : key === 'isNew' ? r.customer.isNew
      : key === 'candidates' ? r.customer.candidates.length
      : key === 'items' ? r.items.map(i => `${i.quantity}:${i.stock_id}`).join(',')
      : key === 'issue' ? r.issues.includes(want) && want
      : r[key];
    assert.deepEqual(got, want, `${JSON.stringify(text)} → ${key}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
  n++;
}

// Amounts: digits, Indian grouping, Hindi/Hinglish/English number words, multipliers, fractions.
assert.deepEqual(P.amounts('12,500 aur 1,25,000 aur ₹5000/-'), [12500, 125000, 5000]);
assert.deepEqual(P.amounts('15 hazaar'), [15000]);
assert.deepEqual(P.amounts('sadhe barah hazaar'), [12500]);
assert.deepEqual(P.amounts('साढ़े बारह हज़ार'), [12500]);
assert.deepEqual(P.amounts('बारह हजार पाँच सौ'), [12500]);
assert.deepEqual(P.amounts('dedh lakh'), [150000]);
assert.deepEqual(P.amounts('dhai hazaar'), [2500]);
assert.deepEqual(P.amounts('sava lakh'), [125000]);
assert.deepEqual(P.amounts('paune do sau'), [175]);
assert.deepEqual(P.amounts('1 lakh 20 hazaar'), [120000]);
assert.deepEqual(P.amounts('2.5k'), [2500]);
assert.deepEqual(P.amounts('twelve thousand five hundred'), [12500]);
assert.deepEqual(P.amounts('twenty five thousand'), [25000]);
assert.deepEqual(P.amounts('१२५०० रुपये'), [12500]);
assert.deepEqual(P.amounts('ek baat, do log'), [], 'bare number words are not money');
assert.deepEqual(P.amounts('9876543210 pe call karo'), [], 'phone numbers are not money');

// Sales.
check('Ramesh Sharma ko 12500 ka maal diya', {intent:'sale', customer:'Ramesh Sharma', sale_paise:rs(12500), paid_paise:0, paid_assumed:true});
check('Ramesh Sharma ko 15 hazaar ka maal diya', {sale_paise:rs(15000)});
check('रमेश शर्मा को आठ हजार का माल दिया', {intent:'sale', customer:'Ramesh Sharma', sale_paise:rs(8000)});
check('Meena ko 12,500 ka maal diya, 5,000 aa gaye', {customer:'Meena Gupta', sale_paise:rs(12500), paid_paise:rs(5000), paid_assumed:false});
check('Meena ko 12500 ka maal diya 5000 aaye', {sale_paise:rs(12500), paid_paise:rs(5000)}); // no punctuation (browser speech)
check('Meena ko 8000 ka saman diya, 3000 cash mila', {sale_paise:rs(8000), paid_paise:rs(3000)});
check('Sold goods worth 3000 to Meena', {intent:'sale', customer:'Meena Gupta', sale_paise:rs(3000)});
check('Meena ko 12500 ka maal diya, 2000 cash aur 3000 UPI aaye', {paid_paise:rs(5000)});
check('Meena ko 5000 ka maal cash mein diya', {paid_paise:rs(5000), paid_full:true});
check('Meena ko 2.5k ka saman diya, poora payment ho gaya', {sale_paise:rs(2500), paid_paise:rs(2500)});
check('Suresh ko paune do lakh ka maal diya aadha cash', {sale_paise:rs(175000), paid_paise:rs(87500)});
check('Vikas ko dedh lakh ka maal udhaar diya', {intent:'sale', customer:'Vikas', isNew:true, sale_paise:rs(150000), paid_paise:0, paid_assumed:false});
check('Meena ko 12500 ka maal diya, payment aaya', {sale_paise:rs(12500), paid_paise:null, issue:'paid_amount_missing'});
check('Neha ko 1 lakh 20 hazaar ka maal diya, 10 din mein payment karegi', {sale_paise:rs(120000), paid_paise:0, due_date:'2026-12-09'});

// Baaki: derive or cross-check.
check('Meena ko 12500 ka maal diya 5000 aaye 7500 baaki', {balance_paise:rs(7500), issues:[]});
check('Meena ko 12500 ka maal diya 5000 aaye 8000 baaki', {issue:'balance_mismatch'});
check('Meena ko 12500 ka maal diya, baaki 7500', {paid_paise:rs(5000)});

// Payments, and money going the other way.
check('Meena ki 5000 payment aa gayi', {intent:'payment', customer:'Meena Gupta', paid_paise:rs(5000)});
check('meena ne 5000 ki payment kardi', {intent:'payment', paid_paise:rs(5000)});
check('Meena ne paanch hazaar bheje', {intent:'payment', paid_paise:rs(5000)});
check('मीना ने 2000 रुपये दिए', {intent:'payment', customer:'Meena Gupta', paid_paise:rs(2000)});
check('Received 2000 from Meena', {intent:'payment', customer:'Meena Gupta', paid_paise:rs(2000)});
check('Meena paid 2000 via UPI', {intent:'payment', paid_paise:rs(2000)});
check('Meena se 1500 liye', {intent:'payment', paid_paise:rs(1500)});
check('Sharma ji ne 3000 diye', {intent:'payment', customer:'Ramesh Sharma'});
check('Meena ki payment aayi', {intent:'payment', paid_paise:null, issue:'paid_amount_missing'});
check('Meena ko 5000 payment kar di', {intent:'outgoing'});
check('दुकान का किराया 15000 दिया', {intent:'outgoing'});
check('Unhone 2000 aur bheje', {intent:'payment', customer:'Meena Gupta', paid_paise:rs(2000)}, {lastCustomer:{id:2,name:'Meena Gupta'}});

// Questions.
check('Suresh ka kya balance hai?', {intent:'balance', customer:'Suresh Kumar'});
check('Neha ji ka kitna baaki hai?', {intent:'balance', customer:'Neha Demo Retail'});
check('Aaj kitna collection hua?', {intent:'today'});

// Names: ambiguity, new people, Devanagari, and no false matches.
check('Ramesh ko 4000 ka maal diya', {customer:'Ramesh', candidates:2});
check('Ramesh Jain ko 4000 ka maal diya', {customer:'Ramesh Jain', isNew:true});
check('Nahi yaar, Meena ko 3000 ka maal diya', {customer:'Meena Gupta'}); // "nahi" must not match "Neha"

// Items and stock.
check('Meena ko 2 bori chawal diye 4000 ke', {intent:'sale', sale_paise:rs(4000), items:'2:1'});
check('Suresh ko 3 peti chai aur 5 kg cheeni di, 2400 ka', {items:'3:3,5:2', sale_paise:rs(2400)});

// Dates.
check('Meena ko 5000 ka maal diya, baaki Tuesday tak', {due_date:'2026-12-01'});
check('Meena ko 12 hazaar ka maal diya 5 tarikh tak de dega', {due_date:'2026-12-05'});
check('Meena ko 3000 ka maal diya, paise agle hafte degi', {due_date:'2026-12-06', paid_paise:0});
check('Kal Meena ko 6000 ka maal diya tha', {occurred_on:'2026-11-28'});
check('Meena ko 4000 ka maal diya 3 din pehle', {occurred_on:'2026-11-26'});
check('Parso Meena ne 4000 diye the', {intent:'payment', occurred_on:'2026-11-27'});

// Safety: never guess.
check('Mujhe yaad nahi payment 5000 thi ya 15000', {intent:'unknown', issue:'conflicting_amounts'});
check('रमेश को -5000 का माल दिया', {issue:'invalid_amount', sale_paise:null});
check('Meena ko 5000.123 ka maal diya', {issue:'invalid_amount', sale_paise:null});

// Gujarati, Bengali and Tamil: native digits, case endings on names, regional verbs.
check('রমেশ শর্মাকে 15000 টাকার মাল দিলাম, 5000 টাকা পেলাম, বাকি শুক্রবার পর্যন্ত', {intent:'sale', customer:'Ramesh Sharma', sale_paise:rs(15000), paid_paise:rs(5000), due_date:'2026-12-04'});
check('মীনাকে ১২,৫০০ টাকার মাল দিলাম', {intent:'sale', customer:'Meena Gupta', sale_paise:rs(12500), paid_assumed:true});
check('মীনা 2,000 টাকা পাঠিয়েছে', {intent:'payment', customer:'Meena Gupta', paid_paise:rs(2000)});
check('মীনার কত বাকি?', {intent:'balance', customer:'Meena Gupta'});
check('বিকাশকে দেড় লাখ টাকার মাল বাকিতে দিলাম', {intent:'sale', isNew:true, sale_paise:rs(150000), paid_paise:0});
check('সুরেশকে 3 প্যাকেট চা দিলাম, 900 টাকার, পুরো ক্যাশ', {items:'3:3', sale_paise:rs(900), paid_paise:rs(900)});
check('મીનાબેનને 15,000નો માલ આપ્યો, 5,000 આવ્યા, બાકી શુક્રવાર સુધી', {intent:'sale', customer:'Meena Gupta', sale_paise:rs(15000), paid_paise:rs(5000), due_date:'2026-12-04'});
check('મીનાએ 2,000 મોકલ્યા', {intent:'payment', customer:'Meena Gupta', paid_paise:rs(2000)});
check('સુરેશનું કેટલું બાકી છે?', {intent:'balance', customer:'Suresh Kumar'});
check('મીનાને ૧૨,૫૦૦નો માલ આપ્યો, ૫,૦૦૦ આવ્યા', {sale_paise:rs(12500), paid_paise:rs(5000)});
check('સુરેશને 5 કિલો ખાંડ આપી, 300 રૂપિયાની', {items:'5:2', sale_paise:rs(300)});
check('મીનાને દોઢ લાખનો માલ ઉધાર આપ્યો', {sale_paise:rs(150000), paid_paise:0});
check('மீனாவுக்கு 15,000 ரூபாய் சரக்கு கொடுத்தேன், 5,000 ரூபாய் வந்தது, பாக்கி வெள்ளிக்கிழமை வரை', {intent:'sale', customer:'Meena Gupta', sale_paise:rs(15000), paid_paise:rs(5000), due_date:'2026-12-04'});
check('மீனா 2,000 ரூபாய் அனுப்பினார்', {intent:'payment', customer:'Meena Gupta', paid_paise:rs(2000)});
check('சுரேஷ் பாக்கி எவ்வளவு?', {intent:'balance', customer:'Suresh Kumar'});
check('சுரேஷுக்கு 2 மூட்டை அரிசி கொடுத்தேன், 4000 ரூபாய்க்கு', {items:'2:1', sale_paise:rs(4000)});
check('மீனாவுக்கு 5000 ரூபாய் கொடுத்தேன்', {intent:'outgoing'});
for (const yes of ['হ্যাঁ', 'હા', 'ஆமாம்']) assert.ok(P.isAffirmative(yes), yes);
for (const no of ['বাতিল', 'રદ કરો', 'ரத்து']) assert.ok(P.isCancel(no), no);
assert.equal(P.nameKey('ரமேஷ்'), P.nameKey('Ramesh'));
assert.equal(P.nameKey('রমেশ'), P.nameKey('रमेश'));

// Confirmations, as Wispr Flow writes them (capitalised, punctuated).
for (const yes of ['Haan.', 'haan ji', 'Yes, save it.', 'Theek hai', 'हाँ', 'Save kar do.']) assert.ok(P.isAffirmative(yes), yes);
for (const no of ['Cancel.', 'nahi', 'Rehne do', 'रद्द करो']) assert.ok(P.isCancel(no), no);
assert.ok(!P.isAffirmative('haan 6000 aaye'), 'a correction is not a bare yes');

console.log(`Offline engine: ${n} utterances and ${16 + 10} amount/confirmation checks passed.`);
