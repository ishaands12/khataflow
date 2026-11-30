/*
 * KhataFlow offline understanding engine.
 *
 * Turns a spoken (or Wispr Flow–dictated) Hindi / Hinglish / English shop
 * sentence into a reviewable transaction draft, with no network and no API key.
 *
 *   "Ramesh bhai ko 15 hazaar ka maal diya, 5000 aa gaye, baaki Tuesday tak"
 *     → sale ₹15,000 · received ₹5,000 · due next Tuesday · customer Ramesh …
 *
 * Pipeline: normalise → tokenise → read number phrases (digits, Hindi/English
 * number words, hazaar/lakh/crore, sadhe/dedh/dhai/sava/paune) → classify each
 * phrase (money, quantity, date, duration) → assign a role to every money
 * amount from the words around it → decide intent → resolve the customer
 * (transliteration-aware, so रमेश ≈ Ramesh) → extract items and dates.
 *
 * It never guesses: conflicting or unattributable amounts are left blank and
 * reported in `issues`, and every value carries the words it came from in
 * `evidence`, so the merchant can always see why a field was filled.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.KhataParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------------------------------------------------------------- text ---
  const DEV_DIGITS = '०१२३४५६७८९';
  function normalise(text) {
    return String(text == null ? '' : text)
      .normalize('NFC')
      // Devanagari, Bengali, Gujarati and Tamil digits → 0-9 (the Indic blocks share one layout)
      .replace(/[०-९০-৯૦-૯௦-௯]/g, d => String((d.codePointAt(0) - 0x966) & 0x7F))
      .replace(/[़়઼]/g, '')          // nukta: ज़→ज, ড়→ড, য়→য
      .replace(/[ँঁઁ]/g, ch => String.fromCodePoint(ch.codePointAt(0) + 1)) // chandrabindu → anusvara
      .replace(/[‘’“”]/g, "'")
      .replace(/ /g, ' ')
      .toLowerCase();
  }
  const words = list => list.trim().split(/\s+/).map(normalise);
  const setOf = list => new Set(words(list));

  // ------------------------------------------------------------- lexicon ---
  // [value, Devanagari spellings, romanised spellings]
  const HINDI_NUMBERS = [
    [1, 'एक', 'ek'], [2, 'दो', 'do doh'], [3, 'तीन', 'teen tin'], [4, 'चार', 'char chaar'],
    [5, 'पांच पाच', 'paanch panch paach panc'], [6, 'छह छः छे छै', 'chhe chhah chah che cheh chhai chheh chhey'],
    [7, 'सात', 'saat sat'], [8, 'आठ', 'aath aat ath'], [9, 'नौ', 'nau nao'], [10, 'दस', 'das dus'],
    [11, 'ग्यारह', 'gyarah gyara gyaarah gyaara'], [12, 'बारह', 'barah bara baarah baara barha'],
    [13, 'तेरह', 'terah tera tehra'], [14, 'चौदह', 'chaudah chauda chodah choda'],
    [15, 'पंद्रह पन्द्रह', 'pandrah pandra pandhra pandhrah pandara'], [16, 'सोलह', 'solah sola'],
    [17, 'सत्रह', 'satrah satra sattrah sattra'], [18, 'अठारह', 'atharah athara attharah atthara athaara'],
    [19, 'उन्नीस', 'unnis unnees unis unees'], [20, 'बीस', 'bees bis'],
    [21, 'इक्कीस', 'ikkis ikkees'], [22, 'बाईस', 'bais baees baais'], [23, 'तेईस', 'teis teyis'],
    [24, 'चौबीस', 'chaubis chaubees chobis'], [25, 'पच्चीस', 'pachchis pachis pachees pacchis pachchees'],
    [26, 'छब्बीस', 'chhabbis chabbis chhabbees'], [27, 'सत्ताईस', 'sattais sattaees'],
    [28, 'अट्ठाईस', 'atthais athais atthaees'], [29, 'उनतीस', 'untis untees'], [30, 'तीस', 'tees tis'],
    [31, 'इकतीस इकत्तीस', 'ikattis iktees ikattees'], [32, 'बत्तीस', 'battis battees'],
    [33, 'तैंतीस', 'taintis taintees tetis'], [34, 'चौंतीस', 'chauntis chontis chautees'],
    [35, 'पैंतीस', 'paintis paintees pentis'], [36, 'छत्तीस', 'chhattis chattis chhattees'],
    [37, 'सैंतीस', 'saintis saintees'], [38, 'अड़तीस', 'adtis artis adtees'],
    [39, 'उनतालीस', 'untalis untalees'], [40, 'चालीस', 'chalis chaalis chalees chaalees'],
    [41, 'इकतालीस', 'iktalis iktalees'], [42, 'बयालीस', 'bayalis bayalees byalis'],
    [43, 'तैंतालीस', 'taintalis tetalis'], [44, 'चवालीस चौवालीस', 'chavalis chauvalis chawalis'],
    [45, 'पैंतालीस', 'paintalis paintalees pentalis'], [46, 'छियालीस', 'chhiyalis chiyalis'],
    [47, 'सैंतालीस', 'saintalis sentalis'], [48, 'अड़तालीस', 'adtalis artalis'],
    [49, 'उनचास', 'unchas unchaas'], [50, 'पचास', 'pachas pachaas'],
    [51, 'इक्यावन', 'ikyavan ikyawan ekyavan'], [52, 'बावन', 'bavan bawan baavan'],
    [53, 'तिरपन तिरेपन', 'tirpan tirepan'], [54, 'चौवन', 'chauvan chauwan chovan'], [55, 'पचपन', 'pachpan'],
    [56, 'छप्पन', 'chhappan chappan'], [57, 'सत्तावन', 'sattavan sattawan'], [58, 'अट्ठावन', 'atthavan atthawan'],
    [59, 'उनसठ', 'unsath unsaath'], [60, 'साठ', 'saath sath'], [61, 'इकसठ', 'iksath'],
    [62, 'बासठ', 'basath baasath'], [63, 'तिरसठ', 'tirsath tiresath'], [64, 'चौंसठ', 'chaunsath chausath'],
    [65, 'पैंसठ', 'painsath pensath'], [66, 'छियासठ', 'chhiyasath chiyasath'], [67, 'सड़सठ', 'sadsath sarsath'],
    [68, 'अड़सठ', 'adsath arsath'], [69, 'उनहत्तर', 'unhattar'], [70, 'सत्तर', 'sattar'],
    [71, 'इकहत्तर', 'ikhattar ikahattar'], [72, 'बहत्तर', 'bahattar behattar'], [73, 'तिहत्तर', 'tihattar'],
    [74, 'चौहत्तर', 'chauhattar'], [75, 'पचहत्तर', 'pachhattar pachattar pachahattar'],
    [76, 'छिहत्तर', 'chhihattar chihattar'], [77, 'सतहत्तर', 'sathattar satattar'],
    [78, 'अठहत्तर', 'athattar athhattar'], [79, 'उन्यासी उनासी', 'unasi unyasi unaasi'],
    [80, 'अस्सी', 'assi assee'], [81, 'इक्यासी', 'ikyasi ikyaasi'], [82, 'बयासी', 'bayasi byasi'],
    [83, 'तिरासी', 'tirasi'], [84, 'चौरासी', 'chaurasi'], [85, 'पचासी', 'pachasi pachaasi'],
    [86, 'छियासी', 'chhiyasi chiyasi'], [87, 'सत्तासी', 'sattasi'], [88, 'अट्ठासी', 'atthasi'],
    [89, 'नवासी', 'navasi nawasi'], [90, 'नब्बे', 'nabbe nabbey'],
    [91, 'इक्यानबे इक्यानवे', 'ikyanve ikyaanve'], [92, 'बानबे बानवे', 'banve baanve'],
    [93, 'तिरानबे तिरानवे', 'tiranve'], [94, 'चौरानबे चौरानवे', 'chauranve'],
    [95, 'पंचानबे पंचानवे पचानवे', 'pachanve panchanve pachaanve'], [96, 'छियानबे छियानवे', 'chhiyanve chiyanve'],
    [97, 'सत्तानबे सत्तानवे', 'sattanve'], [98, 'अट्ठानबे अट्ठानवे', 'atthanve'],
    [99, 'निन्यानबे निन्यानवे', 'ninyanve ninyaanve']
  ];
  const ENGLISH_NUMBERS = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
    eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60,
    seventy: 70, eighty: 80, ninety: 90
  };
  const NUMBER_WORDS = new Map();
  for (const [n, dev, roman] of HINDI_NUMBERS) for (const w of words(dev + ' ' + roman)) NUMBER_WORDS.set(w, n);
  const ENGLISH_WORD = new Set(Object.keys(ENGLISH_NUMBERS));
  for (const [w, n] of Object.entries(ENGLISH_NUMBERS)) NUMBER_WORDS.set(w, n);

  const MULTIPLIERS = new Map();
  for (const w of words('सौ sau so sow hundred hundreds')) MULTIPLIERS.set(w, 100);
  for (const w of words('हजार hazaar hazar hajar hajaar hazzar hazaar hjar hzr thousand thousands k')) MULTIPLIERS.set(w, 1e3);
  for (const w of words('लाख lakh lac lakhs lacs laakh')) MULTIPLIERS.set(w, 1e5);
  for (const w of words('million millions')) MULTIPLIERS.set(w, 1e6);
  for (const w of words('करोड़ crore crores cr karod karor karore')) MULTIPLIERS.set(w, 1e7);

  // sadhe 12 hazaar = 12,500 · dedh lakh = 1,50,000 · paune do sau = 175
  const FRACTIONS = new Map();
  for (const w of words('साढ़े sadhe saadhe sade saade sarhe sadhe saadey sadey')) FRACTIONS.set(w, { add: 0.5 });
  for (const w of words('सवा sava sawa savva')) FRACTIONS.set(w, { add: 0.25 });
  for (const w of words('पौने paune pone paone pauney')) FRACTIONS.set(w, { add: -0.25 });
  for (const w of words('डेढ़ dedh derh dedd')) FRACTIONS.set(w, { value: 1.5 });
  for (const w of words('ढाई dhai dhaai adhai adhaai arhai')) FRACTIONS.set(w, { value: 2.5 });

  const CURRENCY = setOf('₹ rs rupaye rupaiye rupay rupees rupee rupya rupiya rupaya rupye inr रुपये रुपए रुपया रूपये रूपए रु');

  const UNIT_FAMILY = new Map();
  const unit = (family, list) => { for (const w of words(list)) UNIT_FAMILY.set(w, family); };
  unit('bag', 'bori boriyan boriya bora bore bag bags katta katte sack sacks thaila thaile बोरी बोरियां बोरा बोरे कट्टा कट्टे थैला थैले बैग');
  unit('kg', 'kg kgs kilo kilos kilogram kilograms किलो केजी');
  unit('g', 'gram grams gm gms ग्राम');
  unit('quintal', 'quintal quintals kwintal क्विंटल');
  unit('litre', 'litre liter litres liters ltr ltrs लीटर');
  unit('packet', 'packet packets pkt pkts pack packs पैकेट');
  unit('box', 'box boxes peti petiyan carton cartons dabba dabbe dibba dibbe पेटी डिब्बा डिब्बे कार्टन');
  unit('bottle', 'bottle bottles botal बोतल');
  unit('piece', 'piece pieces pcs pc nag पीस नग');
  unit('dozen', 'dozen darjan दर्जन');
  unit('bundle', 'bundle bundles gaddi गड्डी');
  unit('tin', 'tins canister peepa कनस्तर पीपा');
  unit('roll', 'roll rolls');
  unit('metre', 'meter metre meters metres मीटर');

  // Hindi shop vocabulary → words a stock register is likely to use.
  const ITEM_SYNONYMS = {
    rice: 'chawal chaawal chaval चावल', sugar: 'cheeni chini shakkar shakar चीनी शक्कर',
    tea: 'chai chaay chaye patti चाय पत्ती', oil: 'tel तेल', flour: 'atta aata आटा', atta: 'atta aata आटा',
    dal: 'daal dal दाल', lentils: 'daal dal दाल', salt: 'namak नमक', ghee: 'ghee ghi घी', soap: 'sabun साबुन',
    milk: 'doodh dudh दूध', gram: 'chana चना', besan: 'besan बेसन', maida: 'maida मैदा', semolina: 'sooji suji सूजी',
    chilli: 'mirch mirchi मिर्च', turmeric: 'haldi हल्दी', cumin: 'jeera jira जीरा', coriander: 'dhaniya धनिया',
    jaggery: 'gud gur गुड़', wheat: 'gehun gehu गेहूं', spices: 'masala मसाला', biscuits: 'biscuit biskut बिस्कुट'
  };
  const SYNONYM_INDEX = new Map();
  for (const [english, list] of Object.entries(ITEM_SYNONYMS)) {
    for (const w of words(list)) {
      if (!SYNONYM_INDEX.has(w)) SYNONYM_INDEX.set(w, new Set());
      SYNONYM_INDEX.get(w).add(english);
    }
  }

  const SALE_WORDS = setOf(`maal mal saman samaan saamaan saaman goods items item sauda bill order
    becha beche bechi bech bechaa bika bike biki sold sell sale sales kharida kharide kharidi khareeda bought purchased
    udhaar udhar udhari udhaari credit worth likh likho likhdo chadha chadhao chadhado
    माल सामान सौदा बिल ऑर्डर आर्डर बेचा बेचे बेची बिका बिके खरीदा खरीदे उधार बिक्री लिखो लिख`);
  const CREDIT_WORDS = setOf('udhaar udhar udhari udhaari credit उधार');
  const GIVE_WORDS = setOf('diya diye di de dia diyaa dedi dediya dediye gave given give दिया दिए दिये दी दे');
  const SEND_WORDS = setOf('bheje bheja bheji bhej bhejdiye bhejdiya sent send transfer transferred भेजे भेजा भेजी');
  const RECEIVE_WORDS = setOf(`aaye aaya aayi aai aye aya ayi aa aagaye aagaya aagayi mile mila mili mil milgaye
    received receive recieved got jama deposit deposited chukaya chukaye chukai chuka lautaye lautaya wapas
    आ आए आये आया आई आयी मिले मिला मिली जमा चुकाए चुकाया लौटाए`);
  const TAKE_WORDS = setOf('liye liya li lie लिए लिया ली');
  const MONEY_WORDS = setOf(`payment paisa paise paisay cash nakad naqad nagad amount upi gpay googlepay phonepe paytm
    online neft imps rtgs cheque advance bhugtan पेमेंट पेमेन्ट पैसे पैसा नकद कैश एडवांस भुगतान ऑनलाइन`);
  const PAID_EN = setOf('paid pays pay');
  const BALANCE_WORDS = setOf('baaki baki baqi bakaya bakaaya bacha bache bachi balance remaining pending outstanding due बाकी बकाया बचा बचे बची');
  const FULL_WORDS = setOf('poora pura poore pure poori puri full sab saare sare saara sara entire complete पूरा पूरे पूरी सारे सब');
  const HALF_WORDS = setOf('aadha aadhe aadhi adha adhe adhi half आधा आधे आधी');
  const ERGATIVE_PRONOUNS = setOf('unhone inhone usne isne उन्होंने इन्होंने उसने इसने');
  const EXPENSE_WORDS =setOf('kiraya kiraaya rent salary tankhwah tankha bijli electricity kharcha kharch expense expenses petrol diesel किराया तनख्वाह बिजली खर्चा खर्च');
  const ALTERNATIVE_WORDS = setOf('ya yaa or athva या अथवा');
  const BOUNDARY_WORDS = setOf('aur and lekin but magar phir then tatha plus और लेकिन मगर फिर तथा');
  const BOUNDARY_PUNCT = new Set([',', '.', ';', '!', '?', '।', '|', ':', '—', '–']);
  const PARTICLES = setOf('ko ne se ki ka ke को ने से की का के');
  const HONORIFICS = setOf('bhai bhaiya bhaiyya ji jee sahab saab sahib seth sethji didi behen bhabhi uncle aunty chacha chachaji dada madam sir mr mrs ms shri shree babu bhaisaab bhaisahab भाई भैया जी साहब सेठ दीदी बहन भाभी अंकल आंटी चाचा दादा श्री बाबू');
  const PRONOUNS = setOf(`unka unki unke unhone unse unko inka inki inke inhone inse inko uska uski uske usne usse usko
    iska iski iske isne isse isko wahi vahi same him her they them his उनका उनकी उनके उन्होंने उनसे उनको इनका इनकी इनके
    इन्होंने इनसे इनको उसका उसकी उसके उसने उससे उसको इसका इसकी इसके इसने इससे इसको वही`);
  const FUTURE_WORDS = setOf(`tak until till by denge dega degi dengi dedega dedenge dedegi karega karenge karegi
    aayega aayenge aayegi milega milenge milegi will hoga honge deni dena chukayega chukayenge
    तक देंगे देगा देगी करेगा करेंगे आएगा आएंगे मिलेगा मिलेंगे`);
  const PAST_WORDS = setOf(`diya diye di becha beche liya liye aaye aaya aayi mile mila mili tha thi the gaya gaye gayi hua hui
    kiya kiye bheje bheja sold paid received gave was दिया दिए बेचा लिया आए आया मिले मिला था थी थे गया गए हुआ हुई किया`);
  const AGO_WORDS = setOf('pehle pahle ago back पहले');
  const DATE_WORDS = setOf('tarikh tareekh taarikh tarik date तारीख');
  const DURATION_UNITS = new Map();
  for (const w of words('din dino dinon days day दिन')) DURATION_UNITS.set(w, 1);
  for (const w of words('hafte hafta hafton week weeks हफ्ते हफ्ता हफ्तों')) DURATION_UNITS.set(w, 7);
  for (const w of words('mahine mahina mahino month months महीने महीना')) DURATION_UNITS.set(w, 'month');
  const TIME_WORDS = setOf('baje bje pm am oclock बजे percent pratishat %');
  const WEEKDAYS = new Map();
  const weekday = (i, list) => { for (const w of words(list)) WEEKDAYS.set(w, i); };
  weekday(0, 'sunday sun ravivar raviwar itvaar itwar etvaar रविवार इतवार');
  weekday(1, 'monday mon somvar somwar सोमवार');
  weekday(2, 'tuesday tue tues mangalvar mangalwar mangal मंगलवार मंगल');
  weekday(3, 'wednesday wed budhvar budhwar budh बुधवार');
  weekday(4, 'thursday thu thurs guruvar guruwar veervar brihaspativar गुरुवार बृहस्पतिवार वीरवार');
  weekday(5, 'friday fri shukravar shukrawar shukra शुक्रवार');
  weekday(6, 'saturday sat shanivar shaniwar shani शनिवार');
  WEEKDAYS.delete('sat'); // "sat" is also 7 in Hinglish; only the full forms are safe
  const MONTHS = new Map();
  ['january jan janvari', 'february feb farvari', 'march mar', 'april apr', 'may', 'june jun', 'july jul',
    'august aug agast', 'september sep sept sitambar', 'october oct aktubar', 'november nov navambar', 'december dec disambar']
    .forEach((list, i) => { for (const w of words(list)) MONTHS.set(w, i); });
  const QUESTION_WORDS = setOf('kitna kitne kitni kya how what batao bata dikhao dikha show check kaisa kaise kaunsa कितना कितने कितनी क्या बताओ बता दिखाओ दिखा कैसा');
  const BALANCE_TOPIC = setOf('baaki baki balance pending udhaar udhar dena dene lena lene owe owes outstanding scene hisaab hisab khata bakaya बाकी उधार हिसाब खाता सीन देना लेना बकाया');
  const TODAY_WORDS = setOf('aaj today आज');
  const TODAY_TOPIC = setOf('kitna kitni kitne kya collection collections bikri sale sales kamai galla gallah business dhanda hisaab summary kaisa how कितना कितनी बिक्री कमाई गल्ला हिसाब');
  const YESTERDAY_EN = setOf('yesterday'), TOMORROW_EN = setOf('tomorrow');
  const KAL = setOf('kal कल'), PARSO = setOf('parso parson परसों परसो');
  const NEXT_WORDS = setOf('agle agla agli next aane aanewale अगले अगला अगली');

  const STOP = new Set([...words(`main mai maine mene humne hum mera meri mere aap aapne tum tumne wo woh ye yeh
    aaj kal parso abhi abi phir the a an is was of to from for at in on with mein me par pe tak hai hain tha thi
    ho hua hui gaya gaye gayi kar kari kardi karo karna kiya kiye wala wale wali total customer naya new shop dukaan
    ab bhi bas sirf only just ok okay haan nahi nahin please plz se ne ko ka ki ke liye wapas mujhe humko
    मैं मैंने हम हमने मेरा आप आज कल अभी फिर में पर तक है हैं था थी हो हुआ गया गए कर किया वाला नया दुकान भी बस`),
    ...SALE_WORDS, ...GIVE_WORDS, ...SEND_WORDS, ...RECEIVE_WORDS, ...TAKE_WORDS, ...MONEY_WORDS, ...PAID_EN,
    ...BALANCE_WORDS, ...FULL_WORDS, ...EXPENSE_WORDS, ...ALTERNATIVE_WORDS, ...BOUNDARY_WORDS, ...PARTICLES,
    ...PRONOUNS, ...FUTURE_WORDS, ...PAST_WORDS, ...DATE_WORDS, ...TIME_WORDS, ...QUESTION_WORDS, ...BALANCE_TOPIC,
    ...TODAY_TOPIC, ...CURRENCY, ...NEXT_WORDS, ...YESTERDAY_EN, ...TOMORROW_EN, ...KAL, ...PARSO,
    ...NUMBER_WORDS.keys(), ...MULTIPLIERS.keys(), ...FRACTIONS.keys(), ...UNIT_FAMILY.keys(), ...WEEKDAYS.keys(),
    ...MONTHS.keys(), ...DURATION_UNITS.keys(), ...SYNONYM_INDEX.keys()]);

  // ----------------------------------------------------------- tokeniser ---
  const TOKEN_RE = /₹|\d+(?:,\d{2,3}(?!\d))*(?:\.\d+)?|[\p{L}\p{M}]+|%|[^\s\p{L}\p{M}\d]/gu;
  function tokenise(text) {
    const source = normalise(text).replace(/\brs\./g, 'rs ').replace(/\/-/g, '  ');
    const tokens = [];
    for (const m of source.matchAll(TOKEN_RE)) {
      const raw = m[0];
      const type = raw === '₹' ? 'word' : /^\d/.test(raw) ? 'num' : /[\p{L}\p{M}]/u.test(raw) || raw === '%' ? 'word' : 'punct';
      const token = { n: raw, start: m.index, end: m.index + raw.length, type };
      if (type === 'word') tokens.push(...regional(token)); else tokens.push(token);
    }
    return { tokens, source };
  }

  // ------------------------------------------- Gujarati, Bengali, Tamil -----
  // Regional words are mapped onto the engine's existing vocabulary, so every rule
  // above (roles, direction of money, dates, items) applies to them unchanged.
  // exact: whole-word forms (verb conjugations); prefix: stems that take endings
  // (টাকার, ரூபாய்க்கு); suffix: case endings split off names (রমেশকে → রমেশ + ko).
  const REGIONAL = {
    bn: {
      exact: `দিলাম:diya দিয়েছি:diya দিই:diya দিলাম:diya বেচলাম:becha বিক্রি:becha দিয়েছে:mile দিল:mile দিলেন:mile দিয়েছেন:mile
        পেলাম:mile পেয়েছি:mile পাই:mile এসেছে:aaye এল:aaye এসেছে:aaye এলো:aaye পাঠিয়েছে:mile পাঠাল:mile পাঠালেন:mile পাঠিয়েছেন:mile
        পাঠালাম:bheje নিলাম:liye জমা:jama শো:sau শ:sau কত:kitna কী:kya কি:kya আজ:aaj আজকে:aaj কাল:kal গতকাল:yesterday
        আগামীকাল:tomorrow পরশু:parso পর্যন্ত:tak মধ্যে:tak দেবে:dega দেবেন:dega দেব:dega আর:aur এবং:aur বা:ya অথবা:ya
        না:nahi নেই:nahi হ্যাঁ:haan হাঁ:haan বাতিল:cancel দিন:din মাস:mahine পরের:agle কেজি:kg কিলো:kg বস্তা:bori প্যাকেট:packet
        বোতল:bottle বাক্স:box পিস:piece চাল:chawal চিনি:cheeni চা:chai তেল:tel দেড়:dedh আড়াই:dhai সাড়ে:sadhe সোয়া:sava পৌনে:paune দা:bhai বাবু:bhai ভাই:bhai দিদি:didi কাকু:chacha`,
      prefix: `টাকা:rupaye রুপি:rupaye হাজার:hazaar লাখ:lakh কোটি:crore মাল:maal জিনিস:saman বাকিতে:udhaar ধার:udhaar বাকি:baaki
        পাওনা:baaki পেমেন্ট:payment নগদ:cash ক্যাশ:cash অর্ধেক:aadha পুরো:poora হিসাব:hisaab হিসেব:hisaab সপ্তাহ:hafte
        সোমবার:monday মঙ্গলবার:tuesday বুধবার:wednesday বৃহস্পতিবার:thursday শুক্রবার:friday শনিবার:saturday রবিবার:sunday`,
      suffix: [['থেকে', 'se'], ['কে', 'ko'], ['ের', 'ka'], ['র', 'ka', 'vowel']]
    },
    gu: {
      exact: `આપ્યો:diya આપ્યું:diya આપ્યા:diye આપી:di વેચ્યો:becha વેચ્યું:becha વેચ્યા:becha આવ્યા:aaye આવ્યો:aaye આવી:aaye આવ્યાં:aaye
        મળ્યા:mile મળ્યો:mile મળી:mile મળ્યાં:mile જમા:jama મોકલ્યા:bheje મોકલ્યો:bheje સો:sau કેટલા:kitna કેટલું:kitna કેટલી:kitna
        શું:kya આજે:aaj આજ:aaj કાલે:kal કાલ:kal ગઈકાલે:yesterday આવતીકાલે:tomorrow પરમદિવસે:parso સુધી:tak સુધીમાં:tak આપશે:dega
        આપશું:dega અને:aur અથવા:ya નહીં:nahi નથી:nahi હા:haan હાં:haan બરાબર:haan રદ:cancel દિવસ:din આવતા:agle આવતે:agle
        નો:ka ની:ka નું:ka ના:ka થી:se કિલો:kg થેલી:bori થેલા:bori બોરી:bori પેકેટ:packet બોટલ:bottle પેટી:box પીસ:piece ચોખા:chawal
        ખાંડ:cheeni ચા:chai તેલ:tel દોઢ:dedh અઢી:dhai સાડા:sadhe સવા:sava પોણા:paune ભાઈ:bhai બેન:didi શેઠ:seth કાકા:chacha જી:ji`,
      prefix: `રૂપિયા:rupaye હજાર:hazaar લાખ:lakh કરોડ:crore માલ:maal સામાન:saman ઉધાર:udhaar પૈસા:paise પેમેન્ટ:payment રોકડ:cash
        કેશ:cash અડધ:aadha પૂરા:poora પૂરું:poora બાકી:baaki હિસાબ:hisaab અઠવાડિય:hafte મહિન:mahine
        સોમવાર:monday મંગળવાર:tuesday બુધવાર:wednesday ગુરુવાર:thursday શુક્રવાર:friday શનિવાર:saturday રવિવાર:sunday`,
      suffix: [['ભાઈને', 'ko', '', 'ભાઈ'], ['બેનને', 'ko', '', 'બેન'], ['ને', 'ko'], ['ભાઈએ', 'ne', '', 'ભાઈ'], ['એ', 'ne'], ['ે', 'ne'],
               ['નું', 'ka'], ['નો', 'ka'], ['ની', 'ka'], ['પાસેથી', 'se'], ['થી', 'se']]
    },
    ta: {
      exact: `கொடுத்தேன்:diya கொடுத்தோம்:diya விற்றேன்:becha கொடுத்தார்:mile கொடுத்தான்:mile கொடுத்தாள்:mile கொடுத்தாங்க:mile
        தந்தார்:mile தந்தான்:mile வந்தது:aaye வந்தன:aaye வந்துச்சு:aaye கிடைத்தது:mile கிடைச்சது:mile வாங்கினேன்:liye
        அனுப்பினார்:mile அனுப்பினான்:mile அனுப்பினாள்:mile அனுப்பினேன்:bheje ரூ:rupaye கோடி:crore நூறு:sau பணம்:paisa
        பேமெண்ட்:payment பாதி:aadha பாக்கி:baaki மீதி:baaki எவ்வளவு:kitna என்ன:kya கணக்கு:hisaab இன்று:aaj இன்னிக்கு:aaj
        நேற்று:yesterday நாளை:tomorrow வரை:tak தருவார்:dega கொடுப்பார்:dega தருவான்:dega மற்றும்:aur அல்லது:ya இல்லை:nahi
        ஆமாம்:haan ஆம்:haan சரி:haan ரத்து:cancel வேண்டாம்:cancel நாள்:din நாட்கள்:din அடுத்த:agle கிலோ:kg மூட்டை:bori
        பாக்கெட்:packet பாட்டில்:bottle பெட்டி:box அரிசி:chawal சர்க்கரை:cheeni சீனி:cheeni டீ:chai எண்ணெய்:tel
        அண்ணா:bhai அண்ணன்:bhai சார்:sir அக்கா:didi ஐயா:sir`,
      prefix: `ரூபாய்:rupaye ஆயிர:hazaar லட்ச:lakh சரக்:maal பொருள:saman பொருட்:saman விற்:becha கடன:udhaar ரொக்க:cash கேஷ்:cash
        முழு:poora வார:hafte மாத:mahine திங்கள்:monday செவ்வாய்:tuesday புதன்:wednesday வியாழன்:thursday வெள்ளி:friday
        சனி:saturday ஞாயிறு:sunday`,
      // Longest endings first: மீனாவுக்கு must lose வுக்கு, not just ுக்கு.
      suffix: [['வுக்கு', 'ko'], ['ுக்கு', 'ko', '்'], ['க்கு', 'ko'], ['ிடமிருந்து', 'se', '்'], ['ிடம்', 'se', '்'],
               ['வுடைய', 'ka'], ['வின்', 'ka'], ['ின்', 'ka', '்']]
    }
  };
  for (const table of Object.values(REGIONAL)) {
    const pairs = list => list.trim().split(/\s+/).map(p => p.split(':')).map(([w, c]) => [normalise(w), c]);
    table.exact = new Map(pairs(table.exact));
    table.prefix = pairs(table.prefix).sort((a, b) => b[0].length - a[0].length);
    table.suffix = table.suffix.map(([suf, particle, restore = '', keep = '']) => ({ suf: normalise(suf), particle, restore: normalise(restore), keep: normalise(keep) }));
  }
  const scriptOf = s => /[ঀ-৿]/.test(s) ? 'bn' : /[઀-૿]/.test(s) ? 'gu' : /[஀-௿]/.test(s) ? 'ta' : null;
  const VOWEL_SIGN = /[া-ৌા-ૌா-ௌ]$/;
  function regional(tok) {
    const table = REGIONAL[scriptOf(tok.n)];
    if (!table) return [tok];
    if (table.exact.has(tok.n)) return [{ ...tok, n: table.exact.get(tok.n), text: tok.n }];
    for (const [stem, canon] of table.prefix) if (stem.length >= 2 && tok.n.startsWith(stem)) return [{ ...tok, n: canon, text: tok.n }];
    for (const { suf, particle, restore, keep } of table.suffix) {
      if (!tok.n.endsWith(suf) || tok.n.length - suf.length < 2) continue;
      const base = tok.n.slice(0, tok.n.length - suf.length);
      if (particle === 'ka' && suf.length === 1 && !VOWEL_SIGN.test(base)) continue; // মীনার, not বাজার
      const cut = tok.start + base.length;
      const out = [{ n: base + restore, text: base + restore, start: tok.start, end: cut, type: 'word' }];
      if (keep) out.push({ n: 'bhai', text: keep, start: cut, end: cut, type: 'word' });
      out.push({ n: particle, text: suf, start: cut, end: tok.end, type: 'word' });
      return out;
    }
    return [tok];
  }
  const tokText = (t, source) => t.text || source.slice(t.start, t.end);
  const isBoundary = t => !t || (t.type === 'punct' && BOUNDARY_PUNCT.has(t.n)) || (t.type === 'word' && BOUNDARY_WORDS.has(t.n));

  // ------------------------------------------------------- number phrases --
  function readNumber(tokens, i) {
    let total = 0, group = null, groupStart = -1, groupHasHundred = false, delta = 0;
    let lastMult = Infinity, end = -1, hasDigits = false, hasWords = false, lastWasEnglish = false;
    for (let j = i; j < tokens.length; j++) {
      const t = tokens[j];
      const n = t.n;
      if (t.type === 'num') {
        if (group !== null) break;
        group = Number(n.replace(/,/g, '')) + delta; delta = 0; groupStart = j; end = j; hasDigits = true; lastWasEnglish = false;
        continue;
      }
      if (t.type !== 'word') break;
      if (NUMBER_WORDS.has(n)) {
        const v = NUMBER_WORDS.get(n), english = ENGLISH_WORD.has(n);
        if (group !== null) {
          // only English "twenty five"-style compounds combine
          if (english && lastWasEnglish && group % 100 >= 20 && group % 10 === 0 && v < 10) { group += v; end = j; continue; }
          break;
        }
        group = v + delta; delta = 0; groupStart = j; end = j; hasWords = true; lastWasEnglish = english;
        continue;
      }
      if (FRACTIONS.has(n)) {
        if (group !== null || delta) break;
        const f = FRACTIONS.get(n);
        if ('value' in f) { group = f.value; groupStart = j; end = j; } else { delta = f.add; if (groupStart < 0) groupStart = j; }
        hasWords = true; lastWasEnglish = false;
        continue;
      }
      if (MULTIPLIERS.has(n)) {
        const mult = MULTIPLIERS.get(n);
        if (group === null && !delta) break;
        if (n === 'k' && !(tokens[j - 1] && tokens[j - 1].type === 'num' && tokens[j - 1].end === t.start)) break; // "12k" only
        const base = group !== null ? group : 1 + delta;
        if (mult === 100) {
          if (groupHasHundred) break;
          group = base * 100; groupHasHundred = true; delta = 0; end = j; lastWasEnglish = false;
          continue;
        }
        if (mult >= lastMult) { if (groupStart > i) { end = groupStart - 1; group = null; } break; }
        total += base * mult; group = null; groupHasHundred = false; lastMult = mult; delta = 0; end = j; lastWasEnglish = false;
        continue;
      }
      if (n === 'and' && (group !== null || total) && tokens[j + 1] && ENGLISH_WORD.has(tokens[j + 1].n)) continue;
      break;
    }
    if (end < i) return null;
    const value = total + (group === null ? 0 : group);
    const paise = Math.round(value * 100);
    return {
      value, paise, i, j: end, start: tokens[i].start, end: tokens[end].end,
      hasDigits, hasWords, hasMultiplier: lastMult < Infinity || groupHasHundred,
      invalidPrecision: Math.abs(paise - value * 100) > 1e-6
    };
  }

  function readAllNumbers(tokens) {
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const phrase = readNumber(tokens, i);
      if (!phrase) continue;
      out.push(phrase);
      i = phrase.j;
    }
    return out;
  }

  const nextWord = (tokens, j, skip = 0) => {
    let k = j + 1;
    while (tokens[k] && tokens[k].type === 'punct' && tokens[k].n !== '%') k++;
    return tokens[k + skip];
  };

  function classify(phrase, tokens, stock) {
    const after = tokens[phrase.j + 1];
    const after2 = tokens[phrase.j + 2];
    const before = tokens[phrase.i - 1];
    const currencyNear = (before && CURRENCY.has(before.n)) || (after && CURRENCY.has(after.n));
    if (phrase.hasDigits && !phrase.hasMultiplier && /^\d{10,}$/.test(tokens[phrase.i].n) && !currencyNear) return 'ignore'; // phone number
    if (after && (TIME_WORDS.has(after.n) || after.n === '%')) return 'ignore';
    if (!currencyNear && after && DATE_WORDS.has(after.n)) return 'date';
    if (!currencyNear && after && MONTHS.has(after.n) && phrase.value >= 1 && phrase.value <= 31 && Number.isInteger(phrase.value)) return 'date';
    if (!currencyNear && before && MONTHS.has(before.n) && phrase.value >= 1 && phrase.value <= 31 && Number.isInteger(phrase.value)) return 'date';
    if (!currencyNear && after && DURATION_UNITS.has(after.n)) return 'duration';
    if (currencyNear) return 'money';
    if (after && UNIT_FAMILY.has(after.n) && Number.isInteger(phrase.value) && phrase.value > 0) return 'quantity';
    if (phrase.hasMultiplier) return 'money';
    if (after && Number.isInteger(phrase.value) && phrase.value > 0 && phrase.value < 1000 && stockMatches(after.n, stock).length
        && !(after2 && CURRENCY.has(after2.n))) return 'quantity';
    if (phrase.hasDigits) return 'money';
    return 'ignore'; // bare number words ("ek baat", "do log") are not money
  }

  // ---------------------------------------------------------- names -------
  const DEV_CONSONANTS = {
    'क': 'k', 'ख': 'k', 'ग': 'g', 'घ': 'g', 'ङ': 'n', 'च': 'C', 'छ': 'C', 'ज': 'j', 'झ': 'j', 'ञ': 'n',
    'ट': 't', 'ठ': 't', 'ड': 'd', 'ढ': 'd', 'ण': 'n', 'त': 't', 'थ': 't', 'द': 'd', 'ध': 'd', 'न': 'n',
    'प': 'p', 'फ': 'f', 'ब': 'b', 'भ': 'b', 'म': 'm', 'य': '', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 's',
    'ष': 's', 'स': 's', 'ह': 'h', 'ं': 'n', 'ृ': 'r', 'ऋ': 'r',
    'ऱ': 'r', 'ऩ': 'n', 'ऴ': 'l', 'ळ': 'l' // Tamil ற ன ழ, Gujarati ળ
  };
  // Bengali, Gujarati and Tamil letters sit at the same offsets as Devanagari (ISCII layout).
  const toDevanagari = s => s.replace(/[ঀ-௿]/g, ch => String.fromCodePoint(0x900 + ((ch.codePointAt(0) - 0x900) & 0x7F)));
  /**
   * Script-independent consonant skeleton: "Ramesh", "रमेश", "রমেশ", "રમેશ" and "ரமேஷ்" all → "rms".
   * Voiced/unvoiced pairs are folded (g/k, d/t, b/p/v, ch/s) because Tamil script writes them alike.
   */
  function nameKey(word) {
    let s = normalise(word);
    if (/[ऀ-௿]/.test(s)) {
      s = [...toDevanagari(s)].map(ch => (ch in DEV_CONSONANTS ? DEV_CONSONANTS[ch] : '')).join('');
    } else {
      s = s.replace(/[^a-z]/g, '')
        .replace(/chh|ch/g, 'C').replace(/sh/g, 's').replace(/kh/g, 'k').replace(/gh/g, 'g')
        .replace(/th/g, 't').replace(/dh/g, 'd').replace(/ph/g, 'f').replace(/bh/g, 'b').replace(/jh/g, 'j')
        .replace(/ck/g, 'k').replace(/c/g, 'k').replace(/q/g, 'k').replace(/x/g, 'ks').replace(/z/g, 'j')
        .replace(/w/g, 'v').replace(/m(?=[pb])/g, 'n')
        .replace(/[aeiouy]/g, '');
    }
    return s.replace(/g/g, 'k').replace(/d/g, 't').replace(/[bvf]/g, 'p').replace(/C/g, 's').replace(/(.)\1+/g, '$1');
  }
  function sameName(a, b) {
    const na = normalise(a), nb = normalise(b);
    if (na === nb) return true;
    const ka = nameKey(a), kb = nameKey(b);
    return ka.length >= 2 && ka === kb;
  }
  const nameTokens = name => normalise(name).split(/[^\p{L}\p{M}]+/u).filter(Boolean).filter(w => !HONORIFICS.has(w));

  /**
   * Resolve a spoken name against the khata. A full name must match fully;
   * a single name may match a first name or surname, but only when unique.
   */
  function matchCustomer(mention, customers) {
    const spoken = nameTokens(mention);
    const list = Array.isArray(customers) ? customers : [];
    if (!spoken.length) return { match: null, candidates: [] };
    const full = list.filter(c => {
      const parts = nameTokens(c.name);
      return parts.length === spoken.length && parts.every((p, k) => sameName(p, spoken[k]));
    });
    if (full.length === 1) return { match: full[0], candidates: full, how: 'full name' };
    if (full.length > 1) return { match: null, candidates: full, how: 'full name' };
    if (spoken.length > 1) {
      // "Ramesh Jain" must never become "Ramesh Sharma".
      return { match: null, candidates: [] };
    }
    const first = list.filter(c => { const p = nameTokens(c.name); return p.length && sameName(p[0], spoken[0]); });
    if (first.length === 1) return { match: first[0], candidates: first, how: 'first name' };
    if (first.length > 1) return { match: null, candidates: first, how: 'first name' };
    const last = list.filter(c => { const p = nameTokens(c.name); return p.length > 1 && sameName(p[p.length - 1], spoken[0]); });
    if (last.length === 1) return { match: last[0], candidates: last, how: 'surname' };
    return { match: null, candidates: last, how: last.length ? 'surname' : undefined };
  }

  const nameLike = t => t && t.type === 'word' && !STOP.has(t.n) && !HONORIFICS.has(t.n) && t.n.length >= 2 && t.n !== '₹';
  const display = (raw) => /[ऀ-ॿ]/.test(raw) ? raw : raw.replace(/\b\p{L}/gu, c => c.toUpperCase());

  function findCustomer(tokens, originalText, customers) {
    const list = Array.isArray(customers) ? customers : [];
    const wordsOnly = tokens.map((t, k) => ({ ...t, k })).filter(t => t.type === 'word');
    // 1. Known customers mentioned anywhere (full names first).
    // Skeleton matching is only applied to name-like words, so "nahi" can never become "Neha".
    const tokenIs = (part, tok) => normalise(part) === tok.n || (nameLike(tok) && sameName(part, tok.n));
    let best = null;
    for (const c of list) {
      const parts = nameTokens(c.name);
      if (parts.length < 2) continue;
      for (let w = 0; w + parts.length <= wordsOnly.length; w++) {
        if (parts.every((p, k) => tokenIs(p, wordsOnly[w + k]))) {
          if (!best || parts.length > best.length) best = { length: parts.length, start: wordsOnly[w].k };
          break;
        }
      }
    }
    const mentionAt = (start, len) => tokens.slice(start, start + len).filter(t => t.n !== 'bhai').map(t => tokText(t, originalText)).join(' ');
    // 2. Pattern-based mention: "<Name> ko/ne/se/ki", "to/from <Name>", "<Name> paid".
    let mention = null;
    for (let k = 0; k < tokens.length && !mention; k++) {
      const t = tokens[k];
      if (t.type !== 'word') continue;
      if (PARTICLES.has(t.n)) {
        const parts = [];
        let b = k - 1;
        while (b >= 0 && (nameLike(tokens[b]) || HONORIFICS.has(tokens[b].n)) && parts.length < 4) {
          if (nameLike(tokens[b])) parts.unshift(b);
          b--;
        }
        if (parts.length) mention = { from: parts[0], to: parts[parts.length - 1], particle: t.n };
      } else if (t.n === 'to' || t.n === 'from') {
        const parts = [];
        let f = k + 1;
        while (nameLike(tokens[f]) && parts.length < 3) parts.push(f++);
        if (parts.length) mention = { from: parts[0], to: parts[parts.length - 1], particle: t.n };
      } else if ((PAID_EN.has(t.n) || t.n === 'bought' || t.n === 'gave' || t.n === 'owes') && k > 0) {
        const parts = [];
        let b = k - 1;
        while (b >= 0 && nameLike(tokens[b]) && parts.length < 3) parts.unshift(b--);
        if (parts.length) mention = { from: parts[0], to: parts[parts.length - 1], particle: t.n };
      }
    }
    // 3. No pattern: any single name-like word that is a unique known first name or surname.
    let single = null;
    if (!best && !mention) {
      for (const t of wordsOnly) {
        if (!nameLike(t)) continue;
        const r = matchCustomer(t.n, list);
        if (r.match || r.candidates.length) { single = { start: t.k, length: 1 }; break; }
      }
    }
    if (!best && single) best = single;
    let spoken = null, particle = mention ? mention.particle : null;
    if (best) {
      spoken = mentionAt(best.start, best.length);
      const after = tokens[best.start + best.length], afterHon = HONORIFICS.has(after && after.n) ? tokens[best.start + best.length + 1] : after;
      if (afterHon && afterHon.type === 'word' && PARTICLES.has(afterHon.n)) particle = afterHon.n;
      const before = tokens[best.start - 1];
      if (before && (before.n === 'to' || before.n === 'from')) particle = before.n;
    } else if (mention) {
      spoken = tokens.slice(mention.from, mention.to + 1).filter(nameLike).map(t => tokText(t, originalText)).join(' ');
    }
    if (!spoken) return { spoken: null, match: null, candidates: [], particle };
    const resolved = matchCustomer(spoken, list);
    return { spoken: display(spoken), match: resolved.match, candidates: resolved.candidates, how: resolved.how, particle };
  }

  // ---------------------------------------------------------- stock -------
  function stockMatches(phrase, stock) {
    const spoken = normalise(phrase).split(/[^\p{L}\p{M}]+/u).filter(Boolean);
    if (!spoken.length || !Array.isArray(stock)) return [];
    const expanded = new Set();
    for (const w of spoken) { expanded.add(w); for (const s of SYNONYM_INDEX.get(w) || []) expanded.add(s); }
    const scored = [];
    for (const item of stock) {
      const parts = normalise(item.name).split(/[^\p{L}\p{M}]+/u).filter(w => w && w !== 'demo');
      const hits = parts.filter(p => expanded.has(p) || [...expanded].some(e => e.length > 3 && sameName(e, p))).length;
      if (hits) scored.push({ item, hits, total: parts.length });
    }
    scored.sort((a, b) => b.hits - a.hits || a.total - b.total);
    return scored.filter(s => s.hits === (scored[0] && scored[0].hits)).map(s => s.item);
  }

  function extractItems(tokens, phrases, stock, originalText) {
    const items = [];
    for (const p of phrases) {
      if (p.kind !== 'quantity') continue;
      const unitTok = tokens[p.j + 1];
      const hasUnit = unitTok && UNIT_FAMILY.has(unitTok.n);
      let k = p.j + (hasUnit ? 2 : 1);
      const nameIdx = [];
      const itemWord = tok => tok && tok.type === 'word' && !PARTICLES.has(tok.n) && !CURRENCY.has(tok.n) &&
        (!STOP.has(tok.n) || SYNONYM_INDEX.has(tok.n));
      while (itemWord(tokens[k]) && nameIdx.length < 3) nameIdx.push(k++);
      if (!nameIdx.length) {
        let b = p.i - 1;
        while (b >= 0 && itemWord(tokens[b]) && nameIdx.length < 3) nameIdx.unshift(b--);
      }
      const name = nameIdx.map(x => tokText(tokens[x], originalText)).join(' ');
      const canonical = nameIdx.map(x => tokens[x].n).join(' '); // চা / ચા / டீ → chai, for stock matching
      const matches = canonical ? stockMatches(canonical, stock) : [];
      const match = matches.length === 1 ? matches[0] : null;
      items.push({
        name: name || '', quantity: p.value, unit: hasUnit ? tokText(unitTok, originalText) : (match ? match.unit : ''),
        unit_family: hasUnit ? UNIT_FAMILY.get(unitTok.n) : null, stock_id: match ? match.id : null,
        stock_name: match ? match.name : null, ambiguous: matches.length > 1
      });
    }
    return items;
  }

  // ---------------------------------------------------------- dates -------
  function istToday() {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch (e) { return new Date().toISOString().slice(0, 10); }
  }
  const toDate = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const iso = d => d.toISOString().slice(0, 10);
  const addDays = (base, n) => { const d = toDate(base); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const addMonths = (base, n) => {
    const d = toDate(base), day = d.getUTCDate();
    d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last)); return iso(d);
  };
  const endOfMonth = base => { const d = toDate(base); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))); };

  /** Tense of the clause around token k: nearest future/past marker, forward first. */
  function tenseNear(tokens, k, span = 8) {
    const look = x => {
      const t = tokens[x];
      // "Tuesday se pehle" = before Tuesday (a deadline); "3 din pehle" = 3 days ago.
      if (AGO_WORDS.has(t.n) && tokens[x - 1] && (tokens[x - 1].n === 'se' || tokens[x - 1].n === 'से')) return 'future';
      if (FUTURE_WORDS.has(t.n)) return 'future';
      if (AGO_WORDS.has(t.n) || PAST_WORDS.has(t.n)) return 'past';
      return null;
    };
    for (let x = k + 1; x <= k + span && tokens[x]; x++) {
      if (isBoundary(tokens[x])) break;
      const r = look(x); if (r) return r;
    }
    for (let x = k - 1; x >= k - 6 && x >= 0; x--) {
      if (isBoundary(tokens[x])) break;
      const r = look(x); if (r) return r;
    }
    return null;
  }

  function extractDates(tokens, phrases, today) {
    const found = { due: null, occurred: null, evidence: [], unclear: [] };
    const set = (field, value, words) => { if (!found[field]) { found[field] = value; found.evidence.push({ field, value, words }); } };
    const todayDow = toDate(today).getUTCDay();
    for (let k = 0; k < tokens.length; k++) {
      const t = tokens[k];
      if (t.type !== 'word') continue;
      const tense = tenseNear(tokens, k);
      if (WEEKDAYS.has(t.n)) {
        const target = WEEKDAYS.get(t.n);
        const ahead = ((target - todayDow + 7) % 7) || 7;
        const back = (todayDow - target + 7) % 7;
        if (tense === 'past') set('occurred', addDays(today, -back), t.n);
        else set('due', addDays(today, ahead), t.n);
      } else if (KAL.has(t.n) || PARSO.has(t.n)) {
        const n = KAL.has(t.n) ? 1 : 2;
        if (tense === 'future') set('due', addDays(today, n), t.n);
        else if (tense === 'past') set('occurred', addDays(today, -n), t.n);
        else found.unclear.push(t.n);
      } else if (YESTERDAY_EN.has(t.n)) set('occurred', addDays(today, -1), t.n);
      else if (TOMORROW_EN.has(t.n)) set('due', addDays(today, 1), t.n);
      else if (NEXT_WORDS.has(t.n) && tokens[k + 1] && DURATION_UNITS.has(tokens[k + 1].n)) {
        const u = DURATION_UNITS.get(tokens[k + 1].n);
        set('due', u === 'month' ? addMonths(today, 1) : addDays(today, u), t.n + ' ' + tokens[k + 1].n);
      } else if ((t.n === 'end' || t.n === 'aakhir' || t.n === 'akhir' || t.n === 'last') &&
          tokens.slice(Math.max(0, k - 3), k + 3).some(x => DURATION_UNITS.get(x.n) === 'month')) {
        set('due', endOfMonth(today), 'month end');
      }
    }
    for (const p of phrases) {
      if (p.kind === 'duration') {
        const u = DURATION_UNITS.get(tokens[p.j + 1].n);
        const tense = tenseNear(tokens, p.j + 1, 3);
        const n = Math.round(p.value);
        const shifted = u === 'month' ? addMonths(today, tense === 'past' ? -n : n) : addDays(today, (tense === 'past' ? -1 : 1) * n * u);
        if (tense === 'past') set('occurred', shifted, p.value + ' ' + tokens[p.j + 1].n);
        else set('due', shifted, p.value + ' ' + tokens[p.j + 1].n);
      } else if (p.kind === 'date' && Number.isInteger(p.value) && p.value >= 1 && p.value <= 31) {
        const monthTok = [tokens[p.j + 1], tokens[p.i - 1]].find(x => x && MONTHS.has(x.n));
        const t = toDate(today);
        let year = t.getUTCFullYear(), month = monthTok ? MONTHS.get(monthTok.n) : t.getUTCMonth();
        const tense = tenseNear(tokens, p.j + (monthTok === tokens[p.j + 1] ? 1 : 0), 4);
        let candidate = new Date(Date.UTC(year, month, p.value));
        if (candidate.getUTCMonth() !== month) continue; // 31 Feb etc.
        if (tense === 'past') {
          if (iso(candidate) > today) candidate = monthTok ? new Date(Date.UTC(year - 1, month, p.value)) : new Date(Date.UTC(year, month - 1, p.value));
          set('occurred', iso(candidate), p.value + (monthTok ? ' ' + monthTok.n : ' tarikh'));
        } else {
          if (iso(candidate) <= today) candidate = monthTok ? new Date(Date.UTC(year + 1, month, p.value)) : new Date(Date.UTC(year, month + 1, p.value));
          set('due', iso(candidate), p.value + (monthTok ? ' ' + monthTok.n : ' tarikh'));
        }
      }
    }
    return found;
  }

  // ----------------------------------------------------------- roles ------
  const ROLE_RANK = { sale: 5, paid: 4, balance: 3, price: 2, give: 1 };
  function roleOfWord(t, next) {
    if (!t || t.type !== 'word') return null;
    const n = t.n;
    if (SALE_WORDS.has(n)) return 'sale';
    if (RECEIVE_WORDS.has(n) || MONEY_WORDS.has(n) || PAID_EN.has(n)) return 'paid';
    if (BALANCE_WORDS.has(n)) return 'balance';
    if (GIVE_WORDS.has(n) || SEND_WORDS.has(n)) return 'give';
    if ((n === 'ka' || n === 'ke' || n === 'ki' || n === 'का' || n === 'के' || n === 'की')) {
      if (next && MONEY_WORDS.has(next.n)) return 'paid';
      return 'price';
    }
    return null;
  }
  function windowRole(tokens, from, to, forward) {
    const idx = [];
    for (let k = from; k <= to; k++) idx.push(k);
    if (!forward) idx.reverse();
    let best = null, bestWord = null;
    let steps = 0;
    for (const k of idx) {
      const t = tokens[k];
      if (isBoundary(t)) break;
      if (++steps > 6) break;
      const role = roleOfWord(t, tokens[k + 1]);
      if (role === 'price' && !forward) continue;     // "… ka 5000" — 'ka' before an amount says nothing
      if (role === 'price' && k !== from) continue;   // only "5000 ka/ke …" directly after the amount
      if (role && (!best || ROLE_RANK[role] > ROLE_RANK[best])) { best = role; bestWord = t.n; }
    }
    return best ? { role: best, word: bestWord } : null;
  }

  // ------------------------------------------------------------ parse -----
  function parse(text, options = {}) {
    const original = normalise(text);
    const { tokens, source } = tokenise(text);
    const customers = options.customers || [];
    const stock = options.stock || [];
    const today = options.today || istToday();
    const has = set => tokens.some(t => t.type === 'word' && set.has(t.n));
    const issues = [];
    const evidence = [];

    // Negative amounts and sub-paise precision are never silently fixed.
    if (/(^|[^\w/])-\s*(₹\s*)?\d/.test(original)) issues.push('invalid_amount');

    const phrases = readAllNumbers(tokens);
    for (const p of phrases) {
      p.kind = classify(p, tokens, stock);
      p.words = original.slice(p.start, p.end);
      if (p.kind === 'money' && p.invalidPrecision) issues.push('invalid_amount');
    }
    const money = phrases.filter(p => p.kind === 'money');
    const items = extractItems(tokens, phrases, stock, original);
    const customer = findCustomer(tokens, source, customers);
    const dates = extractDates(tokens, phrases, today);

    // Role of each money amount from the words right after it, else right before it.
    money.forEach((m, idx) => {
      const nextStart = money[idx + 1] ? money[idx + 1].i - 1 : tokens.length - 1;
      const prevEnd = money[idx - 1] ? money[idx - 1].j + 1 : 0;
      let k = m.j + 1;
      if (tokens[k] && CURRENCY.has(tokens[k].n)) k++;
      let b = m.i - 1;
      if (tokens[b] && CURRENCY.has(tokens[b].n)) b--;
      const after = windowRole(tokens, k, nextStart, true);
      const before = windowRole(tokens, prevEnd, b, false);
      const pick = after && (after.role !== 'price' || !before) ? after : (before || after);
      m.role = pick ? pick.role : null;
      m.roleWord = pick ? pick.word : null;
      if (idx > 0 && tokens.slice(money[idx - 1].j + 1, m.i).some(t => ALTERNATIVE_WORDS.has(t.n))) issues.push('conflicting_amounts');
    });

    // "payment karegi" / "paise denge" are promises, not money received today.
    const nowWord = set => tokens.some((t, k) => t.type === 'word' && set.has(t.n) && tenseNear(tokens, k, 3) !== 'future');
    const anyIncoming = nowWord(RECEIVE_WORDS) || nowWord(PAID_EN) || (nowWord(MONEY_WORDS) && !has(SEND_WORDS));
    const promisedLater = !anyIncoming && (has(MONEY_WORDS) || has(GIVE_WORDS)) && tokens.some((t, k) => (MONEY_WORDS.has(t.n) || GIVE_WORDS.has(t.n)) && tenseNear(tokens, k, 3) === 'future');
    const particle = customer.particle;
    const ergativePronoun = tokens.some(t => ERGATIVE_PRONOUNS.has(t.n));
    const customerGives = ergativePronoun || particle === 'ne' || particle === 'ने' || particle === 'se' || particle === 'से' || particle === 'from' || PAID_EN.has(particle || '');
    const merchantGives = particle === 'ko' || particle === 'को' || particle === 'to';
    const saleSignal = has(SALE_WORDS) || money.some(m => m.role === 'sale') || (items.length > 0 && (has(GIVE_WORDS) || money.length > 0));
    const takeFrom = has(TAKE_WORDS) && (particle === 'se' || particle === 'से' || particle === 'from');
    const giveOrSend = has(GIVE_WORDS) || has(SEND_WORDS) || has(MONEY_WORDS) || has(PAID_EN);
    const possessivePayment = (particle === 'ki' || particle === 'ka' || particle === 'की' || particle === 'का') && (has(MONEY_WORDS) || has(RECEIVE_WORDS));

    const question = has(QUESTION_WORDS) || /\?\s*$/.test(original);
    let intent = 'unknown';
    if (!money.length && question && has(BALANCE_TOPIC)) intent = has(TODAY_WORDS) && !customer.spoken ? 'today' : 'balance';
    else if (!money.length && has(TODAY_WORDS) && has(TODAY_TOPIC) && !customer.spoken) intent = 'today';
    else if (has(EXPENSE_WORDS) && !has(SALE_WORDS)) intent = 'outgoing';
    else if (saleSignal) intent = 'sale';
    else if (merchantGives && giveOrSend && !has(RECEIVE_WORDS)) intent = 'outgoing';
    else if (anyIncoming || takeFrom || (customerGives && giveOrSend) || possessivePayment) intent = 'payment';
    if (issues.includes('conflicting_amounts')) intent = intent === 'balance' || intent === 'today' ? intent : 'unknown';

    let sale = null, paid = null, balance = null, paidAssumed = false, paidFull = false, paidSource = null;
    const by = role => money.filter(m => m.role === role);
    const note = (field, m, extra) => evidence.push({ field, paise: m.paise, words: m.words + (m.roleWord ? ' … ' + m.roleWord : ''), ...(extra || {}) });

    if (intent === 'sale' && !issues.includes('invalid_amount')) {
      const strong = by('sale'), price = by('price'), give = by('give'), untagged = by(null);
      let saleFrom = null;
      if (strong.length === 1) saleFrom = strong;
      else if (strong.length > 1) { if (items.length === strong.length) saleFrom = strong; else issues.push('unclear_sale_amount'); }
      else if (price.length === 1) saleFrom = price;
      else if (price.length > 1 && items.length === price.length) saleFrom = price;
      else if (give.length + untagged.length === 1) saleFrom = give.length ? give : untagged;
      else if (give.length + untagged.length > 1 || price.length > 1) issues.push('unclear_sale_amount');
      if (saleFrom) { sale = saleFrom.reduce((s, m) => s + m.paise, 0); saleFrom.forEach(m => note('sale', m)); }

      const used = new Set(saleFrom || []);
      const paidFromList = by('paid').concat(saleFrom ? give.filter(m => !used.has(m)) : []);
      if (paidFromList.length) {
        paid = paidFromList.reduce((s, m) => s + m.paise, 0);
        paidFromList.forEach(m => note('paid', m));
        paidSource = paidFromList.length > 1 ? 'sum' : 'spoken';
      }
      const leftovers = money.filter(m => !used.has(m) && !paidFromList.includes(m) && m.role !== 'balance');
      if (saleFrom && leftovers.length) issues.push('unclear_amount');

      const bal = by('balance');
      if (bal.length === 1) { balance = bal[0].paise; note('balance', bal[0]); }

      const noPayment = /(kuch|koi)\s+(bhi\s+)?(nahi|nahin|payment\s+nahi)|no payment|nothing (received|paid)|abhi\s+(nahi|nahin)|baad\s+m(ei|e)n?|कुछ नहीं|अभी नहीं|बाद में|later|পাইনি|দেয়নি|দেয়নি|কিছু দেয়নি|મળ્યા નથી|આપ્યા નથી|કંઈ નથી|வரவில்லை|கொடுக்கவில்லை|கிடைக்கவில்லை/.test(original);
      const cashSale = /(cash|nakad|naqad|nagad|नकद|कैश)\s+(m(ei|e)n|में|pe|par)\b|\bcash (sale|diya|becha)/.test(original);
      if (paid === null) {
        if (balance !== null && sale !== null && balance <= sale) { paid = sale - balance; paidSource = 'derived'; evidence.push({ field: 'paid', paise: paid, words: 'sale − baaki' }); }
        else if (has(HALF_WORDS) && sale !== null && (anyIncoming || has(MONEY_WORDS)) && sale % 2 === 0) {
          paid = sale / 2; paidSource = 'half'; evidence.push({ field: 'paid', paise: paid, words: 'aadha payment' });
        } else if ((has(FULL_WORDS) && anyIncoming) || cashSale) {
          paidFull = true; paid = sale; paidSource = 'full';
          if (sale !== null) evidence.push({ field: 'paid', paise: sale, words: cashSale ? 'cash sale' : 'poora payment' });
        } else if (noPayment || has(CREDIT_WORDS) || promisedLater) { paid = 0; paidSource = 'credit'; }
        else if (anyIncoming || customerGives) { paid = null; issues.push('paid_amount_missing'); }
        else { paid = 0; paidAssumed = true; paidSource = 'assumed'; }
      }
      if (sale === null && balance !== null && paid !== null && !paidAssumed && !paidFull) {
        sale = paid + balance; evidence.push({ field: 'sale', paise: sale, words: 'received + baaki' });
      }
      if (sale !== null && paid !== null && balance !== null && sale - paid !== balance) issues.push('balance_mismatch');
      if (sale !== null && paid !== null && paid > sale) issues.push('paid_exceeds_sale');
      if (sale === null && !issues.includes('unclear_sale_amount')) issues.push('sale_amount_missing');
    } else if (intent === 'payment' && !issues.includes('invalid_amount')) {
      const strong = by('paid').concat(by('give'));
      const others = money.filter(m => !strong.includes(m) && m.role !== 'balance');
      if (strong.length >= 1 && !others.length) { paid = strong.reduce((s, m) => s + m.paise, 0); strong.forEach(m => note('paid', m)); paidSource = strong.length > 1 ? 'sum' : 'spoken'; }
      else if (!strong.length && others.length === 1) { paid = others[0].paise; note('paid', others[0]); paidSource = 'spoken'; }
      else if (money.length) issues.push('unclear_amount');
      else issues.push('paid_amount_missing');
    }

    const previous = !customer.spoken && options.lastCustomer && (has(PRONOUNS) || (intent === 'payment' && tokens.filter(t => t.type === 'word').length <= 6));
    const result = {
      text: String(text == null ? '' : text),
      intent,
      customer: {
        spoken: customer.spoken,
        match: customer.match ? { id: customer.match.id, name: customer.match.name } : (previous ? { id: options.lastCustomer.id, name: options.lastCustomer.name } : null),
        candidates: customer.candidates.map(c => ({ id: c.id, name: c.name })),
        how: previous ? 'previous customer' : customer.how || null,
        isNew: Boolean(customer.spoken && !customer.match && !customer.candidates.length),
        previous: Boolean(previous)
      },
      sale_paise: sale, paid_paise: paid, balance_paise: balance,
      paid_source: paidSource, paid_assumed: paidAssumed, paid_full: paidFull,
      items: intent === 'sale' ? items : [],
      due_date: intent === 'sale' ? dates.due : null,
      occurred_on: dates.occurred,
      date_unclear: dates.unclear,
      issues: [...new Set(issues)],
      evidence: evidence.concat(dates.evidence.map(d => ({ field: d.field, value: d.value, words: d.words }))),
      amounts: money.map(m => ({ paise: m.paise, words: m.words, role: m.role }))
    };
    return result;
  }

  /** Every money amount found in the text, in rupees (for inspection and tests). */
  function amounts(text) {
    const { tokens } = tokenise(text);
    return readAllNumbers(tokens).map(p => ({ ...p, kind: classify(p, tokens, []) }))
      .filter(p => p.kind === 'money' && !p.invalidPrecision).map(p => p.value);
  }

  const AFFIRM = /^(haan|han|haa|ha|haanji|haan ji|ji haan|ji|yes|yep|yeah|yup|ok|okay|theek hai|thik hai|theek|thik|sahi hai|sahi|bilkul|done|confirm|confirm karo|confirm kar do|save|save karo|save kar do|kar do|kardo|haan save karo|haan save kar do|haan kar do|haan ji save kar do|yes save|yes save it|save it|go ahead|हां|हाँ|हां जी|हाँ जी|जी|जी हां|ठीक है|सही है|बिल्कुल|सेव करो|सेव कर दो|कर दो|হ্যাঁ|হাঁ|ঠিক আছে|সেভ করো|হ্যাঁ সেভ করো|હા|હાં|બરાબર|હા સેવ કરો|ஆமாம்|ஆம்|சரி|சேவ் செய்|ஆமாம் சேவ் செய்)$/;
  const CANCEL = /^(cancel|cancel karo|cancel kar do|nahi|nahin|na|no|nope|rehne do|rahne do|chhodo|chodo|mat karo|delete|हटाओ|रद्द|रद्द करो|नहीं|नही|रहने दो|छोड़ो|छोडो|मत करो|कैंसल|বাতিল|বাতিল করো|না|રદ|રદ કરો|ના|નહીં|ரத்து|ரத்து செய்|வேண்டாம்|இல்லை)$/;
  // Normalise the word lists the same way as the input (চন্দ্রবিন্দু, nukta).
  const AFFIRM_N = new RegExp(normalise(AFFIRM.source)), CANCEL_N = new RegExp(normalise(CANCEL.source));
  const clean = t => normalise(t).replace(/[.!,।?]+/g, ' ').replace(/\s+(please|plz|na|bhai|ji)$/, '').replace(/\s+/g, ' ').trim();
  const isAffirmative = t => AFFIRM_N.test(clean(t));
  const isCancel = t => CANCEL_N.test(clean(t));

  return { normalise, tokenise, parse, amounts, matchCustomer, nameKey, sameName, stockMatches, isAffirmative, isCancel, istToday, addDays };
});
