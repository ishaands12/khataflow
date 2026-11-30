'use strict';
const $ = id => document.getElementById(id);
let state = { customers: [], transactions: [] };
let pending = null;
let lastConfirmedCustomerId = null;
let assistantBusy = false;
let savingReview = false;
let recognition = null;
let listening = false;
let voiceMode = false;
let voiceSound = true;
let availableVoices = [];
function updateVoices(){
  if(!('speechSynthesis' in window)){$('voice-note').textContent='Speech output is unavailable in this browser.';return;}
  availableVoices=window.speechSynthesis.getVoices();
  const select=$('voice-choice');const previous=select.value;
  select.replaceChildren(new Option('Device default',''));
  const ordered=[...availableVoices].sort((a,b)=>voiceRank(b)-voiceRank(a));
  for(const v of ordered)select.add(new Option(`${v.name} · ${v.lang}`,v.voiceURI));
  if(previous && ordered.some(v=>v.voiceURI===previous))select.value=previous;
  else {const preferred=ordered.find(v=>voiceRank(v)>0);if(preferred)select.value=preferred.voiceURI;}
  $('voice-note').textContent=ordered.length?'Choose and preview a voice available on this device.':'No device voices found yet; try again after voices load.';
}
function voiceRank(v){const lang=v.lang.toLowerCase();const name=v.name.toLowerCase();return (lang.startsWith('hi')?70:lang==='en-in'?90:0)+(/natural|neural|premium|enhanced/.test(name)?40:0)+(/google/.test(name)?5:0);}
function speakText(text){
  if(!voiceSound || !('speechSynthesis' in window))return;
  const u=new SpeechSynthesisUtterance(text);const selected=availableVoices.find(v=>v.voiceURI===$('voice-choice').value);
  if(selected){u.voice=selected;u.lang=selected.lang;}else u.lang='hi-IN';
  u.rate=0.96;u.pitch=1;window.speechSynthesis.cancel();window.speechSynthesis.speak(u);
}
if('speechSynthesis' in window){window.speechSynthesis.addEventListener('voiceschanged',updateVoices);updateVoices();}else updateVoices();
$('voice-preview').addEventListener('click',()=>{const v=availableVoices.find(x=>x.voiceURI===$('voice-choice').value);speakText(v && v.lang.toLowerCase().startsWith('en')?'Hello! I can help you keep track of your shop accounts.':'नमस्ते! मैं आपकी दुकान का हिसाब रखने में मदद करूँगी।');});
const money = paise => '₹' + (Number(paise || 0) / 100).toLocaleString('en-IN', {maximumFractionDigits: 2});
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const numberValue = value => { const cleaned = String(value).replace(/,/g, '').trim(); if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null; const parts=cleaned.split('.'); const paise=Number(parts[0])*100+Number((parts[1]||'').padEnd(2,'0')); return Number.isSafeInteger(paise) && paise<=100000000000 ? paise : null; };
$('today').textContent = new Intl.DateTimeFormat('en-IN',{weekday:'short',day:'numeric',month:'short'}).format(new Date());
function message(text, who='assistant', speak=false) {
  const row=document.createElement('div'); row.className='message '+who;
  if(who==='assistant'){const a=document.createElement('span');a.className='avatar';a.textContent='ब';row.append(a);}
  const p=document.createElement('p');p.textContent=text;row.append(p);$('messages').append(row);
  document.querySelector('.conversation').scrollTop=99999;
  if(who==='assistant' && (speak || voiceMode)) speakText(text);
}
$('open-voice').addEventListener('click',()=>{if(location.hash==='#/voice' && voiceMode)return;});
$('close-voice').addEventListener('click',()=>{location.hash='#/dashboard';});
function showPage(){
  const aliases={'#workspace':'voice','#business-dashboard':'dashboard','#stock-workspace':'stock','#intelligence-lab':'insights','#cashflow-panel':'insights'};
  const candidate=location.hash.startsWith('#/')?location.hash.slice(2):aliases[location.hash];
  const page=['dashboard','voice','ledger','stock','insights'].includes(candidate)?candidate:'voice';
  const wasVoice=voiceMode;voiceMode=page==='voice';document.body.dataset.page=page;
  document.body.classList.toggle('voice-focused',voiceMode);$('voice-mode-bar').hidden=!voiceMode;
  if(voiceMode && !wasVoice)updateVoices();
  if(!voiceMode && wasVoice){if('speechSynthesis' in window)window.speechSynthesis.cancel();if(listening && recognition)recognition.stop();}
  document.querySelectorAll('[data-page-link]').forEach(a=>{if(a.dataset.pageLink===page)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
  window.scrollTo({top:0,behavior:'instant'});
  // Desktop: keep the dictation field focused so a Wispr Flow shortcut lands in it straight away.
  if(voiceMode&&window.matchMedia&&matchMedia('(pointer:fine)').matches)setTimeout(()=>{if(!isEditable(document.activeElement))$('utterance').focus({preventScroll:true});},60);
}
window.addEventListener('hashchange',showPage);showPage();
$('voice-sound').addEventListener('click',()=>{voiceSound=!voiceSound;$('voice-sound').textContent=voiceSound?'Sound on':'Sound off';$('voice-sound').setAttribute('aria-pressed',String(voiceSound));if(!voiceSound && 'speechSynthesis' in window)window.speechSynthesis.cancel();});
function renderState() {
  $('demo-notice').textContent=state.demo_data?'Synthetic demo records are included.':'No seeded demo records are included.';
  $('collections').textContent=money(state.today_collections_paise);
  $('outstanding').textContent=money(state.total_outstanding_paise);
  $('customer-count').textContent=state.customers.length+' customers';
  $('customers').innerHTML=state.customers.length?state.customers.map(c=>`<div class="customer"><span class="initial">${escapeHTML(c.name.slice(0,1).toUpperCase())}</span><div class="customer-name">${escapeHTML(c.name)}<small>Customer khata</small></div><div class="customer-amount">${money(c.outstanding_paise)}<small>outstanding</small></div></div>`).join(''):'<p class="muted">No customers yet.</p>';
  $('recent-ledger').innerHTML=state.transactions.length?state.transactions.map(t=>`<div class="customer"><div class="customer-name">${escapeHTML(t.customer_name)}<small>${escapeHTML(t.occurred_on || (t.created_at||'').slice(0,10))} · ${t.type==='sale'?'Sale':'Payment'}${/demo|seed example/i.test(t.note||'')?' · DEMO':''}</small></div><div class="customer-amount">${t.type==='sale'?money(t.sale_paise):money(t.paid_paise)}<small>${t.type==='sale'?'Sale · '+money(t.paid_paise)+' received':'Payment received'}</small></div></div>`).join(''):'<p class="muted">No ledger entries yet.</p>';
}
async function refresh() { const res=await fetch('/api/state'); if(!res.ok) throw new Error('Could not load the ledger.');state=await res.json();renderState(); }
// Offline understanding lives in parser.js (KhataParser): Hindi/Hinglish/English
// numbers, amount roles, names, items and dates. These wrappers keep call sites small.
const normalise = text => KhataParser.normalise(text);
const isAffirmative = text => KhataParser.isAffirmative(text);
const isCancel = text => KhataParser.isCancel(text);
// Model-supplied names are entities, not search text: a full name must match fully
// and an ambiguous first name never resolves to a single customer.
function findInterpretedCustomer(name){const r=KhataParser.matchCustomer(name,state.customers);return r.match||null;}
function showReview() {
  if(!pending){$('review').hidden=true;$('review').innerHTML='';return;}
  $('review').hidden=false;
  const options=state.customers.map(c=>`<option value="${c.id}" ${pending.customer_id===c.id?'selected':''}>${escapeHTML(c.name)}</option>`).join('');
  $('review').innerHTML=`<p class="eyebrow">CHECK BEFORE SAVING</p><h3>${pending.type==='sale'?'Let’s check that sale.':'Let’s check that payment.'}</h3><p>Nothing is saved yet. Edit any detail or say “haan” to save.</p>${pending.assumedNoPayment?'<p id="payment-assumption">No payment mentioned: ₹0 received is assumed. Change it if needed.</p>':''}<div class="review-grid"><label>Transaction date<input id="review-occurred" type="date" value="${escapeHTML(pending.occurred||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()))}"></label><label>Customer<select id="review-customer"><option value="">Select customer</option>${options}<option value="new" ${pending.newName?'selected':''}>+ New customer</option></select></label><label id="new-name-label" ${pending.newName?'':'hidden'}>New customer name<input id="review-name" value="${escapeHTML(pending.newName||'')}" placeholder="Full name"></label>${pending.type==='sale'?`<label>Sale amount (₹)<input id="review-sale" type="number" min="0" step="0.01" value="${pending.sale??''}" placeholder="Enter amount"></label>`:''}<label>Payment received (₹)<input id="review-paid" type="number" min="0" step="0.01" value="${pending.paid??''}" placeholder="Enter amount"></label>${pending.type==='sale'?`<label>Expected date (optional)<input id="review-due" type="date" value="${escapeHTML(pending.due||'')}"></label>`:''}</div><p class="remaining" id="review-remaining"></p><div class="review-buttons"><button class="primary" id="review-confirm">Confirm & save</button><button id="review-cancel">Cancel</button></div>`;
  if(pending.type==='sale'){
    const container=document.createElement('div');container.id='review-items';container.innerHTML='<p><strong>Stock items sold</strong> <small>Optional · stock changes when you save</small></p><div id="review-item-rows"></div><button type="button" id="add-review-item">+ Add an item</button>';
    $('review-remaining').before(container);
    for(const line of (pending.items||[]))addReviewItem(line);
    $('add-review-item').addEventListener('click',()=>addReviewItem({}));
  }
  const customer=$('review-customer');customer.addEventListener('change',()=>{$('new-name-label').hidden=customer.value!=='new';});
  const update=()=>{const s=numberValue($('review-sale')?.value??''), p=numberValue($('review-paid').value);$('review-remaining').textContent=pending.type==='sale' && s!==null && p!==null && p<=s?'For this sale, balance: '+money(s-p):'Please check all figures before saving.';};
  $('review-paid').addEventListener('input',()=>{pending.assumedNoPayment=false;const note=$('payment-assumption');if(note)note.remove();update();});$('review-sale')?.addEventListener('input',update);update();
  $('review-confirm').addEventListener('click',saveReview);$('review-cancel').addEventListener('click',()=>{if(savingReview){message('Please wait for the save to finish.');return;}pending=null;showReview();message('The draft was cancelled. Nothing was saved.');});
}
function addReviewItem(line={}){
  const row=document.createElement('div');row.className='review-grid stock-review-row';
  const matches=stockItems.filter(x=>normalise(x.name)===normalise(line.name||''));
  const matched=matches.length===1 && (!line.unit || normalise(line.unit)===normalise(matches[0].unit))?matches[0]:null;
  const id=line.stock_id||matched?.id||'';
  row.innerHTML=`<label>Stock item<select class="review-item-select"><option value="">Select item${line.name?' for '+escapeHTML(line.name):''}</option>${stockItems.map(x=>`<option value="${x.id}" ${Number(id)===x.id?'selected':''}>${escapeHTML(x.name)} (${x.quantity} ${escapeHTML(x.unit)} available)</option>`).join('')}</select></label><label>Quantity<input class="review-item-quantity" type="number" min="1" step="1" value="${escapeHTML(line.quantity??'')}"></label><button type="button" class="remove-review-item">Remove item</button>`;
  row.dataset.name=line.name||'';
  row.querySelector('.remove-review-item').addEventListener('click',()=>row.remove());
  $('review-item-rows').append(row);
}
function captureReviewItems(){return [...document.querySelectorAll('#review-item-rows .stock-review-row')].map(row=>({stock_id:Number(row.querySelector('.review-item-select').value),quantity:Number(row.querySelector('.review-item-quantity').value),name:row.dataset.name||''}));}
async function saveReview(){
  if(!pending || savingReview)return;
  const select=$('review-customer').value;
  const name=$('review-name')?.value.trim();
  const sale=pending.type==='sale'?numberValue($('review-sale').value):0;
  const paid=numberValue($('review-paid').value);
  if(!select || (select==='new'&&!name)){message('Please choose a customer or enter their name before saving.');return;}
  if(sale===null || paid===null || (pending.type==='sale' && (sale<=0||paid>sale)) || (pending.type==='payment'&&paid<=0)) {message('Please check the amounts. A payment cannot exceed the sale or be empty.');return;}
  if(!$('review-occurred').value){message('Please provide the transaction date before saving.');return;}
  const payload={idempotency_key:pending.key,type:pending.type,occurred_on:$('review-occurred').value,sale_paise:sale,paid_paise:paid,due_date:pending.type==='sale'?$('review-due').value||null:null,note:''};
  if(pending.type==='sale'){
    payload.items=captureReviewItems().map(({stock_id,quantity})=>({stock_id,quantity}));
    if(payload.items.some(x=>!Number.isInteger(x.stock_id)||x.stock_id<=0||!Number.isInteger(x.quantity)||x.quantity<=0)){message('Please choose a stock item and enter a whole quantity, or remove that row.');return;}
    if(new Set(payload.items.map(x=>x.stock_id)).size!==payload.items.length){message('Combine quantities for the same stock item into one row.');return;}
  }
  if(select==='new')payload.customer_name=name;else payload.customer_id=Number(select);
  const btn=$('review-confirm');btn.disabled=true;savingReview=true;
  try {const res=await fetch('/api/transactions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const result=await res.json();if(!res.ok)throw new Error(result.error||'Could not save.');state=result.state;renderState();const customer=state.customers.find(c=>c.id===Number(select))||state.customers.find(c=>c.name===name);lastConfirmedCustomerId=customer?.id||null;const hadItems=payload.items?.length;pending=null;showReview();if(hadItems){await loadStock().catch(()=>{stockLoaded=false;});if(stockLoaded && (!$('order-draft').value.trim() || $('order-draft').value===lastGeneratedOrder))prepareOrder(false);}message(`Save ho gaya. ${customer?.name||'Customer'} ka total baaki ${money(customer?.outstanding_paise)} hai.`, 'assistant', true);}catch(err){message('Could not save: '+err.message);btn.disabled=false;}finally{savingReview=false;}
}
// ---------------------------------------------------------------- assistant ---
const newKey=()=>crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random();
const toRupees=paise=>paise==null?'':paise/100;
const toPaise=rupees=>rupees===''||rupees==null||Number.isNaN(Number(rupees))?null:Math.round(Number(rupees)*100);
const istToday=()=>KhataParser.istToday();
const dayLabel=iso=>{try{return new Intl.DateTimeFormat('en-IN',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(iso+'T00:00:00Z'));}catch(e){return iso;}};
let capabilities={mercury:false};
function lastCustomer(){return state.customers.find(c=>c.id===lastConfirmedCustomerId)||null;}
function parseLocal(text){return KhataParser.parse(text,{customers:state.customers,stock:stockItems,lastCustomer:lastCustomer(),today:istToday()});}
function stockName(id){return stockItems.find(s=>s.id===Number(id))?.name;}

// Keep whatever the merchant already edited in the review form before re-rendering it.
function syncPendingFromForm(){
  if(!pending||$('review').hidden)return;
  const sel=$('review-customer')?.value;
  if(sel!==undefined){pending.customer_id=sel&&sel!=='new'?Number(sel):null;pending.newName=sel==='new'?($('review-name')?.value||''):'';}
  if($('review-occurred'))pending.occurred=$('review-occurred').value;
  if($('review-paid'))pending.paid=$('review-paid').value;
  if(pending.type==='sale'){if($('review-sale'))pending.sale=$('review-sale').value;if($('review-due'))pending.due=$('review-due').value;if($('review-item-rows'))pending.items=captureReviewItems();}
}

function draftFromParse(p,source){
  const c=p.customer||{};
  return {key:newKey(),type:p.intent,source,
    customer_id:c.match?c.match.id:null,
    newName:!c.match&&c.isNew&&p.intent==='sale'?c.spoken:'',
    spoken:c.spoken||'',candidates:c.match?[]:(c.candidates||[]),
    sale:p.intent==='sale'?toRupees(p.sale_paise):0,paid:toRupees(p.paid_paise),
    assumedNoPayment:!!p.paid_assumed,due:p.due_date||'',occurred:p.occurred_on||istToday(),
    items:(p.items||[]).map(i=>({stock_id:i.stock_id||'',name:i.name,quantity:i.quantity,unit:i.unit})),
    issues:p.issues||[],dateUnclear:(p.date_unclear||[]).length>0,balanceSpoken:p.balance_paise};
}

function customerLabel(d){const c=state.customers.find(x=>x.id===d.customer_id);if(c)return c.name;if(d.newName)return d.newName+' (naya customer)';return null;}
// One short, speakable confirmation: what was understood, then only the questions that matter.
function describeDraft(d){
  const who=customerLabel(d),sale=toPaise(d.sale),paid=toPaise(d.paid);
  const when=d.occurred&&d.occurred!==istToday()?` (${dayLabel(d.occurred)})`:'';
  let line;
  if(d.type==='sale'){
    const bits=[`${sale!=null?money(sale):'?'} ka maal`];
    if(d.items?.length)bits.push(d.items.map(i=>`${i.quantity} ${i.unit||''} ${stockName(i.stock_id)||i.name||'item'}`.replace(/\s+/g,' ').trim()).join(', '));
    if(paid!=null&&paid>0)bits.push(`${money(paid)} mile`);
    if(sale!=null&&paid!=null&&paid<=sale)bits.push(sale-paid>0?`baaki ${money(sale-paid)}`:'poora payment');
    if(d.due&&sale!=null&&paid!=null&&sale>paid)bits.push(`${dayLabel(d.due)} tak`);
    line=`${who||'Customer?'}${when} — ${bits.join(' · ')}.`;
  }else line=`${who||d.spoken||'Customer?'}${when} se ${paid!=null?money(paid):'?'} aaye.`;
  const ask=[];
  if(!who){
    if(d.candidates?.length>1)ask.push(`Kaun se ${d.spoken||'customer'}: ${d.candidates.map(c=>c.name).join(' ya ')}?`);
    else if(d.type==='payment'&&d.spoken)ask.push(`${d.spoken} khate mein nahi mile — customer chuniye.`);
    else ask.push('Customer ka naam bataiye.');
  }
  const issues=d.issues||[];
  if(d.type==='sale'&&sale==null)ask.push(issues.includes('unclear_sale_amount')?'Sale amount clear nahi hua — kitne ka maal tha?':'Kitne ka maal tha?');
  if(paid==null)ask.push(d.type==='sale'?'Kitne paise mile?':'Kitne paise aaye?');
  if(issues.includes('unclear_amount'))ask.push('Ek amount ka matlab clear nahi hua — please check.');
  if(issues.includes('balance_mismatch')&&sale!=null&&paid!=null&&d.balanceSpoken!=null)ask.push(`Dhyan dein: ${money(sale)} − ${money(paid)} = ${money(sale-paid)}, par aapne baaki ${money(d.balanceSpoken)} bola.`);
  if(d.type==='sale'&&sale!=null&&paid!=null&&paid>sale)ask.push('Payment sale se zyada hai — check kijiye.');
  if(d.dateUnclear)ask.push('“Kal” — beeta hua kal ya aane wala? Date check kar lijiye.');
  if(d.items?.some(i=>!i.stock_id))ask.push('Ek item stock mein nahi mila — list se chuniye.');
  if(!ask.length)ask.push(d.assumedNoPayment?'Koi payment nahi suni, isliye ₹0 maana. Save karoon? “Haan” boliye.':'Save karoon? “Haan” boliye.');
  return line+' '+ask.join(' ');
}

const CORRECTION_WORDS=/\b(nahi|nahin|galat|sorry|actually|matlab|correction|instead|not|no|wait|ruko|sahi)\b|नहीं|नही|गलत|मतलब/;
// Apply a spoken follow-up ("nahi, 6000 aaye the", "Sharma wale", "Friday tak") to the open draft.
function applyCorrection(text){
  syncPendingFromForm();
  const p=parseLocal(text),d=pending,changes=[],t=normalise(text);
  const amounts=p.amounts||[];
  const sameCustomer=c=>c&&((c.match&&c.match.id===d.customer_id)||(!c.match&&c.spoken&&normalise(c.spoken)===normalise(d.newName||'')));
  // A complete new transaction for someone else is not a correction.
  if(amounts.length&&(p.customer.match||p.customer.isNew)&&!p.customer.previous&&!sameCustomer(p.customer)&&!CORRECTION_WORDS.test(t)&&(d.customer_id||d.newName))return ['conflict'];
  if(!d.customer_id&&d.candidates?.length>1){
    const said=t.split(/[^\p{L}\p{M}]+/u).filter(Boolean);
    const shared=part=>d.candidates.every(c=>c.name.split(/\s+/).some(x=>KhataParser.sameName(x,part)));
    const hit=d.candidates.filter(c=>c.name.split(/\s+/).some(part=>!shared(part)&&said.some(w=>KhataParser.sameName(part,w))));
    if(hit.length===1){d.customer_id=hit[0].id;d.newName='';d.candidates=[];changes.push('customer');}
  }
  if(!changes.includes('customer')){
    const c=p.customer;
    if(c.match&&!c.previous&&c.match.id!==d.customer_id){d.customer_id=c.match.id;d.newName='';d.candidates=[];changes.push('customer');}
    else if(c.isNew&&c.spoken&&d.type==='sale'&&normalise(c.spoken)!==normalise(d.newName||'')){d.customer_id=null;d.newName=c.spoken;d.candidates=[];changes.push('customer');}
    else if(!c.match&&c.candidates.length>1&&!d.customer_id){d.candidates=c.candidates;d.spoken=c.spoken;}
  }
  const byRole=roles=>amounts.filter(a=>roles.includes(a.role));
  const saleA=byRole(['sale','price']),paidA=byRole(['paid','give']),loose=byRole([null]);
  if(d.type==='sale'&&saleA.length===1){d.sale=saleA[0].paise/100;changes.push('sale');}
  if(paidA.length){d.paid=paidA[paidA.length-1].paise/100;d.assumedNoPayment=false;changes.push('paid');}
  if(!saleA.length&&!paidA.length&&loose.length===1){
    const v=loose[0].paise/100;
    if(d.type==='payment'){d.paid=v;changes.push('paid');}
    else if(d.sale===''||d.sale==null){d.sale=v;changes.push('sale');}
    else if(d.paid===''||d.paid==null||d.assumedNoPayment){d.paid=v;d.assumedNoPayment=false;changes.push('paid');}
    else{d.ambiguousCorrection=v;changes.push('ask');}
  }
  if(d.type==='sale'&&!paidA.length&&/\b(poora|pura|poore|pure|full|sab|saare)\b|पूरा|पूरे/.test(t)&&/(payment|paise|paisa|mil|aa|de|diye|cash|पैसे|मिल|आ)/.test(t)&&d.sale!==''){d.paid=d.sale;d.assumedNoPayment=false;changes.push('paid');}
  if(d.type==='sale'&&!paidA.length&&/(udhaar|udhar|kuch nahi|koi payment nahi|nothing|उधार|कुछ नहीं)/.test(t)){d.paid=0;d.assumedNoPayment=false;changes.push('paid');}
  if(p.due_date&&d.type==='sale'){d.due=p.due_date;changes.push('due');}
  else if(d.type==='sale'){const q=KhataParser.parse('maal diya '+text,{today:istToday()});if(q.due_date){d.due=q.due_date;changes.push('due');}}
  if(p.occurred_on){d.occurred=p.occurred_on;d.dateUnclear=false;changes.push('date');}
  if(d.type==='sale'&&p.items?.length){d.items=p.items.map(i=>({stock_id:i.stock_id||'',name:i.name,quantity:i.quantity,unit:i.unit}));changes.push('items');}
  if(changes.some(c=>c==='sale'||c==='paid'))d.issues=(d.issues||[]).filter(i=>!/amount|mismatch|exceeds/.test(i));
  return changes;
}

// Mercury 2 understands intent and amounts; the offline engine still supplies dates and stock mapping.
function mergeModel(d,local){
  const res=KhataParser.matchCustomer(d.customer||'',state.customers);
  const prev=d.use_previous_customer&&!d.customer?lastCustomer():null;
  const match=res.match||prev;
  const items=(d.items||[]).map(i=>{const m=KhataParser.stockMatches(i.name,stockItems);return {name:i.name,quantity:i.quantity,unit:i.unit,stock_id:m.length===1?m[0].id:null};});
  const agree=local.intent===d.type&&!local.issues.length;
  return {...local,intent:d.type,
    customer:{spoken:d.customer||local.customer.spoken,match:match?{id:match.id,name:match.name}:null,candidates:res.candidates||[],how:prev?'previous customer':res.how,isNew:Boolean(d.customer&&!res.match&&!(res.candidates||[]).length),previous:!!prev},
    sale_paise:d.sale_paise??(agree?local.sale_paise:null),paid_paise:d.paid_paise??(agree?local.paid_paise:null),
    paid_assumed:d.type==='sale'&&d.paid_paise===0&&local.paid_assumed,
    items:items.length?items:local.items,issues:(local.issues||[]).filter(i=>/date/.test(i)),model:true};
}

function explainParse(p){
  const label={sale:'Sale',payment:'Payment received',balance:'Balance question',today:'Today’s summary',outgoing:'Outgoing money / expense',unknown:'Not understood'}[p.intent];
  const out=[`Understood as: ${label}`],c=p.customer;
  out.push('Customer: '+(c.match?`${c.match.name} (${c.how||'matched'})`:c.candidates.length>1?`${c.spoken} — ${c.candidates.map(x=>x.name).join(' / ')}`:c.spoken?`${c.spoken} (new)`:'not mentioned'));
  const field={sale:'Sale',paid:'Received',balance:'Baaki',due:'Due',occurred:'Date'};
  for(const e of p.evidence)out.push(`${field[e.field]||e.field} ${e.paise!=null?money(e.paise):dayLabel(e.value)} ← “${e.words}”`);
  if(p.paid_assumed)out.push('No payment mentioned → ₹0 received');
  for(const i of p.items)out.push(`Item: ${i.quantity} ${i.unit} ${i.name}${i.stock_id?' → '+(stockName(i.stock_id)||'stock'):' (not in stock)'}`);
  if(p.issues.length)out.push('Needs a check: '+p.issues.join(', ').replace(/_/g,' '));
  return out.join(' · ');
}

function respondTo(p,source){
  if(p.issues.includes('invalid_amount')){message('Yeh amount use nahi ho sakta — positive amount, zyada se zyada do decimal. Dobara boliye.','assistant',true);return;}
  if(p.issues.includes('conflicting_amounts')){message(`Do amounts sune — ${p.amounts.map(x=>money(x.paise)).join(' ya ')}. Sahi amount kaunsa hai?`,'assistant',true);return;}
  const today=istToday();
  if(p.intent==='today'){
    const todays=state.transactions.filter(t=>(t.occurred_on||(t.created_at||'').slice(0,10))===today);
    const sales=todays.filter(t=>t.type==='sale'),total=sales.reduce((s,t)=>s+t.sale_paise,0);
    message(`Aaj ${sales.length} sale${sales.length===1?'':'s'}, ${money(total)} ki bikri. ${money(state.today_collections_paise)} aaye. Total baaki ${money(state.total_outstanding_paise)}.`,'assistant',true);return;
  }
  if(p.intent==='balance'){
    const c=p.customer.match;
    if(!c){message(p.customer.candidates.length>1?`Kaun se ${p.customer.spoken}: ${p.customer.candidates.map(x=>x.name).join(' ya ')}?`:p.customer.spoken?`${p.customer.spoken} aapke khate mein nahi hain.`:'Kis customer ka hisaab? Naam boliye.','assistant',true);return;}
    const cust=state.customers.find(x=>x.id===c.id);if(!cust){message('Yeh customer abhi load nahi hua. Page refresh kijiye.');return;}
    lastConfirmedCustomerId=cust.id;
    const due=state.transactions.filter(t=>t.customer_id===cust.id&&t.due_date).sort((a,b)=>b.id-a.id)[0];
    const extra=due&&cust.outstanding_paise>0?(due.due_date<today?` Payment ${dayLabel(due.due_date)} ko due thi — overdue hai.`:` Agli due date: ${dayLabel(due.due_date)}.`):'';
    message(cust.outstanding_paise>0?`${cust.name} ka total baaki ${money(cust.outstanding_paise)} hai.${extra}`:`${cust.name} ka koi baaki nahi — hisaab saaf hai.`,'assistant',true);return;
  }
  if(p.intent==='outgoing'){message('Yeh aapki taraf se gaya paisa ya kharcha lagta hai. KhataFlow abhi customers ki sale aur unse aaye paise record karta hai. Agar customer ne paise diye the, boliye “Ramesh ne 5000 diye”.','assistant',true);return;}
  if(p.intent==='sale'||p.intent==='payment'){
    pending=draftFromParse(p,source);showReview();
    message(describeDraft(pending),'assistant',true);return;
  }
  message('Samajh nahi aaya. Aise boliye: “Ramesh ko 12,500 ka maal diya, 5,000 aa gaye”, “Meena ne 2,000 bheje” ya “Ramesh ka kya scene hai?”','assistant',true);
}

async function processCommand(raw){
  const text=String(raw||'').trim();if(!text)return;
  if(assistantBusy||savingReview){message('Ek second — pichla kaam chal raha hai.');return;}
  message(text,'user');$('utterance').value='';
  const t=normalise(text);
  if(/(reorder|restock|supplier|order stock|stock order|सप्लायर|माल मंगवाओ|स्टॉक मंगवाओ)/.test(t)){const ready=prepareOrder();message(ready===null?'Stock abhi load nahi hua. Stock page refresh kijiye.':ready?'Kam stock wale items ki supplier list taiyaar hai. Number check karke WhatsApp kholiye.':'Abhi kisi item ko reorder karne ki zaroorat nahi.','assistant',true);return;}
  if(pending){
    if(isAffirmative(text)){saveReview();return;}
    if(isCancel(text)){pending=null;showReview();message('Theek hai, draft hata diya. Kuch save nahi hua.','assistant',true);return;}
    const changes=applyCorrection(text);
    if(changes.includes('conflict')){message('Pehle khula draft “haan” se save kijiye ya “cancel” kijiye, phir nayi entry boliye.','assistant',true);return;}
    if(changes.includes('ask')){const v=pending.ambiguousCorrection;delete pending.ambiguousCorrection;showReview();message(`${money(Math.round(v*100))} — yeh sale amount hai ya payment? Boliye “sale ${v}” ya “${v} aaye”.`,'assistant',true);return;}
    if(changes.length){showReview();message('Badal diya. '+describeDraft(pending),'assistant',true);return;}
    message('Ek draft khula hai — “haan” boliye save karne ke liye, “cancel” hatane ke liye, ya koi detail badliye.','assistant',true);return;
  }
  let p=parseLocal(text),source='offline';
  if(capabilities.mercury){
    assistantBusy=true;
    try{
      const last=lastCustomer();
      const res=await fetch('/api/interpret',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,last_customer:last?.name||null})});
      const r=res.ok?await res.json():null;
      if(r&&r.model_used){p=mergeModel(r.draft,p);source='mercury';}
    }catch(e){/* the offline engine already has an answer */}
    finally{assistantBusy=false;}
  }
  respondTo(p,source);
}
$('command-form').addEventListener('submit',e=>{e.preventDefault();cancelFlow();processCommand($('utterance').value);});

// ------------------------------------------------------------- Wispr Flow ---
// Flow types into whatever field is focused. KhataFlow keeps that field ready,
// recognises a dictated burst (paste or machine-speed typing, never ordinary
// keystrokes) and sends it after a short, visible, cancellable countdown.
const FLOW_DELAY=1100;
const flow={timer:null,last:'',stamps:[]};
let autoSend=true;try{autoSend=localStorage.getItem('kf-autosend')!=='0';}catch(e){}
const utterance=$('utterance');
const flowHint=(()=>{const ua=navigator.userAgent;if(/iPhone|iPad|iPod/i.test(ua))return 'Switch to the Wispr Flow keyboard and tap its mic';if(/Android/i.test(ua))return 'Tap the Wispr Flow bubble and speak';if(/Mac/i.test(ua))return 'Hold Fn and speak';if(/Windows/i.test(ua))return 'Hold Ctrl + Win and speak';return 'Use your Wispr Flow shortcut and speak';})();
function flowHelp(note){$('wispr-help').textContent=note||(autoSend?`${flowHint} — KhataFlow sends it for you.`:`${flowHint}, then press Enter.`);}
function insertedText(before,now){let a=0;while(a<before.length&&a<now.length&&before[a]===now[a])a++;let b=0;while(b<before.length-a&&b<now.length-a&&before[before.length-1-b]===now[now.length-1-b])b++;return now.slice(a,now.length-b);}
function armFlow(){
  clearTimeout(flow.timer);flow.timer=setTimeout(fireFlow,FLOW_DELAY);
  const pill=$('flow-pill'),bar=pill.querySelector('.flow-pill-bar');
  pill.hidden=false;bar.style.animation='none';void bar.offsetWidth;bar.style.animation=`kf-fill ${FLOW_DELAY}ms linear forwards`;
}
function cancelFlow(reason){
  const wasArmed=Boolean(flow.timer);clearTimeout(flow.timer);flow.timer=null;$('flow-pill').hidden=true;
  if(wasArmed&&reason==='edit')flowHelp('Auto-send paused while you edit — press Enter when ready.');
}
function fireFlow(){
  flow.timer=null;
  if(assistantBusy||savingReview){flow.timer=setTimeout(fireFlow,400);return;}
  $('flow-pill').hidden=true;
  const value=utterance.value;if(!value.trim())return;
  flow.last='';flowHelp();processCommand(value);
}
utterance.addEventListener('input',e=>{
  const before=flow.last,now=utterance.value;flow.last=now;
  if('speechSynthesis' in window)window.speechSynthesis.cancel(); // never let the assistant's voice leak into a dictation
  const added=insertedText(before,now),chunk=added.trim(),stamp=performance.now();
  flow.stamps.push({t:stamp,n:added.length});flow.stamps=flow.stamps.filter(s=>stamp-s.t<400);
  const burstChars=flow.stamps.reduce((s,x)=>s+x.n,0);
  const machineTyping=flow.stamps.length>=4&&burstChars>=12&&(stamp-flow.stamps[0].t)/flow.stamps.length<25;
  const pasted=e.inputType==='insertFromPaste'||e.inputType==='insertFromDrop';
  const bulk=chunk.length>=15||chunk.split(/\s+/).length>=3;
  // With a draft open, a bare "haan" / "cancel" from Flow's mobile keyboard is a complete command.
  const command=Boolean(pending)&&!before.trim()&&(isAffirmative(chunk)||isCancel(chunk));
  const dictated=Boolean(chunk)&&((pasted&&chunk.length>=2)||(bulk&&(!e.inputType||e.inputType==='insertText'||e.inputType==='insertReplacementText'))||machineTyping||command);
  if(dictated&&now.trim()){if(autoSend)armFlow();else flowHelp('Got it — press Enter to send.');}
  else cancelFlow('edit');
});
utterance.addEventListener('keydown',e=>{if(e.key==='Escape'&&flow.timer){e.preventDefault();cancelFlow('edit');}});
utterance.addEventListener('pointerdown',()=>{if(flow.timer)cancelFlow('edit');});
utterance.addEventListener('focus',()=>{document.body.classList.add('flow-ready');flowHelp();});
utterance.addEventListener('blur',()=>document.body.classList.remove('flow-ready'));
$('flow-cancel').addEventListener('click',()=>{cancelFlow('edit');utterance.focus();});
$('flow-autosend').checked=autoSend;
$('flow-autosend').addEventListener('change',e=>{autoSend=e.target.checked;try{localStorage.setItem('kf-autosend',autoSend?'1':'0');}catch(err){}if(!autoSend)cancelFlow();flowHelp();});
$('wispr-focus').addEventListener('click',()=>{utterance.focus();flowHelp(`Flow ready. ${flowHint} — ${autoSend?'it sends automatically':'then press Enter'}.`);});
// If Flow fires while nothing is focused, catch its text instead of losing it.
const isEditable=el=>el&&(el.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
document.addEventListener('keydown',e=>{
  if(!voiceMode||isEditable(e.target)||e.altKey||e.target.closest?.('button,a,summary,[role=button]'))return;
  const paste=(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='v';
  if(paste||(!e.metaKey&&!e.ctrlKey&&e.key.length===1))utterance.focus({preventScroll:true});
},true);
document.addEventListener('paste',e=>{
  if(!voiceMode||isEditable(e.target))return;
  const text=e.clipboardData?.getData('text');if(!text||!text.trim())return;
  e.preventDefault();utterance.focus({preventScroll:true});
  utterance.value=(utterance.value.trim()?utterance.value.trim()+' ':'')+text.trim();flow.last=utterance.value;
  if(autoSend)armFlow();else flowHelp('Got it — press Enter to send.');
});
flowHelp();
for(const [id,type] of [['manual-sale','sale'],['manual-payment','payment']]) $(id).addEventListener('click',()=>{if(pending || assistantBusy || savingReview){message('Please wait for the current request or finish the open draft first.');return;}pending={key:crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random(),type,customer_id:null,sale:'',paid:'',due:''};showReview();$('review').scrollIntoView({behavior:'smooth',block:'nearest'});message('Enter the details, then confirm to save.');});
document.querySelectorAll('.example').forEach(b=>b.addEventListener('click',()=>{processCommand(b.dataset.value);if(window.matchMedia&&matchMedia('(pointer:fine)').matches)$('utterance').focus({preventScroll:true});}));
const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
if(Speech){
  recognition=new Speech();recognition.lang='hi-IN';recognition.interimResults=false;recognition.maxAlternatives=1;
  recognition.onstart=()=>{listening=true;$('mic').classList.add('listening');$('mic-title').textContent='Listening…';$('mic-status').textContent='Speak clearly, then pause.';};
  recognition.onend=()=>{listening=false;$('mic').classList.remove('listening');$('mic-title').textContent='Browser microphone';$('mic-status').textContent='Alternative input · browser support required';};
  recognition.onresult=e=>processCommand(e.results[0][0].transcript);
  recognition.onerror=e=>{message('Voice input could not be completed ('+e.error+'). Please retry or use the text box.');};
  $('mic').addEventListener('click',()=>{try{if(listening)recognition.stop();else recognition.start();}catch(e){message('Microphone is busy. Please retry or type below.');}});
}else{$('mic-title').textContent='Voice unavailable in this browser';$('mic-status').textContent='Use a supported browser or type below.';$('mic').addEventListener('click',()=>message('This browser does not support speech recognition. Please use the text box or try a supported browser.'));}
refresh().catch(e=>{message(e.message+' Please reload the page.');$('customers').innerHTML='<p class="muted">Unable to load the ledger.</p>';});

// Transparent, locally computed feature labs. They never change the ledger.
function renderLabs() {
  const cash = $('cashflow-panel')?.querySelector('.lab-placeholder');
  if (cash && window.KhataScenarios) {
    cash.innerHTML = `<label for="scenario-customer">What if a customer pays later?</label><select id="scenario-customer"><option value="">No customer excluded</option>${state.customers.map(c=>`<option value="${c.id}">${escapeHTML(c.name)}</option>`).join('')}</select><div id="scenario-results" aria-live="polite"></div>`;
    const render = () => { const result=KhataScenarios.cashScenario(state,{days:14,excludedCustomerId:$('scenario-customer').value || null}); $('scenario-results').innerHTML=`<div class="cash-metrics"><div><span>PAST DUE</span><strong>${money(result.overdue_paise)}</strong><small>Recorded balance with an earlier due date</small></div><div><span>DUE IN NEXT 14 DAYS</span><strong>${money(result.due_in_window_paise)}</strong><small>Based on recorded due dates</small></div><div><span>DATE UNCLEAR</span><strong>${money(result.unallocated_paise)}</strong><small>Balance that can’t be matched to one due date</small></div></div><p class="cash-excluded">${result.excluded_paise?'Excluded from this scenario: '+money(result.excluded_paise):'No customer excluded from this scenario.'}</p><p class="cash-explain">This is a what-if view, not a prediction. Dates are used only when a balance matches one unambiguous sale. Up to 100 recent ledger entries are considered.</p>`; };
    $('scenario-customer').addEventListener('change',render); render();
  }
  const lab=$('speech-lab')?.querySelector('.lab-placeholder');
  if (lab) {
    lab.innerHTML='<label for="lab-transcript">Transcript to inspect</label><textarea id="lab-transcript" rows="3">Ramesh bhai ko sadhe barah hazaar ka maal diya, 5000 advance aa gaya, baaki Tuesday tak</textarea><button id="lab-check" type="button">Inspect this text ↗</button><button id="lab-match" type="button">Find customer candidates</button><div id="lab-result" aria-live="polite"></div><small>Runs KhataFlow’s offline engine in your browser: no API key, no network. Shows every value with the words it came from.</small>';
    $('lab-check').addEventListener('click',()=>{$('lab-result').textContent=explainParse(parseLocal($('lab-transcript').value));});
    $('lab-match').addEventListener('click',async()=>{try{const r=await reviewAPI('/api/resolve',$('lab-transcript').value);$('lab-result').textContent=r.candidates.length?'Candidates: '+r.candidates.map(c=>c.name+' ('+c.reasons.join(', ')+')').join(' · ')+'. Confirm identity before saving.':'No matching customer found; select or add one in the review.';}catch(e){$('lab-result').textContent=e.message;}});
  }
}
const originalRenderState = renderState;
renderState = function(){ originalRenderState(); renderLabs(); };
// refresh() is asynchronous; also initialise after the initial request if it already completed.
if (state.customers.length) renderLabs();

async function reviewAPI(path,text){const res=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})});const body=await res.json();if(!res.ok)throw Error(body.error||'Could not complete review');return body;}
function mountEvidence(){
 const panel=$('reconcile-panel')?.querySelector('.lab-placeholder'); if(!panel)return;
 panel.innerHTML='<label for="evidence-text">Paste receipt text for comparison</label><textarea id="evidence-text" rows="3">Meena Gupta payment ₹2000</textarea><button id="evidence-check" type="button">Compare with ledger ↗</button><div id="evidence-result" aria-live="polite"></div><small>Text matching only. Not OCR, bank access or proof of payment. No records are changed.</small>';
 $('evidence-check').addEventListener('click',async()=>{const out=$('evidence-result');out.textContent='Checking recorded payments…';try{const r=await reviewAPI('/api/reconcile',$('evidence-text').value);out.textContent=(r.message||'Review candidates')+' '+(r.candidates||[]).map(c=>`${c.customer_name}: ${money(c.paid_paise)} (${c.reasons.join(', ')})`).join(' · ');}catch(e){out.textContent=e.message;}});
}
mountEvidence();
// Mercury 2 is used when a key is configured; the offline engine always runs and is the fallback.
fetch('/api/capabilities').then(r=>r.json()).then(c=>{
  capabilities=c;
  const el=document.createElement('p');el.className='microcopy';el.id='engine-note';
  el.textContent=c.mercury?'Understanding: Mercury 2 (Inception), with the offline engine as backup.':'Understanding: built-in offline engine · Hindi, Hinglish & English · no API key needed.';
  $('command-form').parentElement.append(el);
}).catch(()=>{});

