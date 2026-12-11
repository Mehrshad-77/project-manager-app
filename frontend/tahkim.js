/* Shahran tab «عملیات تحکیم»: the table of operations done (عملیات‌های انجام شده) and the deposit table worked out from
   it (واریزی شاتکریت). The rows of the first table are saved in the database one by one (the ذخیره button of a row);
   the advances typed in the second table are not stored. The server (shahran/backend/tahkim.py) also turns what is on
   the page into the Excel files. The workers come from /api/shahran/workers. Limits and rounding are the same as there. */
(function (root) {
  'use strict';
  var J = root.Jalali;
  var MONEY_MAX = 10000000000000n;   // every amount and every row total
  var QTY_MAX = 1000000n;            // metrage
  var MAX_ROWS = 50;
  var OPERATIONS = [['mesh', 'مش بندی'], ['shot', 'شات']];
  var ROW_HEADS = ['ردیف', 'اسامی نفرات', 'تعداد نفرات', 'عملیات', 'متراژ', 'قیمت هر متر', 'قیمت کل', 'سهم هر نفر', ''];
  var DEP_HEADS = ['کارگر', 'عملیات‌های انجام شده', 'مبلغ کارکرد کل', 'مساعده شخصی', 'مساعده اتاق', 'کسورات کل', 'مبلغ قابل پرداخت'];
  var created = 0;

  function el(tag, props) {
    var e = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === 'text') e.textContent = props[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), props[k]);
      else e.setAttribute(k, props[k]);
    });
    for (var i = 2; i < arguments.length; i += 1) if (arguments[i] != null) e.append(arguments[i]);
    return e;
  }
  function input(name, mode, label) {
    return el('input', { name: name, type: 'text', autocomplete: 'off', inputmode: mode, 'aria-label': label });
  }
  function th(text) { return el('th', { text: text }); }
  function money(n) { return J.fa(n.toLocaleString('en-US')).replace(/,/g, '٬'); }
  /* What the person typed -> BigInt, or null when it is not a whole number. An empty box is 0 unless it is required. */
  function amount(text, required) {
    var s = J.en(text).replace(/[٬,\s]/g, '');
    if (!s) return required ? null : 0n;
    return /^\d+$/.test(s) ? BigInt(s) : null;
  }
  /* Metrage with up to 3 decimals: {text: '10.5', thousandths: 10500n} or null. */
  function quantity(text) {
    var m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(J.en(text).replace(/[٬,\s]/g, '').replace(/٫/g, '.'));
    return m ? { text: m[1] + (m[2] ? '.' + m[2] : ''), thousandths: BigInt(m[1] + (m[2] || '').padEnd(3, '0')) } : null;
  }
  function say(p, text, ok) { p.textContent = text; p.className = text ? 'msg ' + (ok ? 'ok' : 'error') : 'msg'; }
  async function api(method, path, body) {
    var res, data = null;
    try {
      res = await fetch('/api/shahran' + path, {
        method: method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (e) {
      return { status: 0, ok: false };
    }
    if (res.status !== 204) { try { data = await res.json(); } catch (e) { /* no body */ } }
    return { status: res.status, ok: res.ok, data: data };
  }
  function errorText(r) {
    if (r.status === 0) return 'ارتباط با سرور برقرار نشد.';
    if (r.status === 404) return 'این ردیف پیدا نشد؛ شاید قبلاً حذف شده باشد.';
    if (r.status === 409) return JSON.stringify(r.data || '').indexOf('at most') >= 0 ? 'حداکثر ' + J.fa(MAX_ROWS) + ' ردیف را می‌توان ذخیره کرد.' : 'یکی از کارگران وجود ندارد؛ صفحه را دوباره باز کنید.';
    if (r.status === 422) return 'اطلاعات واردشده معتبر نیست.';
    return 'خطای غیرمنتظره‌ای رخ داد.';
  }

  function create() {
    var id = ++created, seq = 0;
    var workers = [], byId = {};     // from the server, in name order
    var rows = [], depRows = [], advInputs = {}, rowsLoaded = false;   // advInputs: worker id -> {personal, room} boxes (kept while the list refreshes)
    var msgRows = el('p', { class: 'msg', role: 'alert' });
    var msgDep = el('p', { class: 'msg', role: 'alert' });
    var frame = el('iframe', { name: 'tahkim_download_' + id, title: 'دانلود', hidden: '' });   // the download lands here, so the page stays
    var rowsBody = el('tbody');
    var depBody = el('tbody');
    var addBtn = el('button', { type: 'button', class: 'secondary', text: 'افزودن ردیف', onclick: function () { addRow(); } });

    /* ---- the names box of a row: chosen workers as chips, and a list to add one more ---- */
    function renderNames(r) {
      var pick = el('select', { name: 'tahkim_worker', 'aria-label': 'افزودن کارگر' });
      pick.append(el('option', { value: '', text: 'افزودن کارگر…' }));
      workers.forEach(function (w) {
        if (r.ids.indexOf(w.worker_id) < 0) pick.append(el('option', { value: String(w.worker_id), text: w.full_name }));
      });
      pick.addEventListener('change', function () {
        if (!pick.value) return;
        r.ids.push(+pick.value);
        renderNames(r); touch(r); recalc();
        r.names.lastChild.focus();
      });
      r.names.replaceChildren();
      r.ids.forEach(function (wid) {
        r.names.append(el('span', { class: 'chip' }, byId[wid].full_name,
          el('button', { type: 'button', text: '×', 'aria-label': 'حذف ' + byId[wid].full_name, onclick: function () {
            r.ids.splice(r.ids.indexOf(wid), 1);
            renderNames(r); touch(r); recalc();
            r.names.lastChild.focus();
          } })));
      });
      r.names.append(pick);
    }

    function newRow() {
      var r = { id: null, dirty: false, busy: false, problem: '', save: null, ids: [], num: el('td'), names: el('td', { class: 'names' }), count: input('tahkim_count', 'numeric', 'تعداد نفرات'),
        op: el('select', { name: 'tahkim_operation', 'aria-label': 'عملیات' }), metrage: input('tahkim_metrage', 'decimal', 'متراژ'),
        price: input('tahkim_price', 'numeric', 'قیمت هر متر'), saveBtn: el('button', { type: 'button', class: 'secondary', onclick: function () { saveRow(r); } }), total: el('td', { class: 'num' }), share: el('td', { class: 'num' }) };
      r.op.append(el('option', { value: '', text: '—' }));
      OPERATIONS.forEach(function (o) { r.op.append(el('option', { value: o[0], text: o[1] })); });
      r.tr = el('tr', {}, r.num, r.names, el('td', {}, r.count), el('td', {}, r.op), el('td', {}, r.metrage), el('td', {}, r.price),
        r.total, r.share,
        el('td', { class: 'row-actions' }, r.saveBtn, el('button', { type: 'button', class: 'danger', text: 'حذف', onclick: function () { removeRow(r); } })));
      r.tr.addEventListener('input', function () { touch(r); });
      r.tr.addEventListener('change', function () { touch(r); });
      renderNames(r);
      mark(r);
      return r;
    }
    /* A row is either a draft (id null), saved, or saved with changes not saved yet; the button says which. */
    function mark(r) {
      r.saveBtn.textContent = !r.id ? 'ذخیره' : r.dirty ? 'ذخیره تغییرات' : 'ذخیره‌شده';
      r.saveBtn.disabled = r.busy || (!!r.id && !r.dirty);
    }
    function touch(r) { r.dirty = true; mark(r); }
    function isBlank(r) { return !r.ids.length && !r.count.value.trim() && !r.op.value && !r.metrage.value.trim() && !r.price.value.trim(); }

    async function saveRow(r) {
      var res;
      recalc();                                   // fills r.problem / r.save
      if (r.problem) return say(msgRows, r.problem);
      r.busy = true; r.dirty = false; mark(r);    // (an edit made while saving marks the row changed again)
      res = await api(r.id ? 'PUT' : 'POST', r.id ? '/tahkim-rows/' + r.id : '/tahkim-rows', r.save);
      r.busy = false;
      if (res.ok) { r.id = res.data.row_id; say(msgRows, 'ردیف ذخیره شد.', true); }
      else { r.dirty = true; if (res.status === 404) r.id = null; say(msgRows, errorText(res)); }   // 404: it was deleted elsewhere; saving again makes a new one
      mark(r);
    }
    function addRow() { var r = newRow(); rows.push(r); rowsBody.append(r.tr); recalc(); return r; }
    async function removeRow(r) {
      var res, saved = !!r.id;
      if (saved) {
        if (!root.confirm('آیا از حذف این ردیف مطمئن هستید؟')) return;
        res = await api('DELETE', '/tahkim-rows/' + r.id);
        if (!res.ok && res.status !== 404) return say(msgRows, errorText(res));   // 404: already gone, which is what was wanted
      }
      rows.splice(rows.indexOf(r), 1);
      r.tr.remove();
      if (!rows.length) addRow(); else recalc();
      if (saved) say(msgRows, 'ردیف حذف شد.', true);
    }

    /* ---- the deposit table: one row for every worker, built once per worker list; recalc only fills the cells ---- */
    function renderDeposits() {
      depBody.replaceChildren();
      depRows = workers.map(function (w) {
        var adv = advInputs[w.worker_id] || (advInputs[w.worker_id] = { personal: input('tahkim_personal_advance', 'numeric', ''), room: input('tahkim_room_advance', 'numeric', '') });
        var d = { w: w, ops: el('td', { class: 'num' }), earned: el('td', { class: 'num' }), personal: adv.personal, room: adv.room,
          ded: el('td', { class: 'num' }), payable: el('td', { class: 'num' }) };
        adv.personal.setAttribute('aria-label', 'مساعده شخصی ' + w.full_name);
        adv.room.setAttribute('aria-label', 'مساعده اتاق ' + w.full_name);
        depBody.append(el('tr', {}, el('td', { text: w.full_name }), d.ops, d.earned, el('td', {}, adv.personal), el('td', {}, adv.room), d.ded, d.payable));
        return d;
      });
      if (!workers.length) depBody.append(el('tr', {}, el('td', { class: 'empty', colspan: '7', text: 'ابتدا از تب «کارگران» کارگر اضافه کنید.' })));
    }

    /* Fills every computed cell. Returns what the downloads need:
       rows (to send), first (the first problem in the rows, in Farsi), live (a count that does not match the names),
       people (every worker with the two advances, to send) and depError (the first problem in the advances). */
    function analyse() {
      var sendRows = [], problems = [], earned = {}, ops = {}, depError = '', people = [];
      rows.forEach(function (r, i) {
        var n = i + 1, v = [r.count.value.trim(), r.op.value, r.metrage.value.trim(), r.price.value.trim()];
        var c = amount(v[0], true), q = quantity(v[2]), p = amount(v[3], true), total, share, text = '', mismatch = false;
        r.num.textContent = J.fa(n);
        r.total.textContent = r.share.textContent = '—';
        r.problem = ''; r.save = null;
        if (!r.ids.length && !v.some(Boolean)) text = 'این ردیف خالی است؛ آن را کامل یا حذف کنید.';
        else if (!r.ids.length) text = 'حداقل یک کارگر انتخاب کنید.';
        else if (c === null || c < 1n) text = 'تعداد نفرات باید یک عدد صحیح مثبت باشد.';
        else if (c !== BigInt(r.ids.length)) {
          mismatch = true;
          text = 'تعداد نفرات (' + J.fa(c) + ') با تعداد کارگران انتخاب‌شده (' + J.fa(r.ids.length) + ') برابر نیست.';
        } else if (!v[1]) text = 'عملیات را انتخاب کنید.';
        else if (!q) text = 'متراژ باید یک عدد (حداکثر با سه رقم اعشار) باشد.';
        else if (p === null) text = 'قیمت هر متر باید یک عدد صحیح صفر یا بیشتر باشد.';
        else {
          total = (q.thousandths * p + 500n) / 1000n;   // متراژ × قیمت هر متر, whole rials, halves round up
          if (q.thousandths > QTY_MAX * 1000n || p > MONEY_MAX || total > MONEY_MAX) text = 'متراژ یا قیمت بیش از حد مجاز است.';
        }
        if (text) { r.problem = 'ردیف ' + J.fa(n) + ': ' + text; problems.push({ text: r.problem, mismatch: mismatch }); return; }
        r.save = { worker_ids: r.ids.slice(), count: Number(c), operation: v[1], metrage: q.text, unit_price: Number(p) };
        share = (2n * total + c) / (2n * c);            // قیمت کل ÷ تعداد نفرات, whole rials, halves round up
        r.total.textContent = money(total);
        r.share.textContent = money(share);
        sendRows.push({ workers: r.ids.map(function (wid) { return byId[wid].full_name; }), count: Number(c), operation: v[1],
          metrage: q.text, unit_price: Number(p) });
        r.ids.forEach(function (wid) {
          earned[wid] = (earned[wid] || 0n) + share;
          (ops[wid] = ops[wid] || []).push(n);
        });
      });

      depRows.forEach(function (d) {
        var e = earned[d.w.worker_id] || 0n, pe = amount(d.personal.value, false), ro = amount(d.room.value, false), ded, name = '«' + d.w.full_name + '»';
        d.ops.textContent = ops[d.w.worker_id] ? ops[d.w.worker_id].map(function (x) { return J.fa(x); }).join('، ') : '—';
        d.earned.textContent = money(e);
        d.ded.textContent = d.payable.textContent = '—';
        if (pe === null || pe > MONEY_MAX) depError = depError || 'مساعده شخصی ' + name + ' باید یک عدد صحیح صفر یا بیشتر باشد.';
        else if (ro === null || ro > MONEY_MAX) depError = depError || 'مساعده اتاق ' + name + ' باید یک عدد صحیح صفر یا بیشتر باشد.';
        else {
          ded = pe + ro;                                  // کسورات کل = مساعده شخصی + مساعده اتاق (never typed)
          d.ded.textContent = money(ded);
          if (ded > e) depError = depError || 'کسورات ' + name + ' (مجموع مساعده شخصی و مساعده اتاق) از مبلغ کارکرد کل بیشتر است.';
          else {
            d.payable.textContent = money(e - ded);
            people.push({ name: d.w.full_name, personal_advance: Number(pe), room_advance: Number(ro) });
          }
        }
      });
      return { rows: sendRows, first: problems.length ? problems[0].text : '',
        live: (problems.filter(function (p) { return p.mismatch; })[0] || {}).text || '', people: people, depError: depError };
    }

    function recalc() {
      var a = analyse();
      say(msgRows, a.live);
      say(msgDep, '');
      addBtn.disabled = rows.length >= MAX_ROWS;
      return a;
    }

    function download(table) {
      var a = analyse(), err = a.first || (table === 'deposits' ? a.depError : ''), form;
      say(table === 'deposits' ? msgDep : msgRows, err);
      if (err) return;
      /* A plain form post, like the invoice: it has no size limit like a link and downloads the same way as the other buttons. */
      form = el('form', { method: 'post', action: '/api/shahran/export/tahkim', target: 'tahkim_download_' + id, hidden: '' },
        el('input', { type: 'hidden', name: 'data', value: JSON.stringify({ table: table, rows: a.rows, workers: table === 'deposits' ? a.people : [] }) }));
      node.append(form);
      form.submit();
      form.remove();
    }
    function downloadButton(table) {
      return el('button', { type: 'button', text: 'دانلود Excel', onclick: function () { download(table); } });
    }

    /* Puts the saved rows (oldest first) before any rows typed meanwhile; empty drafts give way to them. */
    function showSaved(saved) {
      var fresh = saved.map(function (x) {
        var r = newRow();
        r.id = x.row_id;
        r.ids = x.worker_ids.filter(function (wid) { return byId[wid]; });
        r.count.value = String(r.ids.length); r.op.value = x.operation; r.metrage.value = x.metrage; r.price.value = String(x.unit_price);
        renderNames(r); mark(r);
        return r;
      });
      rows = fresh.concat(rows.filter(function (r) { return r.id || !isBlank(r); }));
      rowsBody.replaceChildren.apply(rowsBody, rows.map(function (r) { return r.tr; }));
      if (!rows.length) addRow();
    }

    /* Reads the workers again (the list may have changed in the «کارگران» tab) and keeps what was typed.
       The saved rows are read once, the first time it works: from then on this page is the only one changing them. */
    async function load() {
      var mine = ++seq, res, list, saved = null;
      try {
        res = await fetch('/api/shahran/workers');
        if (!res.ok) throw new Error(res.status);
        list = await res.json();
        if (!rowsLoaded) {
          res = await fetch('/api/shahran/tahkim-rows');
          if (!res.ok) throw new Error(res.status);
          saved = await res.json();
        }
      } catch (e) {
        if (mine === seq) say(msgRows, 'ارتباط با سرور برقرار نشد.');
        return;
      }
      if (mine !== seq) return;
      workers = list; byId = {};
      workers.forEach(function (w) { byId[w.worker_id] = w; });
      if (saved) { rowsLoaded = true; showSaved(saved); }
      rows.forEach(function (r) {
        r.ids = r.ids.filter(function (wid) { return byId[wid]; });   // a worker deleted meanwhile leaves the row
        renderNames(r);
      });
      renderDeposits();
      recalc();
    }

    var node = el('div', { class: 'panel' },
      el('section', { class: 'card' }, el('h2', { text: 'عملیات‌های انجام شده' }),
        el('div', { class: 'scroll' }, el('table', { class: 'items' }, el('thead', {}, el('tr', {}, ...ROW_HEADS.map(th))), rowsBody)),
        msgRows,
        el('div', { class: 'actions' }, addBtn, downloadButton('operations'))),
      el('section', { class: 'card' }, el('h2', { text: 'واریزی شاتکریت' }),
        el('div', { class: 'scroll' }, el('table', { class: 'items' }, el('thead', {}, el('tr', {}, ...DEP_HEADS.map(th))), depBody)),
        msgDep,
        el('div', { class: 'actions' }, downloadButton('deposits'))),
      frame);
    node.addEventListener('input', recalc);    // typing in any box
    node.addEventListener('change', recalc);   // choosing an operation
    addRow();
    return { node: node, load: load };
  }

  root.TahkimCard = { create: create };
})(this);