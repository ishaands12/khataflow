'use strict';
const $ = id => document.getElementById(id);
const I18N = window.KhataI18n;
const t = (key, vars) => I18N.t(key, vars);
const locale = () => I18N.info().locale;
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
let userPickedVoice = false;
function updateVoices(){
  if(!('speechSynthesis' in window)){$('voice-note').textContent=t('voice.unavailable');return;}
  availableVoices=window.speechSynthesis.getVoices();
  const select=$('voice-choice');const previous=userPickedVoice?select.value:'';
  select.replaceChildren(new Option(t('voice.default'),''));
  const ordered=[...availableVoices].sort((a,b)=>voiceRank(b)-voiceRank(a));
  for(const v of ordered)select.add(new Option(`${v.name} · ${v.lang}`,v.voiceURI));
  if(previous && ordered.some(v=>v.voiceURI===previous))select.value=previous;
  else {const preferred=ordered.find(v=>voiceRank(v)>=60);if(preferred)select.value=preferred.voiceURI;}
  $('voice-note').textContent=ordered.length?t('voice.choose'):t('voice.none');
}
// Prefer a voice in the interface language, then Indian English, then high-quality voices.
function voiceRank(v){const lang=v.lang.toLowerCase().replace('_','-');const want=I18N.info().speech.toLowerCase();const name=v.name.toLowerCase();return (lang===want?100:lang.slice(0,2)===want.slice(0,2)?70:lang==='en-in'?30:0)+(/natural|neural|premium|enhanced/.test(name)?40:0)+(/google/.test(name)?5:0);}
function speakText(text){
  if(!voiceSound || !('speechSynthesis' in window))return;
  const u=new SpeechSynthesisUtterance(text);const selected=availableVoices.find(v=>v.voiceURI===$('voice-choice').value);
  if(selected){u.voice=selected;u.lang=selected.lang;}else u.lang=I18N.info().speech;
  u.rate=0.96;u.pitch=1;window.speechSynthesis.cancel();window.speechSynthesis.speak(u);
}
if('speechSynthesis' in window){window.speechSynthesis.addEventListener('voiceschanged',updateVoices);updateVoices();}else updateVoices();
$('voice-choice').addEventListener('change',()=>{userPickedVoice=true;});
$('voice-preview').addEventListener('click',()=>speakText(t('voice.previewText')));
const money = paise => '₹' + (Number(paise || 0) / 100).toLocaleString('en-IN', {maximumFractionDigits: 2});
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const numberValue = value => { const cleaned = String(value).replace(/,/g, '').trim(); if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null; const parts=cleaned.split('.'); const paise=Number(parts[0])*100+Number((parts[1]||'').padEnd(2,'0')); return Number.isSafeInteger(paise) && paise<=100000000000 ? paise : null; };
function renderToday(){$('today').textContent = new Intl.DateTimeFormat(locale(),{weekday:'short',day:'numeric',month:'short'}).format(new Date());}
renderToday();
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
function renderSound(){$('voice-sound').textContent=voiceSound?t('sound.on'):t('sound.off');$('voice-sound').setAttribute('aria-pressed',String(voiceSound));}
$('voice-sound').addEventListener('click',()=>{voiceSound=!voiceSound;renderSound();if(!voiceSound && 'speechSynthesis' in window)window.speechSynthesis.cancel();});
renderSound();
function renderState() {
  $('demo-notice').textContent=state.demo_data?t('demo.included'):t('demo.none');
  $('collections').textContent=money(state.today_collections_paise);
  $('outstanding').textContent=money(state.total_outstanding_paise);
  $('customer-count').textContent=t('customers.count',{n:state.customers.length});
  $('customers').innerHTML=state.customers.length?state.customers.map(c=>`<div class="customer"><span class="initial">${escapeHTML(c.name.slice(0,1).toUpperCase())}</span><div class="customer-name">${escapeHTML(c.name)}<small>${escapeHTML(t('cust.khata'))}</small></div><div class="customer-amount">${money(c.outstanding_paise)}<small>${escapeHTML(t('cust.outstanding'))}</small></div></div>`).join(''):`<p class="muted">${escapeHTML(t('cust.none'))}</p>`;
  $('recent-ledger').innerHTML=state.transactions.length?state.transactions.map(x=>`<div class="customer"><div class="customer-name">${escapeHTML(x.customer_name)}<small>${escapeHTML(x.occurred_on || (x.created_at||'').slice(0,10))} · ${escapeHTML(x.type==='sale'?t('tx.sale'):t('tx.payment'))}${/demo|seed example/i.test(x.note||'')?' · '+escapeHTML(t('tx.demo')):''}</small></div><div class="customer-amount">${x.type==='sale'?money(x.sale_paise):money(x.paid_paise)}<small>${escapeHTML(x.type==='sale'?t('tx.saleReceived',{amount:money(x.paid_paise)}):t('tx.paymentReceived'))}</small></div></div>`).join(''):`<p class="muted">${escapeHTML(t('tx.none'))}</p>`;
}
async function refresh() { const res=await fetch('/api/state'); if(!res.ok) throw new Error(t('err.ledger'));state=await res.json();renderState(); }
// Offline understanding lives in parser.js (KhataParser): six languages' numbers,
// amount roles, names, items and dates. These wrappers keep call sites small.
const normalise = text => KhataParser.normalise(text);
const isAffirmative = text => KhataParser.isAffirmative(text);
const isCancel = text => KhataParser.isCancel(text);
// Model-supplied names are entities, not search text: a full name must match fully
// and an ambiguous first name never resolves to a single customer.
function findInterpretedCustomer(name){const r=KhataParser.matchCustomer(name,state.customers);return r.match||null;}
function showReview() {
  if(!pending){$('review').hidden=true;$('review').innerHTML='';return;}
  $('review').hidden=false;
  const e=k=>escapeHTML(t(k));
  const options=state.customers.map(c=>`<option value="${c.id}" ${pending.customer_id===c.id?'selected':''}>${escapeHTML(c.name)}</option>`).join('');
  $('review').innerHTML=`<p class="eyebrow">${e('review.eyebrow')}</p><h3>${pending.type==='sale'?e('review.saleTitle'):e('review.payTitle')}</h3><p>${e('review.notSaved')}</p>${pending.assumedNoPayment?`<p id="payment-assumption">${e('review.assumed')}</p>`:''}<div class="review-grid"><label>${e('review.date')}<input id="review-occurred" type="date" value="${escapeHTML(pending.occurred||KhataParser.istToday())}"></label><label>${e('review.customer')}<select id="review-customer"><option value="">${e('review.select')}</option>${options}<option value="new" ${pending.newName?'selected':''}>${e('review.newOpt')}</option></select></label><label id="new-name-label" ${pending.newName?'':'hidden'}>${e('review.newName')}<input id="review-name" value="${escapeHTML(pending.newName||'')}" placeholder="${e('review.fullName')}"></label>${pending.type==='sale'?`<label>${e('review.sale')}<input id="review-sale" type="number" min="0" step="0.01" value="${pending.sale??''}" placeholder="${e('review.enter')}"></label>`:''}<label>${e('review.paid')}<input id="review-paid" type="number" min="0" step="0.01" value="${pending.paid??''}" placeholder="${e('review.enter')}"></label>${pending.type==='sale'?`<label>${e('review.due')}<input id="review-due" type="date" value="${escapeHTML(pending.due||'')}"></label>`:''}</div><p class="remaining" id="review-remaining"></p><div class="review-buttons"><button class="primary" id="review-confirm">${e('review.confirm')}</button><button id="review-cancel">${e('review.cancel')}</button></div>`;
  if(pending.type==='sale'){
    const container=document.createElement('div');container.id='review-items';container.innerHTML=`<p><strong>${e('review.items')}</strong> <small>${e('review.itemsNote')}</small></p><div id="review-item-rows"></div><button type="button" id="add-review-item">${e('review.addItem')}</button>`;
    $('review-remaining').before(container);
    for(const line of (pending.items||[]))addReviewItem(line);
    $('add-review-item').addEventListener('click',()=>addReviewItem({}));
  }
  const customer=$('review-customer');customer.addEventListener('change',()=>{$('new-name-label').hidden=customer.value!=='new';});
  const update=()=>{const s=numberValue($('review-sale')?.value??''), p=numberValue($('review-paid').value);$('review-remaining').textContent=pending.type==='sale' && s!==null && p!==null && p<=s?t('review.balance',{amount:money(s-p)}):t('review.check');};
  $('review-paid').addEventListener('input',()=>{pending.assumedNoPayment=false;const note=$('payment-assumption');if(note)note.remove();update();});$('review-sale')?.addEventListener('input',update);update();
  $('review-confirm').addEventListener('click',saveReview);$('review-cancel').addEventListener('click',()=>{if(savingReview){message(t('review.waitSave'));return;}pending=null;showReview();message(t('review.cancelled'));});
}
function addReviewItem(line={}){
  const row=document.createElement('div');row.className='review-grid stock-review-row';
  const matches=stockItems.filter(x=>normalise(x.name)===normalise(line.name||''));
  const matched=matches.length===1 && (!line.unit || normalise(line.unit)===normalise(matches[0].unit))?matches[0]:null;
  const id=line.stock_id||matched?.id||'';
  row.innerHTML=`<label>${escapeHTML(t('item.stock'))}<select class="review-item-select"><option value="">${escapeHTML(line.name?t('item.selectFor',{name:line.name}):t('item.select'))}</option>${stockItems.map(x=>`<option value="${x.id}" ${Number(id)===x.id?'selected':''}>${escapeHTML(t('item.available',{name:x.name,qty:x.quantity,unit:x.unit}))}</option>`).join('')}</select></label><label>${escapeHTML(t('item.qty'))}<input class="review-item-quantity" type="number" min="1" step="1" value="${escapeHTML(line.quantity??'')}"></label><button type="button" class="remove-review-item">${escapeHTML(t('item.remove'))}</button>`;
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
  if(!select || (select==='new'&&!name)){message(t('save.chooseCustomer'));return;}
  if(sale===null || paid===null || (pending.type==='sale' && (sale<=0||paid>sale)) || (pending.type==='payment'&&paid<=0)) {message(t('save.checkAmounts'));return;}
  if(!$('review-occurred').value){message(t('save.date'));return;}
  const payload={idempotency_key:pending.key,type:pending.type,occurred_on:$('review-occurred').value,sale_paise:sale,paid_paise:paid,due_date:pending.type==='sale'?$('review-due').value||null:null,note:''};
  if(pending.type==='sale'){
    payload.items=captureReviewItems().map(({stock_id,quantity})=>({stock_id,quantity}));
    if(payload.items.some(x=>!Number.isInteger(x.stock_id)||x.stock_id<=0||!Number.isInteger(x.quantity)||x.quantity<=0)){message(t('save.itemRow'));return;}
    if(new Set(payload.items.map(x=>x.stock_id)).size!==payload.items.length){message(t('save.combine'));return;}
  }
  if(select==='new')payload.customer_name=name;else payload.customer_id=Number(select);
  const btn=$('review-confirm');btn.disabled=true;savingReview=true;
  try {const res=await fetch('/api/transactions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const result=await res.json();if(!res.ok)throw new Error(result.error||'Could not save.');state=result.state;renderState();const customer=state.customers.find(c=>c.id===Number(select))||state.customers.find(c=>c.name===name);lastConfirmedCustomerId=customer?.id||null;const hadItems=payload.items?.length;pending=null;showReview();if(hadItems){await loadStock().catch(()=>{stockLoaded=false;});if(stockLoaded && (!$('order-draft').value.trim() || $('order-draft').value===lastGeneratedOrder))prepareOrder(false);}message(t('save.done',{name:customer?.name||t('save.customer'),amount:money(customer?.outstanding_paise)}), 'assistant', true);}catch(err){message(t('save.failed',{msg:err.message}));btn.disabled=false;}finally{savingReview=false;}
}
// ---------------------------------------------------------------- assistant ---
const newKey=()=>crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random();
const toRupees=paise=>paise==null?'':paise/100;
const toPaise=rupees=>rupees===''||rupees==null||Number.isNaN(Number(rupees))?null:Math.round(Number(rupees)*100);
const istToday=()=>KhataParser.istToday();
const dayLabel=iso=>{try{return new Intl.DateTimeFormat(locale(),{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(iso+'T00:00:00Z'));}catch(e){return iso;}};
const weekdayName=iso=>{try{return new Intl.DateTimeFormat(locale(),{weekday:'long',timeZone:'UTC'}).format(new Date(iso+'T00:00:00Z'));}catch(e){return '';}};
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

function customerLabel(d){const c=state.customers.find(x=>x.id===d.customer_id);if(c)return c.name;if(d.newName)return t('draft.newCustomer',{name:d.newName});return null;}
// One short, speakable confirmation in the interface language: what was understood, then only the questions that matter.
function describeDraft(d){
  const who=customerLabel(d),sale=toPaise(d.sale),paid=toPaise(d.paid);
  const when=d.occurred&&d.occurred!==istToday()?` (${dayLabel(d.occurred)})`:'';
  let line;
  if(d.type==='sale'){
    const bits=[t('draft.goods',{amount:sale!=null?money(sale):'?'})];
    if(d.items?.length)bits.push(d.items.map(i=>`${i.quantity} ${i.unit||''} ${stockName(i.stock_id)||i.name||t('draft.item')}`.replace(/\s+/g,' ').trim()).join(', '));
    if(paid!=null&&paid>0)bits.push(t('draft.got',{amount:money(paid)}));
    if(sale!=null&&paid!=null&&paid<=sale)bits.push(sale-paid>0?t('draft.balance',{amount:money(sale-paid)}):t('draft.full'));
    if(d.due&&sale!=null&&paid!=null&&sale>paid)bits.push(t('draft.until',{date:dayLabel(d.due)}));
    line=t('draft.saleLine',{who:who||t('draft.customerQ'),when,details:bits.join(' · ')});
  }else line=t('draft.paymentLine',{who:who||d.spoken||t('draft.customerQ'),when,amount:paid!=null?money(paid):'?'});
  const ask=[];
  if(!who){
    if(d.candidates?.length>1)ask.push(t('ask.which',{name:d.spoken||t('review.customer'),options:d.candidates.map(c=>c.name).join(t('ask.or'))}));
    else if(d.type==='payment'&&d.spoken)ask.push(t('ask.notFound',{name:d.spoken}));
    else ask.push(t('ask.name'));
  }
  const issues=d.issues||[];
  if(d.type==='sale'&&sale==null)ask.push(issues.includes('unclear_sale_amount')?t('ask.saleUnclear'):t('ask.sale'));
  if(paid==null)ask.push(d.type==='sale'?t('ask.paidSale'):t('ask.paidPay'));
  if(issues.includes('unclear_amount'))ask.push(t('ask.unclearAmount'));
  if(issues.includes('balance_mismatch')&&sale!=null&&paid!=null&&d.balanceSpoken!=null)ask.push(t('ask.mismatch',{sale:money(sale),paid:money(paid),diff:money(sale-paid),spoken:money(d.balanceSpoken)}));
  if(d.type==='sale'&&sale!=null&&paid!=null&&paid>sale)ask.push(t('ask.exceeds'));
  if(d.dateUnclear)ask.push(t('ask.kal'));
  if(d.items?.some(i=>!i.stock_id))ask.push(t('ask.itemMissing'));
  if(!ask.length)ask.push(d.assumedNoPayment?t('ask.saveAssumed'):t('ask.save'));
  return line+' '+ask.join(' ');
}

const CORRECTION_WORDS=/\b(nahi|nahin|galat|sorry|actually|matlab|correction|instead|not|no|wait|ruko|sahi)\b|नहीं|नही|गलत|मतलब|না|ভুল|નહીં|ના|ખોટું|இல்லை|தவறு|வேண்டாம்/;
// Apply a spoken follow-up ("nahi, 6000 aaye the", "Sharma wale", "Friday tak") to the open draft.
function applyCorrection(text){
  syncPendingFromForm();
  const p=parseLocal(text),d=pending,changes=[],low=normalise(text);
  const amounts=p.amounts||[];
  const sameCustomer=c=>c&&((c.match&&c.match.id===d.customer_id)||(!c.match&&c.spoken&&normalise(c.spoken)===normalise(d.newName||'')));
  // A complete new transaction for someone else is not a correction.
  if(amounts.length&&(p.customer.match||p.customer.isNew)&&!p.customer.previous&&!sameCustomer(p.customer)&&!CORRECTION_WORDS.test(low)&&(d.customer_id||d.newName))return ['conflict'];
  if(!d.customer_id&&d.candidates?.length>1){
    const said=low.split(/[^\p{L}\p{M}]+/u).filter(Boolean);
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
  if(d.type==='sale'&&!paidA.length&&/\b(poora|pura|poore|pure|full|sab|saare)\b|पूरा|पूरे|পুরো|પૂરા|પૂરું|முழு/.test(low)&&/(payment|paise|paisa|mil|aa|de|diye|cash|पैसे|मिल|आ|টাকা|পেলাম|પૈસા|આવ્યા|மிஞ்ச|வந்த|பணம்)/.test(low)&&d.sale!==''){d.paid=d.sale;d.assumedNoPayment=false;changes.push('paid');}
  if(d.type==='sale'&&!paidA.length&&/(udhaar|udhar|kuch nahi|koi payment nahi|nothing|उधार|कुछ नहीं|বাকিতে|ধার|পাইনি|ઉધાર|મળ્યા નથી|கடன்|வரவில்லை)/.test(low)){d.paid=0;d.assumedNoPayment=false;changes.push('paid');}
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
  const label=t('explain.'+(['sale','payment','balance','today','outgoing'].includes(p.intent)?p.intent:'unknown'));
  const out=[t('explain.as',{label})],c=p.customer;
  out.push(t('explain.customer',{value:c.match?`${c.match.name} (${c.how||t('explain.matched')})`:c.candidates.length>1?`${c.spoken} — ${c.candidates.map(x=>x.name).join(' / ')}`:c.spoken?t('explain.new',{name:c.spoken}):t('explain.none')}));
  const field={sale:'explain.fSale',paid:'explain.fPaid',balance:'explain.fBalance',due:'explain.fDue',occurred:'explain.fDate'};
  for(const ev of p.evidence)out.push(`${field[ev.field]?t(field[ev.field]):ev.field} ${ev.paise!=null?money(ev.paise):dayLabel(ev.value)} ← “${ev.words}”`);
  if(p.paid_assumed)out.push(t('explain.assumed'));
  for(const i of p.items)out.push(t('explain.item',{item:`${i.quantity} ${i.unit} ${i.name}`})+(i.stock_id?' → '+(stockName(i.stock_id)||''):t('explain.notInStock')));
  if(p.issues.length)out.push(t('explain.check',{issues:p.issues.join(', ').replace(/_/g,' ')}));
  return out.join(' · ');
}

function respondTo(p,source){
  if(p.issues.includes('invalid_amount')){message(t('reply.invalid'),'assistant',true);return;}
  if(p.issues.includes('conflicting_amounts')){message(t('reply.conflict',{amounts:p.amounts.map(x=>money(x.paise)).join(t('ask.or'))}),'assistant',true);return;}
  const today=istToday();
  if(p.intent==='today'){
    const todays=state.transactions.filter(x=>(x.occurred_on||(x.created_at||'').slice(0,10))===today);
    const sales=todays.filter(x=>x.type==='sale'),total=sales.reduce((s,x)=>s+x.sale_paise,0);
    message(t('reply.today',{n:sales.length,total:money(total),collected:money(state.today_collections_paise),due:money(state.total_outstanding_paise)}),'assistant',true);return;
  }
  if(p.intent==='balance'){
    const c=p.customer.match;
    if(!c){message(p.customer.candidates.length>1?t('ask.which',{name:p.customer.spoken,options:p.customer.candidates.map(x=>x.name).join(t('ask.or'))}):p.customer.spoken?t('reply.notInKhata',{name:p.customer.spoken}):t('reply.whichCustomer'),'assistant',true);return;}
    const cust=state.customers.find(x=>x.id===c.id);if(!cust){message(t('reply.notLoaded'));return;}
    lastConfirmedCustomerId=cust.id;
    const due=state.transactions.filter(x=>x.customer_id===cust.id&&x.due_date).sort((a,b)=>b.id-a.id)[0];
    const extra=due&&cust.outstanding_paise>0?(due.due_date<today?t('reply.overdue',{date:dayLabel(due.due_date)}):t('reply.nextDue',{date:dayLabel(due.due_date)})):'';
    message(cust.outstanding_paise>0?t('reply.balance',{name:cust.name,amount:money(cust.outstanding_paise),extra}):t('reply.clear',{name:cust.name}),'assistant',true);return;
  }
  if(p.intent==='outgoing'){message(t('reply.outgoing'),'assistant',true);return;}
  if(p.intent==='sale'||p.intent==='payment'){
    pending=draftFromParse(p,source);showReview();
    message(describeDraft(pending),'assistant',true);return;
  }
  message(t('reply.unknown'),'assistant',true);
}

async function processCommand(raw){
  const text=String(raw||'').trim();if(!text)return;
  if(assistantBusy||savingReview){message(t('reply.busy'));return;}
  message(text,'user');$('utterance').value='';
  const low=normalise(text);
  if(/(reorder|restock|supplier|order stock|stock order|सप्लायर|माल मंगवाओ|स्टॉक मंगवाओ)/.test(low)){const ready=prepareOrder();message(ready===null?t('reply.stockNotLoaded'):ready?t('reply.orderReady'):t('reply.noReorder'),'assistant',true);return;}
  if(pending){
    if(isAffirmative(text)){saveReview();return;}
    if(isCancel(text)){pending=null;showReview();message(t('reply.discarded'),'assistant',true);return;}
    const changes=applyCorrection(text);
    if(changes.includes('conflict')){message(t('reply.finishDraft'),'assistant',true);return;}
    if(changes.includes('ask')){const v=pending.ambiguousCorrection;delete pending.ambiguousCorrection;showReview();message(t('reply.saleOrPay',{amount:money(Math.round(v*100)),v}),'assistant',true);return;}
    if(changes.length){showReview();message(t('reply.changed')+' '+describeDraft(pending),'assistant',true);return;}
    message(t('reply.draftOpen'),'assistant',true);return;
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
const flowHintKey=(()=>{const ua=navigator.userAgent;if(/iPhone|iPad|iPod/i.test(ua))return 'flow.ios';if(/Android/i.test(ua))return 'flow.android';if(/Mac/i.test(ua))return 'flow.mac';if(/Windows/i.test(ua))return 'flow.win';return 'flow.other';})();
const flowHint=()=>t(flowHintKey);
function flowHelp(note){$('wispr-help').textContent=note||(autoSend?t('flow.auto',{hint:flowHint()}):t('flow.manual',{hint:flowHint()}));}
function insertedText(before,now){let a=0;while(a<before.length&&a<now.length&&before[a]===now[a])a++;let b=0;while(b<before.length-a&&b<now.length-a&&before[before.length-1-b]===now[now.length-1-b])b++;return now.slice(a,now.length-b);}
function armFlow(){
  clearTimeout(flow.timer);flow.timer=setTimeout(fireFlow,FLOW_DELAY);
  const pill=$('flow-pill'),bar=pill.querySelector('.flow-pill-bar');
  pill.hidden=false;bar.style.animation='none';void bar.offsetWidth;bar.style.animation=`kf-fill ${FLOW_DELAY}ms linear forwards`;
}
function cancelFlow(reason){
  const wasArmed=Boolean(flow.timer);clearTimeout(flow.timer);flow.timer=null;$('flow-pill').hidden=true;
  if(wasArmed&&reason==='edit')flowHelp(t('flow.paused'));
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
  if(dictated&&now.trim()){if(autoSend)armFlow();else flowHelp(t('flow.got'));}
  else cancelFlow('edit');
});
utterance.addEventListener('keydown',e=>{if(e.key==='Escape'&&flow.timer){e.preventDefault();cancelFlow('edit');}});
utterance.addEventListener('pointerdown',()=>{if(flow.timer)cancelFlow('edit');});
utterance.addEventListener('focus',()=>{document.body.classList.add('flow-ready');flowHelp();});
utterance.addEventListener('blur',()=>document.body.classList.remove('flow-ready'));
$('flow-cancel').addEventListener('click',()=>{cancelFlow('edit');utterance.focus();});
$('flow-autosend').checked=autoSend;
$('flow-autosend').addEventListener('change',e=>{autoSend=e.target.checked;try{localStorage.setItem('kf-autosend',autoSend?'1':'0');}catch(err){}if(!autoSend)cancelFlow();flowHelp();});
$('wispr-focus').addEventListener('click',()=>{utterance.focus();flowHelp(autoSend?t('flow.ready',{hint:flowHint()}):t('flow.readyManual',{hint:flowHint()}));});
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
  if(autoSend)armFlow();else flowHelp(t('flow.got'));
});
flowHelp();
for(const [id,type] of [['manual-sale','sale'],['manual-payment','payment']]) $(id).addEventListener('click',()=>{if(pending || assistantBusy || savingReview){message(t('manual.wait'));return;}pending={key:crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random(),type,customer_id:null,sale:'',paid:'',due:''};showReview();$('review').scrollIntoView({behavior:'smooth',block:'nearest'});message(t('manual.enter'));});
document.querySelectorAll('.example').forEach(b=>b.addEventListener('click',()=>{processCommand(b.dataset.value);if(window.matchMedia&&matchMedia('(pointer:fine)').matches)$('utterance').focus({preventScroll:true});}));
const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
function renderMic(){
  if(!Speech){$('mic-title').textContent=t('mic.unavailable');$('mic-status').textContent=t('mic.useSupported');return;}
  if(listening){$('mic-title').textContent=t('mic.listening');$('mic-status').textContent=t('mic.speak');}
  else{$('mic-title').textContent=t('mic.title');$('mic-status').textContent=t('mic.status');}
}
if(Speech){
  recognition=new Speech();recognition.lang=I18N.info().speech;recognition.interimResults=false;recognition.maxAlternatives=1;
  recognition.onstart=()=>{listening=true;$('mic').classList.add('listening');renderMic();};
  recognition.onend=()=>{listening=false;$('mic').classList.remove('listening');renderMic();};
  recognition.onresult=e=>processCommand(e.results[0][0].transcript);
  recognition.onerror=e=>{message(t('mic.error',{err:e.error}));};
  $('mic').addEventListener('click',()=>{try{if(listening)recognition.stop();else recognition.start();}catch(e){message(t('mic.busy'));}});
}else{$('mic').addEventListener('click',()=>message(t('mic.noSupport')));}
renderMic();
refresh().catch(e=>{message(t('err.reload',{msg:e.message}));$('customers').innerHTML=`<p class="muted">${escapeHTML(t('err.unableLedger'))}</p>`;});

// Transparent, locally computed feature labs. They never change the ledger.
function renderLabs() {
  const cash = $('cashflow-panel')?.querySelector('.lab-placeholder');
  if (cash && window.KhataScenarios) {
    const chosen=$('scenario-customer')?.value||'';
    cash.innerHTML = `<label for="scenario-customer">${escapeHTML(t('cash.whatIf'))}</label><select id="scenario-customer"><option value="">${escapeHTML(t('cash.noExclude'))}</option>${state.customers.map(c=>`<option value="${c.id}" ${String(c.id)===chosen?'selected':''}>${escapeHTML(c.name)}</option>`).join('')}</select><div id="scenario-results" aria-live="polite"></div>`;
    const render = () => { const result=KhataScenarios.cashScenario(state,{days:14,excludedCustomerId:$('scenario-customer').value || null}); $('scenario-results').innerHTML=`<div class="cash-metrics"><div><span>${escapeHTML(t('cash.pastDue'))}</span><strong>${money(result.overdue_paise)}</strong><small>${escapeHTML(t('cash.pastDueSub'))}</small></div><div><span>${escapeHTML(t('cash.due14'))}</span><strong>${money(result.due_in_window_paise)}</strong><small>${escapeHTML(t('cash.due14Sub'))}</small></div><div><span>${escapeHTML(t('cash.unclear'))}</span><strong>${money(result.unallocated_paise)}</strong><small>${escapeHTML(t('cash.unclearSub'))}</small></div></div><p class="cash-excluded">${escapeHTML(result.excluded_paise?t('cash.excluded',{amount:money(result.excluded_paise)}):t('cash.noneExcluded'))}</p><p class="cash-explain">${escapeHTML(t('cash.explain'))}</p>`; };
    $('scenario-customer').addEventListener('change',render); render();
  }
  const lab=$('speech-lab')?.querySelector('.lab-placeholder');
  if (lab) {
    const draft=$('lab-transcript')?.dataset.edited?$('lab-transcript').value:I18N.example(0);
    lab.innerHTML=`<label for="lab-transcript">${escapeHTML(t('sp.transcript'))}</label><textarea id="lab-transcript" rows="3"></textarea><button id="lab-check" type="button">${escapeHTML(t('sp.inspect'))}</button><button id="lab-match" type="button">${escapeHTML(t('sp.match'))}</button><div id="lab-result" aria-live="polite"></div><small>${escapeHTML(t('sp.note'))}</small>`;
    $('lab-transcript').value=draft;$('lab-transcript').addEventListener('input',e=>{e.target.dataset.edited='1';});
    $('lab-check').addEventListener('click',()=>{$('lab-result').textContent=explainParse(parseLocal($('lab-transcript').value));});
    $('lab-match').addEventListener('click',async()=>{try{const r=await reviewAPI('/api/resolve',$('lab-transcript').value);$('lab-result').textContent=r.candidates.length?t('sp.candidates',{list:r.candidates.map(c=>c.name+' ('+c.reasons.join(', ')+')').join(' · ')}):t('sp.noMatch');}catch(e){$('lab-result').textContent=e.message;}});
  }
}
const originalRenderState = renderState;
renderState = function(){ originalRenderState(); renderLabs(); };
// refresh() is asynchronous; also initialise after the initial request if it already completed.
if (state.customers.length) renderLabs();

async function reviewAPI(path,text){const res=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})});const body=await res.json();if(!res.ok)throw Error(body.error||t('err.review'));return body;}
function mountEvidence(){
 const panel=$('reconcile-panel')?.querySelector('.lab-placeholder'); if(!panel)return;
 const draft=$('evidence-text')?.value||'Meena Gupta payment ₹2000';
 panel.innerHTML=`<label for="evidence-text">${escapeHTML(t('ev.paste'))}</label><textarea id="evidence-text" rows="3"></textarea><button id="evidence-check" type="button">${escapeHTML(t('ev.compare'))}</button><div id="evidence-result" aria-live="polite"></div><small>${escapeHTML(t('ev.note'))}</small>`;
 $('evidence-text').value=draft;
 $('evidence-check').addEventListener('click',async()=>{const out=$('evidence-result');out.textContent=t('ev.checking');try{const r=await reviewAPI('/api/reconcile',$('evidence-text').value);out.textContent=(r.message||t('ev.review'))+' '+(r.candidates||[]).map(c=>`${c.customer_name}: ${money(c.paid_paise)} (${c.reasons.join(', ')})`).join(' · ');}catch(e){out.textContent=e.message;}});
}
mountEvidence();
// Mercury 2 is used when a key is configured; the offline engine always runs and is the fallback.
function renderEngineNote(){
  let el=$('engine-note');
  if(!el){el=document.createElement('p');el.className='microcopy';el.id='engine-note';$('command-form').parentElement.append(el);}
  el.textContent=(capabilities.mercury?t('engine.mercury'):t('engine.offline'))+(capabilities.hosted_demo?' '+t('engine.hosted'):'');
}
fetch('/api/capabilities').then(r=>r.json()).then(c=>{capabilities=c;renderEngineNote();}).catch(()=>{});

