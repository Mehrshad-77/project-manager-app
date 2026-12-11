// UI test of the shahran «عملیات تحکیم» tab (jsdom). Usage: npm install --no-save jsdom && node tests/tahkim.ui.test.js
// Loads frontend/tahkim.js with the real frontend/jalali.js and a fake /api/shahran/workers; needs no server and no data.
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'frontend', f), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let checks = 0, failures = 0;
const check = (name, cond, extra) => { checks++; if (!cond) { failures++; console.log('FAIL:', name, extra === undefined ? '' : JSON.stringify(extra)); } };

const WORKERS = [{ worker_id: 1, full_name: 'Ali' }, { worker_id: 2, full_name: 'Hasan' }, { worker_id: 3, full_name: 'Mina' },
  { worker_id: 4, full_name: 'Reza' }, { worker_id: 5, full_name: 'Zed' }];   // the API answers in name order
let list = WORKERS, down = false;
const calls = [], sent = [];          // every request the page makes: {method, url, body}
let store = [], nextId = 1, failNext = null, confirmAnswer = true;   // the fake database of saved rows
const dom = new JSDOM('<body></body>', { runScripts: 'outside-only' });
const w = dom.window;
w.confirm = () => confirmAnswer;
const reply = (status, data) => ({ ok: status < 400, status, json: async () => data });
w.fetch = async (url, o = {}) => {   // /api/shahran/workers and the saved rows (tahkim-rows), like the real server
  const method = o.method || 'GET', body = o.body ? JSON.parse(o.body) : undefined;
  calls.push({ method, url, body });
  if (down) throw new Error('offline');
  if (url === '/api/shahran/workers') return reply(200, list);
  if (method !== 'GET' && failNext) { const f = failNext; failNext = null; return reply(f.status, { detail: f.detail || 'x' }); }
  const names = (ids) => ids.slice().sort((a, b) => list.find((x) => x.worker_id === a).full_name.localeCompare(list.find((x) => x.worker_id === b).full_name));
  const id = Number(url.split('/')[4]);
  if (url === '/api/shahran/tahkim-rows' && method === 'GET') return reply(200, store);
  if (url === '/api/shahran/tahkim-rows' && method === 'POST') { const r = { row_id: nextId++, ...body, worker_ids: names(body.worker_ids) }; delete r.count; store.push(r); return reply(201, r); }
  const i = store.findIndex((x) => x.row_id === id);
  if (i < 0) return reply(404, { detail: 'row not found' });
  if (method === 'PUT') { store[i] = { row_id: id, ...body, worker_ids: names(body.worker_ids) }; delete store[i].count; return reply(200, store[i]); }
  if (method === 'DELETE') { store.splice(i, 1); return { ok: true, status: 204 }; }
  return reply(500, {});
};
w.HTMLFormElement.prototype.submit = function () {   // jsdom cannot submit forms: record what the page would post
  sent.push({ method: this.method, action: this.getAttribute('action'), target: this.target, data: this.elements.data.value, inDom: this.isConnected });
};
w.eval(src('jalali.js')); w.eval(src('tahkim.js'));
const d = w.document, $ = (s, r = d) => r.querySelector(s), $$ = (s, r = d) => [...r.querySelectorAll(s)];
const text = (e) => e.textContent.replace(/\s+/g, ' ').trim();
const fire = (e, type) => e.dispatchEvent(new w.Event(type, { bubbles: true, cancelable: true }));

