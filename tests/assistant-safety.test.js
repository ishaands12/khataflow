const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'app.js'), 'utf8');
const numberSource=source.match(/const numberValue = value => [^\n]+/)[0];
const numberValue=new Function(numberSource+';return numberValue;')();
assert.equal(numberValue('12.34'),1234);
assert.equal(numberValue('12.345'),null);
assert.equal(numberValue('1e3'),null);
assert.equal(numberValue('-1'),null);
// Name resolution now lives in parser.js; app.js delegates to it.
const KhataParser=require('../parser.js');
const find=name=>KhataParser.matchCustomer(name,customers).match;
const customers=[{id:1,name:'Ramesh Sharma'},{id:2,name:'Ramesh Kumar'},{id:3,name:'Meena Gupta'}];
assert.equal(find('Ramesh Sharma').id,1,'full name should resolve despite shared first name');
assert.equal(find('Ramesh'),null,'ambiguous first name must not resolve');
assert.equal(KhataParser.matchCustomer('Ramesh',customers).candidates.length,2,'ambiguous first name returns both candidates');
assert.equal(find('Ramesh Jain'),null,'unknown full name must not be mapped to a different customer');
assert.equal(find('Meena').id,3,'unique first name can be reviewed');
assert.equal(find('रमेश शर्मा').id,1,'Devanagari spelling resolves to the Latin record');
assert.equal(find('Ramesh bhai Sharma ji').id,1,'honorifics are ignored');
assert.ok(/KhataParser\.matchCustomer/.test(source),'app.js resolves model names through the shared matcher');
const orderSource=source.slice(source.indexOf('function prepareOrder('),source.indexOf("$('prepare-order').addEventListener"));
function runOrder(loaded,items,oldDraft){
 const elements={'order-draft':{value:oldDraft},'order-status':{textContent:''}};
 const fn=new Function('stockLoaded','stockItems','$','voiceMode','document','location','t','let lastGeneratedOrder="";'+orderSource+';return prepareOrder();');
 const result=fn(loaded,items,id=>elements[id],false,{body:{dataset:{page:'stock'}}},{hash:''},k=>k);
 return {result,...elements};
}
let order=runOrder(false,[],'stale order');
assert.equal(order.result,null);assert.equal(order['order-draft'].value,'');
order=runOrder(true,[{name:'Rice',quantity:10,threshold:5,target:20}],'stale order');
assert.equal(order.result,false);assert.equal(order['order-draft'].value,'');
order=runOrder(true,[{name:'Rice',quantity:2,threshold:5,target:20,unit:'kg'}],'');
assert.equal(order.result,true);assert.match(order['order-draft'].value,/Rice: 18 kg/);
console.log('Assistant identity and supplier-draft safety checks passed.');