// Metrics cover only explicitly recorded ledger entries, never estimated business activity.
function comparisonText(c,priorPeriod,currentPeriod){if(currentPeriod && !currentPeriod.entry_count)return t('cmp.noEntries');if(!priorPeriod.history_reaches_start || !priorPeriod.entry_count)return t('cmp.noBaseline');if(c.percent_change===null)return c.baseline==='both_zero'?t('cmp.bothZero'):t('cmp.prevZero');return t('cmp.pct',{pct:`${c.percent_change>0?'+':''}${c.percent_change}`});}
function analyticsCard(title,period,compare,previous,detail){return `<article class="lab-card"><p class="eyebrow">${escapeHTML(title)}</p><h3>${money(period.sales_paise)}</h3><p>${escapeHTML(t('an.recorded',{n:period.sale_count}))}</p><p>${escapeHTML(t('an.collected',{amount:money(period.collections_paise)}))}</p><small>${escapeHTML(comparisonText(compare.sales_paise,previous,period))}. ${escapeHTML(detail)}</small></article>`;}
let lastAnalyticsQuery='';
async function loadAnalytics(query=lastAnalyticsQuery){
 lastAnalyticsQuery=query;
 const res=await fetch('/api/analytics'+query);const a=await res.json();if(!res.ok)throw Error(a.error||'Analytics unavailable');
 $('analytics-summary').innerHTML=analyticsCard(t('an.today'),a.today_period,a.day_comparison,a.yesterday_period,t('an.todayDetail'))+analyticsCard(t('an.week'),a.last_complete_7_days,a.week_comparison,a.previous_7_days,t('an.weekDetail',{start:a.last_complete_7_days.start,end:a.last_complete_7_days.end}));
 const rows=a.daily.map(d=>`<tr><td>${escapeHTML(d.date)}</td><td>${escapeHTML(weekdayName(d.date)||d.weekday)}</td><td>${d.has_entries?money(d.sales_paise):escapeHTML(t('an.noEntries'))}</td><td>${d.has_entries?money(d.collections_paise):escapeHTML(t('an.noEntries'))}</td><td>${d.sale_count}</td></tr>`).join('');
 const sample=a.daily.reduce((m,d)=>(m[d.weekday]=d.date,m),{});
 const days=a.weekday_recorded_averages.filter(d=>d.recorded_days).map(d=>t('an.weekdayAvg',{day:sample[d.weekday]?weekdayName(sample[d.weekday]):d.weekday,amount:money(d.average_sales_paise),n:d.recorded_days})).join(' · ');
 $('analytics-history').innerHTML=`<p class="eyebrow">${escapeHTML(t('an.histEyebrow'))}</p><h3>${escapeHTML(t('an.histTitle'))}</h3><div class="table-wrap"><table><thead><tr><th>${escapeHTML(t('an.thDate'))}</th><th>${escapeHTML(t('an.thDay'))}</th><th>${escapeHTML(t('an.thSales'))}</th><th>${escapeHTML(t('an.thCollected'))}</th><th>${escapeHTML(t('an.thEntries'))}</th></tr></thead><tbody>${rows}</tbody></table></div><p>${escapeHTML(t('an.weekdayLine',{list:days||t('an.notEnough')}))}</p><small>${escapeHTML(t('an.first',{date:a.first_recorded_date||t('an.noneYet')}))}</small>`;
 if(a.festival){const f=a.festival;$('festival-result').textContent=t('an.festival',{label:f.label,amount:money(f.current.sales_paise),n:f.current.sale_count,start:f.previous.start,end:f.previous.end,prev:money(f.previous.sales_paise),cmp:comparisonText(f.comparison.sales_paise,f.previous,f.current)})+' '+f.notice;}
}
$('festival-form').addEventListener('submit',e=>{e.preventDefault();const q=new URLSearchParams({label:$('festival-label').value,start:$('festival-start').value,end:$('festival-end').value});loadAnalytics('?'+q.toString()).catch(err=>$('festival-result').textContent=err.message);});
const renderWithLabs=renderState;renderState=function(){renderWithLabs();loadAnalytics().catch(err=>{$('analytics-summary').textContent=t('an.error',{msg:err.message});});};
loadAnalytics().catch(err=>{$('analytics-summary').textContent=t('an.error',{msg:err.message});});

