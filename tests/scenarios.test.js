'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../scenarios.js');
const {cashScenario, scoreFixtures}=globalThis.KhataScenarios;
test('cash buckets distinguish overdue, due, future, unallocated and excluded without changing inputs',()=>{
 const state={customers:[{id:1,name:'A',outstanding_paise:10000},{id:2,name:'B',outstanding_paise:20000},{id:3,name:'C',outstanding_paise:30000},{id:4,name:'D',outstanding_paise:40000}],transactions:[
  {customer_id:1,type:'sale',sale_paise:10000,paid_paise:0,due_date:'2026-11-28'},
  {customer_id:2,type:'sale',sale_paise:25000,paid_paise:5000,due_date:'2026-12-13'},
  {customer_id:3,type:'sale',sale_paise:30000,paid_paise:0,due_date:'2026-12-14'},
  {customer_id:4,type:'sale',sale_paise:45000,paid_paise:0,due_date:'2026-12-01'}]};
 const original=JSON.stringify(state);const r=cashScenario(state,{today:'2026-11-29',days:14,excludedCustomerId:2});
 assert.equal(r.overdue_paise,10000);assert.equal(r.due_in_window_paise,0);assert.equal(r.excluded_paise,20000);
 assert.equal(r.later_paise,30000);assert.equal(r.unallocated_paise,40000);assert.equal(r.total_outstanding_paise,100000);
 assert.equal(r.rows[3].due_date,null);assert.equal(JSON.stringify(state),original);
});
test('multiple entries and capped history do not imply invoice allocation',()=>{
 const one={customers:[{id:1,name:'A',outstanding_paise:5000}],transactions:[{customer_id:1,type:'sale',sale_paise:10000,paid_paise:0,due_date:'2026-12-01'},{customer_id:1,type:'payment',paid_paise:5000}]};
 assert.equal(cashScenario(one,{today:'2026-11-29'}).unallocated_paise,5000);
 const capped={customers:[{id:1,name:'A',outstanding_paise:10000}],transactions:[{customer_id:1,type:'sale',sale_paise:10000,paid_paise:0,due_date:'2026-12-01'},...Array.from({length:99},()=>({customer_id:999,type:'payment'}))]};
 assert.equal(cashScenario(capped,{today:'2026-11-29'}).unallocated_paise,10000);
});
test('fixture scores are only over labelled fields',()=>{
 const s=scoreFixtures([{gold:{customer:'A',paid_paise:500},predicted:{customer:'A',paid_paise:600}},{gold:{customer:'B'},predicted:{customer:'C'}}]);
 assert.deepEqual(s.results.customer,{correct:1,total:2,accuracy:.5});
 assert.deepEqual(s.results.paid_paise,{correct:0,total:1,accuracy:0});
 assert.equal(s.results.sale_paise.accuracy,null);
});
