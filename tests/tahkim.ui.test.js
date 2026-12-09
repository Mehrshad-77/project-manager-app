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
const fetched = [], sent = [];
const dom = new JSDOM('<body></body>', { runScripts: 'outside-only' });
const w = dom.window;
w.fetch = async (url) => { fetched.push(url); if (down) throw new Error('offline'); return { ok: true, json: async () => list }; };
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
  const dep = () => depEls().map((tr) => [...tr.children].map((c, i) => (i === 3 ? $('input', c).value : text(c))));

  // ---------- before the workers arrive, then the first load ----------
  check('two cards with the headings the person asked for', $$('section > h2', root).map(text).join('|') === 'عملیات‌های انجام شده|واریزی شاتکریت', $$('h2', root).map(text));
  check('nothing is fetched until load()', fetched.length === 0);
  await card.load();
  check('load() asks the server for the workers', fetched.length === 1 && fetched[0] === '/api/shahran/workers', fetched);
  check('first table: the 8 columns in the asked order (+ a delete column)', $$('thead th', tables[0]).map(text).join('|') === 'ردیف|اسامی نفرات|تعداد نفرات|عملیات|متراژ|قیمت هر متر|قیمت کل|سهم هر نفر|', $$('thead th', tables[0]).map(text));
  check('second table: the 5 columns in the asked order', $$('thead th', tables[1]).map(text).join('|') === 'کارگر|عملیات‌های انجام شده|مبلغ کارکرد کل|کسورات کل|مبلغ قابل پرداخت');
  check('starts with one empty row, numbered ۱, and no error shown', rowEls().length === 1 && cell(rowEls()[0], 0) === '۱' && rowMsg() === '' && rowEls()[0].children.length === 9);
  check('operation choice: مش بندی or شات (and nothing chosen yet)', options($('[name=tahkim_operation]', rowEls()[0])) === '—|مش بندی|شات' && $('[name=tahkim_operation]', rowEls()[0]).value === '');
  check('names list offers every worker', options($('[name=tahkim_worker]', rowEls()[0])) === 'افزودن کارگر…|Ali|Hasan|Mina|Reza|Zed');
  check('second table lists ALL workers in order, with nothing earned yet', dep().map((r) => r[0]).join('|') === 'Ali|Hasan|Mina|Reza|Zed' && dep().every((r) => r[1] === '—' && r[2] === '۰' && r[4] === '۰'), dep());
  check('the two computed boxes of a row are not editable (no inputs)', $$('input', rowEls()[0].children[6]).length === 0 && $$('input', rowEls()[0].children[7]).length === 0 && $$('input', depEls()[0].children[4]).length === 0);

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
  check('without deductions the payable amount equals the amount earned', dep().every((r) => r[4] === r[2]), dep());

  // ---------- deductions ----------
  const ded = (name, v) => { const tr = depEls().find((t) => cell(t, 0) === name), e = $('input', tr.children[3]); e.value = v; fire(e, 'input'); return tr; };
  let tr = ded('Ali', '۹۰۰٬۰۰۷');
  check('مبلغ قابل پرداخت = کارکرد کل − کسورات (9,900,007 − 900,007)', cell(tr, 4) === '۹٬۰۰۰٬۰۰۰', cell(tr, 4));
  ded('Reza', '6'); ded('Zed', '4650000');
  check('Reza 9,900,006 − 6 and Zed 4,650,000 − 4,650,000 (all of it is allowed)', cell(depEls()[3], 4) === '۹٬۹۰۰٬۰۰۰' && cell(depEls()[4], 4) === '۰', dep());
  ded('Mina', '1');
  check('a deduction larger than the amount earned shows a dash (nothing is invented)', cell(depEls()[2], 4) === '—');
  ded('Mina', '');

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
  check('deposits payload: the same rows plus every worker in order with the typed deduction', body.table === 'deposits' && body.rows.length === 3 &&
    JSON.stringify(body.workers) === JSON.stringify([{ name: 'Ali', deduction: 900007 }, { name: 'Hasan', deduction: 0 }, { name: 'Mina', deduction: 0 }, { name: 'Reza', deduction: 6 }, { name: 'Zed', deduction: 4650000 }]), body.workers);

  // ---------- mistakes: Farsi message next to the button, nothing sent ----------
  const n0 = sent.length;
  ded('Hasan', '4650001');
  buttons()[1].click();
  check('deposits: deduction above the amount earned is refused', sent.length === n0 && depMsg() === 'کسورات «Hasan» از مبلغ کارکرد کل بیشتر است.', depMsg());
  buttons()[0].click();
  check('...but it does not block the other table', sent.length === n0 + 1 && rowMsg() === '' && depMsg() !== '');
  ded('Hasan', 'abc'); buttons()[1].click();
  check('deposits: a deduction that is not a number is refused', sent.length === n0 + 1 && depMsg() === 'کسورات «Hasan» باید یک عدد صحیح صفر یا بیشتر باشد.', depMsg());
  ded('Hasan', '-5'); buttons()[1].click();
  check('negative deduction refused', sent.length === n0 + 1 && depMsg().startsWith('کسورات «Hasan» باید'), depMsg());
  ded('Hasan', '1.5'); buttons()[1].click();
  check('fractional deduction refused', sent.length === n0 + 1 && depMsg().startsWith('کسورات «Hasan» باید'), depMsg());
  ded('Hasan', '');
  buttons()[1].click();
  check('fixed: the error is gone and it downloads', sent.length === n0 + 2 && depMsg() === '', [sent.length, depMsg()]);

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

  // ---------- the worker list changes in the «کارگران» tab: reload keeps what was typed ----------
  const q1 = rowEls()[0];
  fill(q1, ['Ali', 'Reza', 'Hasan', 'Zed'], '4', 'mesh', '62', '300000');
  ded('Ali', '۹۰۰');
  list = [WORKERS[0], WORKERS[1], { worker_id: 6, full_name: 'Zara' }, WORKERS[4]];   // Mina and Reza deleted, Zara added
  await card.load();
  check('reload: a deleted worker leaves the row (and the count mismatch is reported)', chips(q1).join() === 'Ali,Hasan,Zed' && rowMsg().includes('(۴)') && rowMsg().includes('(۳)'), [chips(q1), rowMsg()]);
  check('reload: second table shows the new worker list in order, typed deduction kept', dep().map((r) => r[0]).join('|') === 'Ali|Hasan|Zara|Zed' && dep()[0][3] === '۹۰۰' && dep()[3][3] === '4650000', dep());
  check('reload: new worker can be picked', options($('[name=tahkim_worker]', q1)) === 'افزودن کارگر…|Zara');
  set(q1, 'tahkim_count', '3');
  check('count corrected: row valid again (62 x 300,000 / 3 = 6,200,000)', rowMsg() === '' && cell(q1, 7) === '۶٬۲۰۰٬۰۰۰');
  check('...and Zara earned nothing, Ali earned it, minus the kept deduction', dep()[2][2] === '۰' && dep()[0][2] === '۶٬۲۰۰٬۰۰۰' && dep()[0][4] === '۶٬۱۹۹٬۱۰۰', dep());

  // ---------- no workers at all, server down ----------
  list = []; await card.load();
  check('no workers: the second table says to add some', text(tables[1].tBodies[0]).includes('ابتدا از تب «کارگران» کارگر اضافه کنید') && chips(q1).length === 0);
  list = WORKERS; down = true; await card.load();
  check('server down: Farsi message, nothing breaks', rowMsg() === 'ارتباط با سرور برقرار نشد.');
  down = false; await card.load();
  check('server back: message gone', rowMsg() === '' || rowMsg().startsWith('ردیف'));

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