// Inventory quantities are explicitly maintained by the merchant; no sales inference.
let lastGeneratedOrder='';
let stockItems=[];
let stockLoaded=false;
async function loadStock(){stockLoaded=false;const res=await fetch('/api/stock');if(!res.ok)throw Error(t('st.loadErr'));stockItems=(await res.json()).items;stockLoaded=true;renderStock();}
function renderStock(){const el=$('stock-list');const e=k=>escapeHTML(t(k));el.innerHTML=stockItems.length?`<div class="table-wrap"><table><thead><tr><th>${e('stock.item')}</th><th>${e('stock.onhand')}</th><th>${e('stock.low')}</th><th>${e('stock.target')}</th><th>${e('st.status')}</th></tr></thead><tbody>${stockItems.map(i=>`<tr><td>${escapeHTML(i.name)}</td><td>${i.quantity} ${escapeHTML(i.unit)}</td><td>${i.threshold}</td><td>${i.target}</td><td>${i.quantity<=i.threshold?e('st.lowStock'):e('st.inStock')}</td></tr>`).join('')}</tbody></table></div>`:`<p>${e('st.empty')}</p>`;}
$('stock-form').addEventListener('submit',async e=>{e.preventDefault();const out=$('stock-status');const data={name:$('stock-name').value,unit:$('stock-unit').value,quantity:Number($('stock-quantity').value),threshold:Number($('stock-threshold').value),target:Number($('stock-target').value)};try{const res=await fetch('/api/stock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const v=await res.json();if(!res.ok)throw Error(v.error);out.textContent=t('st.saved');await loadStock();}catch(err){out.textContent=t('save.failed',{msg:err.message});}});
// The supplier message is written in the merchant's interface language.
function prepareOrder(navigate=true){if(!stockLoaded){$('order-draft').value='';$('order-status').textContent=t('st.unavailable');return null;}const low=stockItems.filter(i=>i.quantity<=i.threshold&&i.target>i.quantity);if(!low.length){$('order-draft').value='';$('order-status').textContent=t('st.noReorder');return false;}const lines=low.map(i=>`• ${i.name}: ${i.target-i.quantity} ${i.unit}`);$('order-draft').value=[t('order.greeting'),...lines,t('order.thanks')].join('\n');lastGeneratedOrder=$('order-draft').value;$('order-status').textContent=t('order.prepared');if(navigate && document.body.dataset.page!=='stock')location.hash='#/stock'; return true;}
$('prepare-order').addEventListener('click',()=>prepareOrder());
$('open-whatsapp').addEventListener('click',()=>{const phone=$('supplier-phone').value.replace(/[\s()+-]/g,'');const text=$('order-draft').value.trim();if(!/^[1-9]\d{7,14}$/.test(phone)){ $('order-status').textContent=t('order.badPhone');return;}if(!text){$('order-status').textContent=t('order.empty');return;}window.open('https://wa.me/'+phone+'?text='+encodeURIComponent(text),'_blank','noopener,noreferrer');$('order-status').textContent=t('order.requested');});
loadStock().catch(err=>{$('stock-list').textContent=err.message;});

// ---------------------------------------------------------------- language ---
// One switch changes the interface, the assistant's replies and voice, the browser
// microphone's language, dates and the supplier message. Open drafts are kept.
const langSelect=$('lang-select');
for(const l of I18N.LANGS)langSelect.add(new Option(l.label,l.code));
langSelect.value=I18N.lang;
langSelect.addEventListener('change',()=>I18N.setLang(langSelect.value));
document.addEventListener('kf:lang',()=>{
  langSelect.value=I18N.lang;
  if(recognition){if(listening)recognition.stop();recognition.lang=I18N.info().speech;}
  userPickedVoice=false;updateVoices();renderToday();renderSound();renderMic();flowHelp();renderEngineNote();
  renderState();renderStock();mountEvidence();
  if(pending){syncPendingFromForm();showReview();}
  if(stockLoaded&&$('order-draft').value&&$('order-draft').value===lastGeneratedOrder)prepareOrder(false);
  message(t('lang.changed'),'assistant',true);
});
I18N.apply();