(async () => {
  const card = w.TahkimCard.create(); d.body.append(card.node);
  const root = card.node;
  const tables = $$('table', root);
  const rowEls = () => $$('tbody tr', tables[0]);
  const depEls = () => $$('tbody tr', tables[1]);
  const cell = (tr, i) => text(tr.children[i]);
  const set = (tr, name, v) => { const e = $(`[name=${name}]`, tr); e.value = v; fire(e, 'input'); };
  const op = (tr, v) => { const e = $('[name=tahkim_operation]', tr); e.value = v; fire(e, 'change'); };
  const pick = (tr, name) => { const s = $('[name=tahkim_worker]', tr); s.value = [...s.options].find((o) => text(o) === name).value; fire(s, 'change'); };
  const chips = (tr) => $$('.chip', tr).map((c) => c.firstChild.textContent);
  const options = (sel) => [...sel.options].map(text).join('|');
  const rowMsg = () => text($$('.msg', root)[0]), depMsg = () => text($$('.msg', root)[1]);
  const buttons = () => $$('button', root).filter((b) => text(b) === 'دانلود Excel');
  const fill = (tr, names, count, operation, metrage, price) => {
    names.forEach((n) => pick(tr, n)); set(tr, 'tahkim_count', count); op(tr, operation); set(tr, 'tahkim_metrage', metrage); set(tr, 'tahkim_price', price);
  };
  const dep = () => depEls().map((tr) => [...tr.children].map((c, i) => (i === 3 || i === 4 ? $('input', c).value : text(c))));

  // ---------- before the workers arrive, then the first load ----------
  check('two cards with the headings the person asked for', $$('section > h2', root).map(text).join('|') === 'عملیات‌های انجام شده|واریزی شاتکریت', $$('h2', root).map(text));
  check('nothing is fetched until load()', calls.length === 0);
  await card.load();
  check('load() asks the server for the workers and the saved rows', calls.map((c) => c.url).join() === '/api/shahran/workers,/api/shahran/tahkim-rows', calls);
  check('first table: the 8 columns in the asked order (+ a delete column)', $$('thead th', tables[0]).map(text).join('|') === 'ردیف|اسامی نفرات|تعداد نفرات|عملیات|متراژ|قیمت هر متر|قیمت کل|سهم هر نفر|', $$('thead th', tables[0]).map(text));
  check('second table: the 7 columns in the asked order (the two advances sit before کسورات کل)', $$('thead th', tables[1]).map(text).join('|') === 'کارگر|عملیات‌های انجام شده|مبلغ کارکرد کل|مساعده شخصی|مساعده اتاق|کسورات کل|مبلغ قابل پرداخت');
  check('starts with one empty row, numbered ۱, and no error shown', rowEls().length === 1 && cell(rowEls()[0], 0) === '۱' && rowMsg() === '' && rowEls()[0].children.length === 9);
  check('operation choice: مش بندی or شات (and nothing chosen yet)', options($('[name=tahkim_operation]', rowEls()[0])) === '—|مش بندی|شات' && $('[name=tahkim_operation]', rowEls()[0]).value === '');
  check('names list offers every worker', options($('[name=tahkim_worker]', rowEls()[0])) === 'افزودن کارگر…|Ali|Hasan|Mina|Reza|Zed');
  check('second table lists ALL workers in order, with nothing earned yet', dep().map((r) => r[0]).join('|') === 'Ali|Hasan|Mina|Reza|Zed' && dep().every((r) => r[1] === '—' && r[2] === '۰' && r[5] === '۰' && r[6] === '۰'), dep());
  check('the two computed boxes of a row are not editable (no inputs)', $$('input', rowEls()[0].children[6]).length === 0 && $$('input', rowEls()[0].children[7]).length === 0 && $$('input', depEls()[0].children[6]).length === 0);
  check('مساعده شخصی and مساعده اتاق are fillable boxes, but کسورات کل is not', depEls().every((tr) => $$('input', tr.children[3]).length === 1 && $$('input', tr.children[4]).length === 1 && $$('input', tr.children[5]).length === 0));

  // ---------- row 1: 4 names, 62 m x 300,000 = 18,600,000, 4,650,000 each ----------
  const r1 = rowEls()[0];
  pick(r1, 'Ali'); pick(r1, 'Reza'); pick(r1, 'Hasan'); pick(r1, 'Zed');
  check('chosen workers become chips in the order chosen, and leave the list', chips(r1).join() === 'Ali,Reza,Hasan,Zed' && options($('[name=tahkim_worker]', r1)) === 'افزودن کارگر…|Mina', [chips(r1), options($('[name=tahkim_worker]', r1))]);
  set(r1, 'tahkim_count', '3'); op(r1, 'mesh'); set(r1, 'tahkim_metrage', '62'); set(r1, 'tahkim_price', '300000');
  check('count 3 with 4 names: Farsi message at once, nothing computed', rowMsg() === 'ردیف ۱: تعداد نفرات (۳) با تعداد کارگران انتخاب‌شده (۴) برابر نیست.' && cell(r1, 6) === '—' && cell(r1, 7) === '—', [rowMsg(), cell(r1, 6)]);
  check('and nothing is counted in the second table', dep().every((r) => r[2] === '۰'));
  set(r1, 'tahkim_count', '۵');
  check('count 5 with 4 names is refused too', rowMsg().includes('(۵)') && rowMsg().includes('(۴)'), rowMsg());
  set(r1, 'tahkim_count', '۴');
  check('count ۴ (Farsi digits) matches: message gone, قیمت کل and سهم هر نفر computed', rowMsg() === '' && cell(r1, 6) === '۱۸٬۶۰۰٬۰۰۰' && cell(r1, 7) === '۴٬۶۵۰٬۰۰۰', [rowMsg(), cell(r1, 6), cell(r1, 7)]);
  $$('.chip button', r1)[3].click();   // remove Zed
  check('removing a name puts it back in the list and the count no longer matches', chips(r1).join() === 'Ali,Reza,Hasan' && options($('[name=tahkim_worker]', r1)) === 'افزودن کارگر…|Mina|Zed' && rowMsg().includes('(۴)') && rowMsg().includes('(۳)') && cell(r1, 7) === '—', rowMsg());
  pick(r1, 'Zed');
  check('adding it again fixes it', rowMsg() === '' && cell(r1, 7) === '۴٬۶۵۰٬۰۰۰');
  check('second table: each of the four got 4,650,000 from row ۱ and Mina nothing', JSON.stringify(dep().map((r) => [r[0], r[1], r[2]])) ===
    JSON.stringify([['Ali', '۱', '۴٬۶۵۰٬۰۰۰'], ['Hasan', '۱', '۴٬۶۵۰٬۰۰۰'], ['Mina', '—', '۰'], ['Reza', '۱', '۴٬۶۵۰٬۰۰۰'], ['Zed', '۱', '۴٬۶۵۰٬۰۰۰']]), dep());

  // ---------- rows 2 and 3: halves round up; one worker can be in many rows ----------
  $$('button', root).find((b) => text(b) === 'افزودن ردیف').click();
  const r2 = rowEls()[1];
  check('افزودن ردیف adds a numbered empty row', rowEls().length === 2 && cell(r2, 0) === '۲');
  fill(r2, ['Ali', 'Reza'], '2', 'shot', '۱۰٫۵', '1000001');   // 10.5 x 1,000,001 = 10,500,010.5 -> 10,500,011; half = 5,250,006
  check('decimal metrage (٫): total and share round half up', cell(r2, 6) === '۱۰٬۵۰۰٬۰۱۱' && cell(r2, 7) === '۵٬۲۵۰٬۰۰۶' && rowMsg() === '', [cell(r2, 6), cell(r2, 7)]);
  $$('button', root).find((b) => text(b) === 'افزودن ردیف').click();
  const r3 = rowEls()[2];
  fill(r3, ['Ali'], '1', 'mesh', '0.001', '500');                   // 0.5 -> 1
  check('0.001 x 500 = 0.5 rounds up to 1', cell(r3, 6) === '۱' && cell(r3, 7) === '۱', [cell(r3, 6), cell(r3, 7)]);
  check('second table: row numbers and sums per worker', JSON.stringify(dep().map((r) => [r[1], r[2]])) ===
    JSON.stringify([['۱، ۲، ۳', '۹٬۹۰۰٬۰۰۷'], ['۱', '۴٬۶۵۰٬۰۰۰'], ['—', '۰'], ['۱، ۲', '۹٬۹۰۰٬۰۰۶'], ['۱', '۴٬۶۵۰٬۰۰۰']]), dep());
  check('without deductions the payable amount equals the amount earned', dep().every((r) => r[6] === r[2] && r[5] === '۰'), dep());

  // ---------- the two advances: کسورات کل is their sum ----------
  const adv = (name, personal, room) => {
    const tr = depEls().find((t) => cell(t, 0) === name);
    [[3, personal], [4, room]].forEach(([i, v]) => { if (v === undefined) return; const e = $('input', tr.children[i]); e.value = v; fire(e, 'input'); });
    return tr;
  };
  let tr = adv('Ali', '۴۰۰٬۰۰۷', '500000');
  check('کسورات کل = مساعده شخصی + مساعده اتاق (400,007 + 500,000)', cell(tr, 5) === '۹۰۰٬۰۰۷', cell(tr, 5));
  check('مبلغ قابل پرداخت = کارکرد کل − کسورات کل (9,900,007 − 900,007)', cell(tr, 6) === '۹٬۰۰۰٬۰۰۰', cell(tr, 6));
  adv('Ali', undefined, '');
  check('an empty advance counts as 0', cell(tr, 5) === '۴۰۰٬۰۰۷' && cell(tr, 6) === '۹٬۵۰۰٬۰۰۰', [cell(tr, 5), cell(tr, 6)]);
  adv('Ali', undefined, '500000');
  adv('Reza', '2', '4'); adv('Zed', '4000000', '650000');
  check('Reza 9,900,006 − (2+4) and Zed 4,650,000 − (4,000,000+650,000) (all of it is allowed)', cell(depEls()[3], 5) === '۶' && cell(depEls()[3], 6) === '۹٬۹۰۰٬۰۰۰' && cell(depEls()[4], 5) === '۴٬۶۵۰٬۰۰۰' && cell(depEls()[4], 6) === '۰', dep());
  adv('Mina', '1');
  check('deductions above the amount earned: the sum shows, the payable amount is a dash (nothing invented)', cell(depEls()[2], 5) === '۱' && cell(depEls()[2], 6) === '—');
  adv('Mina', '');

  // ---------- downloads: the first table ----------
  buttons()[0].click();
  check('both tables have a دانلود Excel button', buttons().length === 2);
  check('operations download: a form post into the hidden frame, removed again', sent.length === 1 && sent[0].method === 'post' && sent[0].action === '/api/shahran/export/tahkim' &&
    sent[0].target.startsWith('tahkim_download_') && sent[0].inDom && !!$(`iframe[name=${sent[0].target}]`, root) && $(`iframe[name=${sent[0].target}]`, root).hidden && $$('form', root).length === 0, sent[0]);
  let body = JSON.parse(sent[0].data);
  check('operations payload: rows exactly as typed (strings in ASCII, whole numbers), no workers list', JSON.stringify(body) === JSON.stringify({ table: 'operations', rows: [
    { workers: ['Ali', 'Reza', 'Hasan', 'Zed'], count: 4, operation: 'mesh', metrage: '62', unit_price: 300000 },
    { workers: ['Ali', 'Reza'], count: 2, operation: 'shot', metrage: '10.5', unit_price: 1000001 },
    { workers: ['Ali'], count: 1, operation: 'mesh', metrage: '0.001', unit_price: 500 }], workers: [] }), body);
  buttons()[1].click();
  body = JSON.parse(sent[1].data);
  check('deposits payload: the same rows plus every worker in order with the two typed advances', body.table === 'deposits' && body.rows.length === 3 &&
    JSON.stringify(body.workers) === JSON.stringify([{ name: 'Ali', personal_advance: 400007, room_advance: 500000 }, { name: 'Hasan', personal_advance: 0, room_advance: 0 }, { name: 'Mina', personal_advance: 0, room_advance: 0 }, { name: 'Reza', personal_advance: 2, room_advance: 4 }, { name: 'Zed', personal_advance: 4000000, room_advance: 650000 }]), body.workers);

  // ---------- mistakes: Farsi message next to the button, nothing sent ----------
  const n0 = sent.length;
  const SUM = 'کسورات «Hasan» (مجموع مساعده شخصی و مساعده اتاق) از مبلغ کارکرد کل بیشتر است.';
  adv('Hasan', '4650001', '');
  buttons()[1].click();
  check('deposits: one advance above the amount earned is refused', sent.length === n0 && depMsg() === SUM, depMsg());
  buttons()[0].click();
  check('...but it does not block the other table', sent.length === n0 + 1 && rowMsg() === '' && depMsg() !== '');
  adv('Hasan', '3000000', '1650001'); buttons()[1].click();
  check('each advance below the amount earned but their SUM above it is refused', sent.length === n0 + 1 && depMsg() === SUM, depMsg());
  adv('Hasan', '3000000', '1650000'); buttons()[1].click();
  check('a sum exactly equal to the amount earned is allowed', sent.length === n0 + 2 && depMsg() === '' && cell(depEls()[1], 6) === '۰', [sent.length, depMsg()]);
  check('...and the payload carries both advances, not the sum', JSON.parse(sent[n0 + 1].data).workers[1].personal_advance === 3000000 && JSON.parse(sent[n0 + 1].data).workers[1].room_advance === 1650000 && !('deduction' in JSON.parse(sent[n0 + 1].data).workers[1]));
  const n2 = sent.length;
  adv('Hasan', 'abc', ''); buttons()[1].click();
  check('مساعده شخصی that is not a number is refused', sent.length === n2 && depMsg() === 'مساعده شخصی «Hasan» باید یک عدد صحیح صفر یا بیشتر باشد.' && cell(depEls()[1], 5) === '—', depMsg());
  adv('Hasan', '', 'abc'); buttons()[1].click();
  check('مساعده اتاق that is not a number is refused', sent.length === n2 && depMsg() === 'مساعده اتاق «Hasan» باید یک عدد صحیح صفر یا بیشتر باشد.', depMsg());
  adv('Hasan', '-5', ''); buttons()[1].click();
  check('negative personal advance refused', sent.length === n2 && depMsg().startsWith('مساعده شخصی «Hasan» باید'), depMsg());
  adv('Hasan', '', '1.5'); buttons()[1].click();
  check('fractional room advance refused', sent.length === n2 && depMsg().startsWith('مساعده اتاق «Hasan» باید'), depMsg());
  adv('Hasan', '10000000000001', ''); buttons()[1].click();
  check('an advance above 10^13 refused', sent.length === n2 && depMsg().startsWith('مساعده شخصی «Hasan» باید'), depMsg());
  adv('Hasan', '', '');
  buttons()[1].click();
  check('fixed: the error is gone and it downloads', sent.length === n2 + 1 && depMsg() === '', [sent.length, depMsg()]);

  $$('button', root).find((b) => text(b) === 'افزودن ردیف').click();
  const r4 = rowEls()[3];
  const tryDownload = (expect, label) => {
    const before = sent.length; buttons()[0].click();
    check(label, sent.length === before && rowMsg() === expect, rowMsg());
    buttons()[1].click();
    check(label + ' (deposits too)', sent.length === before && depMsg() === expect, depMsg());
  };
  tryDownload('ردیف ۴: این ردیف خالی است؛ آن را کامل یا حذف کنید.', 'an empty row blocks both downloads');
  pick(r4, 'Mina');
  tryDownload('ردیف ۴: تعداد نفرات باید یک عدد صحیح مثبت باشد.', 'missing count');
  set(r4, 'tahkim_count', '0'); tryDownload('ردیف ۴: تعداد نفرات باید یک عدد صحیح مثبت باشد.', 'count 0');
  set(r4, 'tahkim_count', 'x'); tryDownload('ردیف ۴: تعداد نفرات باید یک عدد صحیح مثبت باشد.', 'count not a number');
  set(r4, 'tahkim_count', '1'); tryDownload('ردیف ۴: عملیات را انتخاب کنید.', 'no operation chosen');
  op(r4, 'shot'); tryDownload('ردیف ۴: متراژ باید یک عدد (حداکثر با سه رقم اعشار) باشد.', 'no metrage');
  set(r4, 'tahkim_metrage', '1.2345'); tryDownload('ردیف ۴: متراژ باید یک عدد (حداکثر با سه رقم اعشار) باشد.', 'four decimals');
  set(r4, 'tahkim_metrage', '-1'); tryDownload('ردیف ۴: متراژ باید یک عدد (حداکثر با سه رقم اعشار) باشد.', 'negative metrage');
  set(r4, 'tahkim_metrage', '1'); tryDownload('ردیف ۴: قیمت هر متر باید یک عدد صحیح صفر یا بیشتر باشد.', 'no price');
  set(r4, 'tahkim_price', 'abc'); tryDownload('ردیف ۴: قیمت هر متر باید یک عدد صحیح صفر یا بیشتر باشد.', 'price not a number');
  set(r4, 'tahkim_price', '1.5'); tryDownload('ردیف ۴: قیمت هر متر باید یک عدد صحیح صفر یا بیشتر باشد.', 'price with decimals');
  set(r4, 'tahkim_price', '10000000000001'); tryDownload('ردیف ۴: متراژ یا قیمت بیش از حد مجاز است.', 'price above the limit');
  set(r4, 'tahkim_price', '10000000000000'); set(r4, 'tahkim_metrage', '1000000'); tryDownload('ردیف ۴: متراژ یا قیمت بیش از حد مجاز است.', 'row total above the limit');
  set(r4, 'tahkim_metrage', '1000001'); tryDownload('ردیف ۴: متراژ یا قیمت بیش از حد مجاز است.', 'metrage above the limit');
  set(r4, 'tahkim_metrage', '1'); set(r4, 'tahkim_price', '10000000000000');
  check('the largest allowed row (1 x 10^13) is computed exactly', cell(r4, 6) === '۱۰٬۰۰۰٬۰۰۰٬۰۰۰٬۰۰۰' && cell(r4, 7) === '۱۰٬۰۰۰٬۰۰۰٬۰۰۰٬۰۰۰' && rowMsg() === '');
  set(r4, 'tahkim_price', '5'); op(r4, 'mesh'); pick(r4, 'Hasan'); set(r4, 'tahkim_count', '2');   // 5 / 2 = 2.5 -> 3
  check('5 shared by 2 = 2.5 rounds up to 3', cell(r4, 6) === '۵' && cell(r4, 7) === '۳', [cell(r4, 6), cell(r4, 7)]);
  set(r4, 'tahkim_metrage', '1'); set(r4, 'tahkim_price', '10'); pick(r4, 'Zed'); set(r4, 'tahkim_count', '3');   // 10 / 3 = 3.33 -> 3
  check('10 shared by 3 = 3.33 rounds to 3', cell(r4, 7) === '۳', cell(r4, 7));
  const n1 = sent.length; buttons()[0].click();
  check('a now-complete 4th row downloads (rows keep their numbers 1..4)', sent.length === n1 + 1 && JSON.parse(sent[n1].data).rows.length === 4);

  // ---------- deleting rows ----------
  $$('.row-actions .danger', rowEls()[3])[0].click();
  check('delete removes a row', rowEls().length === 3);
  $$('.row-actions .danger', rowEls()[0])[0].click();
  check('deleting row ۱ renumbers the rest, and the sums follow (Ali now in rows ۱ and ۲)', rowEls().length === 2 && cell(rowEls()[0], 0) === '۱' && cell(rowEls()[1], 0) === '۲' &&
    dep()[0][1] === '۱، ۲' && dep()[1][1] === '—', dep());
  while (rowEls().length > 1) $$('.row-actions .danger', rowEls()[0])[0].click();
  $$('.row-actions .danger', rowEls()[0])[0].click();   // the last one: an empty row takes its place
  check('deleting the last row leaves one empty row', rowEls().length === 1 && cell(rowEls()[0], 0) === '۱' && chips(rowEls()[0]).length === 0);
  buttons()[0].click();
  check('which cannot be downloaded', rowMsg() === 'ردیف ۱: این ردیف خالی است؛ آن را کامل یا حذف کنید.');

  calls.length = 0;
  // ---------- the worker list changes in the «کارگران» tab: reload keeps what was typed ----------
  const q1 = rowEls()[0];
  fill(q1, ['Ali', 'Reza', 'Hasan', 'Zed'], '4', 'mesh', '62', '300000');
  adv('Ali', '۹۰۰');
  list = [WORKERS[0], WORKERS[1], { worker_id: 6, full_name: 'Zara' }, WORKERS[4]];   // Mina and Reza deleted, Zara added
  await card.load();
  check('reload asks for the workers only (the saved rows are read once)', calls.map((c) => c.url).join() === '/api/shahran/workers', calls);
  check('reload: a deleted worker leaves the row (and the count mismatch is reported)', chips(q1).join() === 'Ali,Hasan,Zed' && rowMsg().includes('(۴)') && rowMsg().includes('(۳)'), [chips(q1), rowMsg()]);
  check('reload: second table shows the new worker list in order, typed advances kept', dep().map((r) => r[0]).join('|') === 'Ali|Hasan|Zara|Zed' && dep()[0][3] === '۹۰۰' && dep()[3][3] === '4000000' && dep()[3][4] === '650000', dep());
  check('reload: new worker can be picked', options($('[name=tahkim_worker]', q1)) === 'افزودن کارگر…|Zara');
  set(q1, 'tahkim_count', '3');
  check('count corrected: row valid again (62 x 300,000 / 3 = 6,200,000)', rowMsg() === '' && cell(q1, 7) === '۶٬۲۰۰٬۰۰۰');
  check('...and Zara earned nothing, Ali earned it, minus the kept advances', dep()[2][2] === '۰' && dep()[0][2] === '۶٬۲۰۰٬۰۰۰' && dep()[0][5] === '۵۰۰٬۹۰۰' && dep()[0][6] === '۵٬۶۹۹٬۱۰۰', dep());   // 900 typed now + 500,000 kept from before

  // ---------- no workers at all, server down ----------
  list = []; await card.load();
  check('no workers: the second table says to add some', text(tables[1].tBodies[0]).includes('ابتدا از تب «کارگران» کارگر اضافه کنید') && chips(q1).length === 0);
  list = WORKERS; down = true; await card.load();
  check('server down: Farsi message, nothing breaks', rowMsg() === 'ارتباط با سرور برقرار نشد.');
  down = false; await card.load();
  check('server back: message gone', rowMsg() === '' || rowMsg().startsWith('ردیف'));

  // ---------- saving the rows of the first table ----------
  list = WORKERS; await card.load();
  while (rowEls().length > 1) $$('.row-actions .danger', rowEls()[0])[0].click();
  $$('.row-actions .danger', rowEls()[0])[0].click();
  const s1 = rowEls()[0], saveBtn = (tr) => $$('.row-actions button', tr)[0], writes = () => calls.filter((c) => c.method !== 'GET');
  calls.length = 0;
  check('a new row is a draft: the button says ذخیره and is enabled', text(saveBtn(s1)) === 'ذخیره' && !saveBtn(s1).disabled);
  saveBtn(s1).click(); await sleep(5);
  check('saving an empty row is refused in Farsi and sends nothing', writes().length === 0 && rowMsg() === 'ردیف ۱: این ردیف خالی است؛ آن را کامل یا حذف کنید.', rowMsg());
  fill(s1, ['Reza', 'Ali'], '3', 'shot', '10.5', '1000001');
  saveBtn(s1).click(); await sleep(5);
  check('saving a row whose count does not match is refused and sends nothing', writes().length === 0 && rowMsg().includes('(۳)') && rowMsg().includes('(۲)'), rowMsg());
  set(s1, 'tahkim_count', '2');
  saveBtn(s1).click(); await sleep(5);
  check('a good row is posted with ids, count, operation, metrage and price', writes().length === 1 && writes()[0].method === 'POST' && writes()[0].url === '/api/shahran/tahkim-rows' &&
    JSON.stringify(writes()[0].body) === JSON.stringify({ worker_ids: [4, 1], count: 2, operation: 'shot', metrage: '10.5', unit_price: 1000001 }), writes());
  check('saved: Farsi message in the success style, the button says ذخیره‌شده and is disabled', $$('.msg', root)[0].className === 'msg ok' && rowMsg() === 'ردیف ذخیره شد.' &&
    text(saveBtn(s1)) === 'ذخیره‌شده' && saveBtn(s1).disabled && store.length === 1, [rowMsg(), text(saveBtn(s1))]);
  set(s1, 'tahkim_price', '2000000');
  check('editing a saved row makes it «ذخیره تغییرات» (enabled)', text(saveBtn(s1)) === 'ذخیره تغییرات' && !saveBtn(s1).disabled);
  saveBtn(s1).click(); await sleep(5);
  check('...and saving it PUTs the whole row to its own address', writes().length === 2 && writes()[1].method === 'PUT' && writes()[1].url === '/api/shahran/tahkim-rows/1' &&
    writes()[1].body.unit_price === 2000000 && store.length === 1 && store[0].unit_price === 2000000 && text(saveBtn(s1)) === 'ذخیره‌شده', writes());
  pick(s1, 'Hasan'); set(s1, 'tahkim_count', '3');
  check('choosing another worker also counts as a change', text(saveBtn(s1)) === 'ذخیره تغییرات');
  saveBtn(s1).click(); await sleep(5);
  check('saved again with the three workers', JSON.stringify(store[0].worker_ids) === '[1,2,4]' && writes().length === 3);

  $$('.chip button', s1)[2].click();    // take Hasan (the last chosen of the three) off the row
  check('removing a worker from a saved row also counts as a change', text(saveBtn(s1)) === 'ذخیره تغییرات' && !saveBtn(s1).disabled && chips(s1).length === 2);
  pick(s1, 'Hasan');
  saveBtn(s1).click(); await sleep(5);
  check('...and saves cleanly again', text(saveBtn(s1)) === 'ذخیره‌شده' && JSON.stringify(store[0].worker_ids) === '[1,2,4]');

  // server problems are shown in Farsi; the row stays unsaved so nothing is lost
  set(s1, 'tahkim_price', '5');
  for (const [status, detail, expect] of [[0, null, 'ارتباط با سرور برقرار نشد.'], [422, 'x', 'اطلاعات واردشده معتبر نیست.'], [409, 'a worker does not exist', 'یکی از کارگران وجود ندارد؛ صفحه را دوباره باز کنید.'],
                                         [409, 'at most 50 rows can be saved', 'حداکثر ۵۰ ردیف را می‌توان ذخیره کرد.'], [500, 'x', 'خطای غیرمنتظره‌ای رخ داد.']]) {
    if (status === 0) down = true; else failNext = { status, detail };
    saveBtn(s1).click(); await sleep(5); down = false;
    check(`server answers ${status}: Farsi message, the row stays changed and can be saved again`, rowMsg() === expect && text(saveBtn(s1)) === 'ذخیره تغییرات' && !saveBtn(s1).disabled && store[0].unit_price === 2000000, [rowMsg(), text(saveBtn(s1))]);
  }
  saveBtn(s1).click(); await sleep(5);
  check('then it saves', rowMsg() === 'ردیف ذخیره شد.' && store[0].unit_price === 5);
  store.length = 0;      // somebody removed it behind our back
  set(s1, 'tahkim_price', '6'); saveBtn(s1).click(); await sleep(5);
  check('saving a row that is gone: Farsi 404, the row becomes a draft again', rowMsg() === 'این ردیف پیدا نشد؛ شاید قبلاً حذف شده باشد.' && text(saveBtn(s1)) === 'ذخیره', rowMsg());
  saveBtn(s1).click(); await sleep(5);
  check('...and saving once more creates it again (a new POST)', store.length === 1 && writes().slice(-1)[0].method === 'POST' && text(saveBtn(s1)) === 'ذخیره‌شده');

  // deleting a saved row asks first, then removes it from the database
  calls.length = 0; confirmAnswer = false;
  $$('.row-actions .danger', s1)[0].click(); await sleep(5);
  check('declined confirm: nothing deleted, nothing sent', writes().length === 0 && store.length === 1 && rowEls().length === 1);
  confirmAnswer = true; $$('.row-actions .danger', s1)[0].click(); await sleep(5);
  check('confirmed: DELETE sent, row gone from the database and the page (an empty draft takes its place)', writes().length === 1 && writes()[0].method === 'DELETE' && store.length === 0 &&
    rowEls().length === 1 && rowEls()[0] !== s1 && rowMsg() === 'ردیف حذف شد.', [writes(), rowMsg()]);
  fill(rowEls()[0], ['Ali'], '1', 'mesh', '1', '1');
  saveBtn(rowEls()[0]).click(); await sleep(5);
  failNext = { status: 500 }; $$('.row-actions .danger', rowEls()[0])[0].click(); await sleep(5);
  check('a failed delete keeps the row and says why', rowEls().length === 1 && store.length === 1 && rowMsg() === 'خطای غیرمنتظره‌ای رخ داد.', rowMsg());
  store.length = 0; $$('.row-actions .danger', rowEls()[0])[0].click(); await sleep(5);
  check('deleting a row that is already gone is fine (404 counts as done)', rowEls()[0].querySelector('[name=tahkim_count]').value === '' && rowMsg() === 'ردیف حذف شد.', rowMsg());
  check('a draft is deleted without asking and without a request', (() => { calls.length = 0; confirmAnswer = false; fill(rowEls()[0], ['Ali'], '1', 'mesh', '1', '1'); $$('.row-actions .danger', rowEls()[0])[0].click(); return writes().length === 0 && chips(rowEls()[0]).length === 0; })());
  confirmAnswer = true;

  // a page opened later shows the saved rows: ordered, complete, with the computed columns
  store = [{ row_id: 7, worker_ids: [1, 4], operation: 'mesh', metrage: '62', unit_price: 300000 }, { row_id: 9, worker_ids: [2], operation: 'shot', metrage: '0.001', unit_price: 500 }];
  const later = w.TahkimCard.create(); d.body.append(later.node);
  const lrows = () => $$('tbody tr', $$('table', later.node)[0]);
  await later.load();
  check('opened later: the saved rows are shown instead of the empty draft, in order', lrows().length === 2 && lrows().map((tr) => cell(tr, 0)).join() === '۱,۲', lrows().length);
  check('...with workers, count, operation, metrage and price filled in', JSON.stringify([chips(lrows()[0]), $('[name=tahkim_count]', lrows()[0]).value, $('[name=tahkim_operation]', lrows()[0]).value, $('[name=tahkim_metrage]', lrows()[0]).value, $('[name=tahkim_price]', lrows()[0]).value]) ===
    JSON.stringify([['Ali', 'Reza'], '2', 'mesh', '62', '300000']) && $('[name=tahkim_operation]', lrows()[1]).value === 'shot' && $('[name=tahkim_metrage]', lrows()[1]).value === '0.001');
  check('...and the computed columns and the second table (62 x 300,000 / 2 = 9,300,000 each)', cell(lrows()[0], 6) === '۱۸٬۶۰۰٬۰۰۰' && cell(lrows()[0], 7) === '۹٬۳۰۰٬۰۰۰' && cell(lrows()[1], 6) === '۱' &&
    JSON.stringify($$('tbody tr', $$('table', later.node)[1]).slice(0, 3).map((tr) => [cell(tr, 0), cell(tr, 1), cell(tr, 2)])) === JSON.stringify([['Ali', '۱', '۹٬۳۰۰٬۰۰۰'], ['Hasan', '۲', '۱'], ['Mina', '—', '۰']]));
  check('saved rows start as «ذخیره‌شده» (disabled): nothing to save', lrows().every((tr) => text(saveBtn(tr)) === 'ذخیره‌شده' && saveBtn(tr).disabled));
  await later.load();
  check('loading again does not duplicate the rows', lrows().length === 2);
  const lbtn = $$('button', later.node).filter((b) => text(b) === 'دانلود Excel')[0];
  sent.length = 0; lbtn.click();
  check('saved rows can be downloaded to Excel like any other', sent.length === 1 && JSON.parse(sent[0].data).rows.length === 2 && JSON.parse(sent[0].data).rows[0].workers.join() === 'Ali,Reza');
  store = []; const empty = w.TahkimCard.create(); d.body.append(empty.node); await empty.load();
  check('nothing saved yet: one empty draft row', $$('tbody tr', $$('table', empty.node)[0]).length === 1 && text($$('.row-actions button', empty.node)[0]) === 'ذخیره');
  down = true; const broken = w.TahkimCard.create(); d.body.append(broken.node); await broken.load(); down = false;
  store = [{ row_id: 1, worker_ids: [1], operation: 'mesh', metrage: '1', unit_price: 1 }]; await broken.load();
  check('if the saved rows could not be read, the next load tries again', $$('tbody tr', $$('table', broken.node)[0]).length === 1 && $('[name=tahkim_price]', broken.node).value === '1');

  // ---------- 50 rows is the limit ----------
  const add = $$('button', root).find((b) => text(b) === 'افزودن ردیف');
  while (rowEls().length < 50) add.click();
  check('50 rows is the limit: the add button switches off', rowEls().length === 50 && add.disabled === true);
  $$('.row-actions .danger', rowEls()[49])[0].click();
  check('and on again after a delete', rowEls().length === 49 && add.disabled === false);

  // ---------- two cards on one page must not share a download frame ----------
  const card2 = w.TahkimCard.create(); d.body.append(card2.node);
  check('a second card has its own hidden frame name', $('iframe', root).name !== $('iframe', card2.node).name);
  console.log(`${checks} checks, ${failures} failures`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.log('ERROR', e.stack.split('\n').slice(0, 4).join(' | ')); process.exit(1); });