// Metrics cover only explicitly recorded ledger entries, never estimated business activity.
function comparisonText(c,priorPeriod,currentPeriod){if(currentPeriod && !currentPeriod.entry_count)return 'No entries in this period; business activity is unknown';if(!priorPeriod.history_reaches_start || !priorPeriod.entry_count)return 'No recorded baseline to compare';if(c.percent_change===null)return c.baseline==='both_zero'?'Both recorded totals are zero':'Previous recorded total is zero';return `${c.percent_change>0?'+':''}${c.percent_change}% vs previous period`;}
function analyticsCard(title,period,compare,previous,detail){return `<article class="lab-card"><p class="eyebrow">${escapeHTML(title)}</p><h3>${money(period.sales_paise)}</h3><p>Recorded sales · ${period.sale_count} sale entries</p><p>${money(period.collections_paise)} collected</p><small>${escapeHTML(comparisonText(compare.sales_paise,previous,period))}. ${escapeHTML(detail)}</small></article>`;}
async function loadAnalytics(query=''){
 const res=await fetch('/api/analytics'+query);const a=await res.json();if(!res.ok)throw Error(a.error||'Analytics unavailable');
 $('analytics-summary').innerHTML=analyticsCard('TODAY · PARTIAL',a.today_period,a.day_comparison,a.yesterday_period,'Compared with the whole of yesterday.')+analyticsCard('LAST 7 COMPLETE DAYS',a.last_complete_7_days,a.week_comparison,a.previous_7_days,`${a.last_complete_7_days.start} to ${a.last_complete_7_days.end}.`);
 const rows=a.daily.map(d=>`<tr><td>${escapeHTML(d.date)}</td><td>${escapeHTML(d.weekday)}</td><td>${d.has_entries?money(d.sales_paise):'No entries'}</td><td>${d.has_entries?money(d.collections_paise):'No entries'}</td><td>${d.sale_count}</td></tr>`).join('');
 const days=a.weekday_recorded_averages.filter(d=>d.recorded_days).map(d=>`${escapeHTML(d.weekday)}: ${money(d.average_sales_paise)} across ${d.recorded_days} recorded day(s)`).join(' · ');
 $('analytics-history').innerHTML=`<p class="eyebrow">LAST 14 DAYS / INDIA TIME</p><h3>Your recorded activity.</h3><div class="table-wrap"><table><thead><tr><th>Date</th><th>Day</th><th>Sales</th><th>Collected</th><th>Sale entries</th></tr></thead><tbody>${rows}</tbody></table></div><p>Weekday averages on days with entries: ${days||'Not enough recorded days yet.'}</p><small>First entry: ${escapeHTML(a.first_recorded_date||'none yet')}. A day without an entry is not proof of no sales. Averages are descriptive, not a prediction.</small>`;
 if(a.festival){const f=a.festival;$('festival-result').textContent=`${f.label}: ${money(f.current.sales_paise)} recorded sales and ${f.current.sale_count} sale entries; preceding ${f.previous.start} to ${f.previous.end}: ${money(f.previous.sales_paise)}. ${comparisonText(f.comparison.sales_paise,f.previous,f.current)}. ${f.notice}`;}
}
$('festival-form').addEventListener('submit',e=>{e.preventDefault();const q=new URLSearchParams({label:$('festival-label').value,start:$('festival-start').value,end:$('festival-end').value});loadAnalytics('?'+q.toString()).catch(err=>$('festival-result').textContent=err.message);});
const renderWithLabs=renderState;renderState=function(){renderWithLabs();loadAnalytics().catch(err=>{$('analytics-summary').textContent='Could not load analytics: '+err.message;});};
loadAnalytics().catch(err=>{$('analytics-summary').textContent='Could not load analytics: '+err.message;});

