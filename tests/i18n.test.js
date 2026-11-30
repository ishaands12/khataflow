// Every language has every string, with the same placeholders, and app.js uses no unknown keys.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
globalThis.location = { search: '' };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
require('../i18n.js');
const I = globalThis.KhataI18n;
const C = I.catalogs;
const keys = Object.keys(C.en);
const ph = s => (s.match(/\{\w+\}/g) || []).sort().join(',');
for (const lang of ['hi', 'gu', 'bn', 'ta']) {
  assert.deepEqual(Object.keys(C[lang]).sort(), [...keys].sort(), `${lang} has exactly the English keys`);
  for (const k of keys) assert.equal(ph(C[lang][k]), ph(C.en[k]), `${lang} ${k} placeholders`);
}
for (const k of Object.keys(C.hinglish)) {
  assert.ok(k in C.en, `hinglish override ${k} exists in English`);
  assert.equal(ph(C.hinglish[k]), ph(C.en[k]), `hinglish ${k} placeholders`);
}
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const used = new Set([...app.matchAll(/\bt\('([\w.]+)'/g)].map(m => m[1]));
const missing = [...used].filter(k => !k.endsWith('.') && !(k in C.en)); // 'explain.'+intent is completed at runtime
assert.deepEqual(missing, [], 'every key used by app.js is defined');
const scripts = { hi: /[ऀ-ॿ]/, gu: /[઀-૿]/, bn: /[ঀ-৿]/, ta: /[஀-௿]/ };
for (const [lang, re] of Object.entries(scripts)) assert.ok(re.test(C[lang]['order.greeting']), `${lang} supplier message is in its own script`);
console.log(`i18n: ${keys.length} keys × 6 languages, ${used.size} keys used by app.js, all present.`);