// Inventory quantities are explicitly maintained by the merchant; no sales inference.
let lastGeneratedOrder='';
let stockItems=[];
let stockLoaded=false;
async function loadStock(){stockLoaded=false;const res=await fetch('/api/stock');if(!res.ok)throw Error('Could not load stock');stockItems=(await res.json()).items;stockLoaded=true;renderStock();}
function renderStock(){const el=$('stock-list');el.innerHTML=stockItems.length?`<div class="table-wrap"><table><thead><tr><th>Item</th><th>On hand</th><th>Low at</th><th>Target</th><th>Status</th></tr></thead><tbody>${stockItems.map(i=>`<tr><td>${escapeHTML(i.name)}</td><td>${i.quantity} ${escapeHTML(i.unit)}</td><td>${i.threshold}</td><td>${i.target}</td><td>${i.quantity<=i.threshold?'Low stock':'In stock'}</td></tr>`).join('')}</tbody></table></div>`:'<p>No items yet. Add stock above to see low-stock items.</p>';}
$('stock-form').addEventListener('submit',async e=>{e.preventDefault();const out=$('stock-status');const data={name:$('stock-name').value,unit:$('stock-unit').value,quantity:Number($('stock-quantity').value),threshold:Number($('stock-threshold').value),target:Number($('stock-target').value)};try{const res=await fetch('/api/stock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const v=await res.json();if(!res.ok)throw Error(v.error);out.textContent='Stock saved.';await loadStock();}catch(err){out.textContent='Could not save: '+err.message;}});
function prepareOrder(navigate=true){if(!stockLoaded){$('order-draft').value='';$('order-status').textContent='Stock is unavailable. Please reload stock before preparing an order.';return null;}const low=stockItems.filter(i=>i.quantity<=i.threshold&&i.target>i.quantity);if(!low.length){$('order-draft').value='';$('order-status').textContent='No items currently need reordering based on the levels you entered.';return false;}const lines=low.map(i=>`• ${i.name}: ${i.target-i.quantity} ${i.unit}`);$('order-draft').value=['Namaste, please share availability and price for these items:',...lines,'Thank you.'].join('\n');lastGeneratedOrder=$('order-draft').value;$('order-status').textContent='Draft prepared. Review the items and supplier number before opening WhatsApp.';if(navigate && document.body.dataset.page!=='stock')location.hash='#/stock'; return true;}
$('prepare-order').addEventListener('click',()=>prepareOrder());
$('open-whatsapp').addEventListener('click',()=>{const phone=$('supplier-phone').value.replace(/[\s()+-]/g,'');const text=$('order-draft').value.trim();if(!/^[1-9]\d{7,14}$/.test(phone)){ $('order-status').textContent='Enter a valid supplier number with country code, for example 91 followed by the Indian mobile number.';return;}if(!text){$('order-status').textContent='Prepare or write a message before opening WhatsApp.';return;}const opened=window.open('https://wa.me/'+phone+'?text='+encodeURIComponent(text),'_blank','noopener,noreferrer');$('order-status').textContent='WhatsApp was requested with your draft. Review and send it there; delivery is not confirmed.';});
loadStock().catch(err=>{$('stock-list').textContent=err.message;});
