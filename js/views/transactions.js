// views/transactions.js — Transactions list, filters, paid-flow §5.2.

import { getState, updateState, ensureMonth, todayISO, FREE_BUCKET_ID } from '../state.js';
import { generateMonthTransactions, monthNeedsGeneration, monthIsPrepared, initMonth, addTemplateToMonth } from '../monthEngine.js';
import { openPrepareWizard, preparationPreview } from '../prepare.js';
import { monthLabelFull } from '../monthNav.js';
import { txnAmountEur, txnPlannedEur, txnPaidEur, formatMoney, parseAmountInput, isEnvelope, envelopeSpent, envelopeUsed, isTwoStep, isTransferred } from '../calc.js';
import { openEnvelopeDialog } from '../envelope.js';
import { t, tx, personName, genitive } from '../texts.js';
import { fetchEurGelRate } from '../rates.js';
import { el, openModal, confirmDialog, toast, undoToast, formatDate, whenHistorySettled } from '../ui.js';
import { getSelectedMonth, onMonthChange } from '../monthNav.js';
import { isOn } from '../features.js';
import { renderMonthNav, renderFab, listRow, categoryOptions, PAYER_LABELS } from '../components.js';
import { arrangeEntries, entryKey, reorderWithin } from '../order.js';
import { makeSortable } from '../sortable.js';
import { sortEntries, sortSelect, sortMode, setSortMode, groupOf, groupOrder, groupTitle } from '../sorting.js';
import { bankLabel } from '../banks.js';
import { bankField } from './dash/payday.js';
import { guard } from '../dailyKit.js';

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

let unsubscribe = null;
let statusFilter = 'all'; // all | unpaid | moved (transferred, not yet debited) | paid
let ownerFilter = 'all';  // all | giorgi | nino | shared
let groupByBucket = false;
let searchQuery = '';

/** Lets other pages open this list pre-filtered (e.g. dashboard "still to pay" → unpaid). */
export function setTransactionsFilter(status = 'all', owner = 'all') {
  searchQuery = '';
  statusFilter = ['all', 'unpaid', 'moved', 'paid'].includes(status) ? status : 'all';
  ownerFilter = owner;
}

export function renderTransactions(root) {
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }

  const container = el('div', { class: 'transactions-view' });
  root.appendChild(container);

  const monthNav = renderMonthNav(() => draw());
  container.appendChild(monthNav);

  const prepBanner = el('div', {});
  container.appendChild(prepBanner);

  // v21: quick search by name or note
  const searchIn = el('input', { type: 'search', class: 'tpl-search txn-search__input', placeholder: '🔍 ძებნა სახელით ან შენიშვნით…', value: searchQuery, 'aria-label': 'ტრანზაქციების ძებნა' });
  const clearSearchBtn = el('button', { type: 'button', class: 'icon-btn icon-btn--sm txn-search__clear', 'aria-label': 'ძებნის გასუფთავება', text: '✕', hidden: searchQuery ? null : 'true' });
  searchIn.addEventListener('input', () => { searchQuery = searchIn.value; clearSearchBtn.hidden = !searchQuery; draw(); });
  clearSearchBtn.addEventListener('click', () => { searchQuery = ''; searchIn.value = ''; clearSearchBtn.hidden = true; draw(); searchIn.focus(); });
  // v26: "prepare the month" lives on the templates page (an unprepared month shows its banner here)
  const groupToggle = el('button', { type: 'button', class: 'filter-btn filter-btn--alone', ...tx('btn.groupByCategory') });
  const pickBtn = el('button', { type: 'button', class: 'filter-btn filter-btn--alone', 'aria-pressed': 'false', title: 'რამდენიმეს ერთად გადატანა', text: '☑ მონიშვნა' });
  // v29: one sorting choice, the same in the dashboard cards
  const sorter = sortSelect(() => draw());
  container.appendChild(el('div', { class: 'list-tools' }, [el('div', { class: 'txn-search' }, [searchIn, clearSearchBtn]), pickBtn]));
  container.appendChild(el('div', { class: 'list-tools list-tools--sort' }, [sorter, groupToggle]));

  // v26: two full-width switches — status, then who pays. Nothing scrolls sideways.
  const statusRow = el('div', { class: 'filter-bar' });
  const statusBtns = {
    all: filterBtn(t('filter.all'), () => setStatusFilter('all'), 'filter.all'),
    unpaid: filterBtn(t('filter.unpaid'), () => setStatusFilter('unpaid'), 'filter.unpaid'),
    moved: filterBtn(t('filter.moved'), () => setStatusFilter('moved'), 'filter.moved'),
    paid: filterBtn(t('filter.paid'), () => setStatusFilter('paid'), 'filter.paid')
  };
  statusRow.append(statusBtns.all, statusBtns.unpaid, statusBtns.moved, statusBtns.paid);
  container.appendChild(statusRow);
  const ownerRow = el('div', { class: 'filter-bar' });
  const ownerBtns = {
    all: filterBtn(`👤 ${t('filter.all')}`, () => setOwnerFilter('all')),
    giorgi: filterBtn(personName('giorgi'), () => setOwnerFilter('giorgi'), 'person.giorgi'),
    nino: filterBtn(personName('nino'), () => setOwnerFilter('nino'), 'person.nino'),
    shared: filterBtn(personName('shared'), () => setOwnerFilter('shared'), 'person.shared')
  };
  ownerRow.append(ownerBtns.all, ownerBtns.giorgi, ownerBtns.nino, ownerBtns.shared);
  container.appendChild(ownerRow);

  const totalsBar = el('div', { class: 'totals-bar tabular-nums' });
  container.appendChild(totalsBar);

  const list = el('div', { class: 'list' });
  container.appendChild(list);
  const dragHint = el('div', { class: 'drag-hint', text: '↕ დასალაგებლად დააჭირე ხანგრძლივად და გადაათრიე' });
  container.appendChild(dragHint);
  makeSortable(list, (scope, sids) => {
    if (scope === 'groups') updateState(d => { d.settings.groupOrder = reorderWithin(groupOrder(d.settings), sids); return d; });
    else saveEntryOrder(getSelectedMonth(), sids);
    draw();
  });

  // ---- v30: several rows at once — tick them, then drag any of them or use the arrows ----
  const picked = new Set();
  let picking = false;
  const count = el('span', { class: 'pick-bar__count tabular-nums' });
  const arrow = (dir, label, text) => {
    const b = el('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, text });
    b.addEventListener('click', () => movePicked(dir));
    return b;
  };
  const endPick = el('button', { type: 'button', class: 'btn btn--primary btn--sm', text: 'მზადაა' });
  endPick.addEventListener('click', () => setPicking(false));
  const pickBar = el('div', { class: 'pick-bar', hidden: 'true' }, [count, arrow('top', 'სულ ზემოთ', '⤒'), arrow('up', 'ზემოთ', '▲'), arrow('down', 'ქვემოთ', '▼'), arrow('bottom', 'სულ ქვემოთ', '⤓'), endPick]);
  container.appendChild(pickBar);
  pickBtn.addEventListener('click', () => setPicking(!picking));
  function setPicking(on) {
    picking = on;
    picked.clear();
    pickBtn.setAttribute('aria-pressed', String(on));
    pickBar.hidden = !on;
    container.classList.toggle('is-picking', on);
    if (on) toast('შეეხე ხარჯებს და გადაიტანე ისრებით ან გადათრევით');
    showPicked();
  }
  function showPicked() {
    list.querySelectorAll('.row[data-sid]').forEach(r => r.classList.toggle('is-picked', picked.has(r.dataset.sid)));
    count.textContent = `☑ ${picked.size}`;
  }
  list.addEventListener('click', (e) => {
    const row = picking && e.target.closest('.row[data-sid]');
    if (!row) return;
    e.stopPropagation(); e.preventDefault(); // ticking, not opening or paying
    if (!picked.delete(row.dataset.sid)) picked.add(row.dataset.sid);
    showPicked();
  }, true);
  function movePicked(dir) {
    if (!picked.size) return;
    // inside every group on screen the ticked rows go as one block
    const rows = [...list.querySelectorAll('.row[data-sid]')];
    const seq = [...new Set(rows.map(r => r.dataset.sscope))].flatMap(scope => {
      const sids = rows.filter(r => r.dataset.sscope === scope).map(r => r.dataset.sid);
      const mine = sids.filter(s => picked.has(s)), rest = sids.filter(s => !picked.has(s));
      if (!mine.length) return sids;
      const before = sids.slice(0, sids.indexOf(mine[0])).length;
      const at = { top: 0, bottom: rest.length, up: Math.max(0, before - 1), down: Math.min(rest.length, before + 1) }[dir];
      return [...rest.slice(0, at), ...mine, ...rest.slice(at)];
    });
    saveEntryOrder(getSelectedMonth(), seq);
    draw();
    showPicked();
    const first = list.querySelector('.row.is-picked');
    if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function setStatusFilter(v) { statusFilter = v; drawFilterState(); draw(); }
  function setOwnerFilter(v) { ownerFilter = v; drawFilterState(); draw(); }
  function drawFilterState() {
    Object.entries(statusBtns).forEach(([k, btn]) => btn.setAttribute('aria-pressed', String(k === statusFilter)));
    Object.entries(ownerBtns).forEach(([k, btn]) => btn.setAttribute('aria-pressed', String(k === ownerFilter)));
    groupToggle.setAttribute('aria-pressed', String(groupByBucket));
  }

  groupToggle.addEventListener('click', () => { groupByBucket = !groupByBucket; drawFilterState(); draw(); });

  container.appendChild(renderFab(tx('btn.newExpense'), () => openTransactionForm(null, getSelectedMonth(), draw)));

  unsubscribe = onMonthChange(() => {
    if (!container.isConnected) {
      if (unsubscribe) { unsubscribe(); unsubscribe = null; }
      return;
    }
    draw();
  });

  function draw() {
    const key = getSelectedMonth();
    if (!getState().months[key]) updateState(draft => { initMonth(draft, key); return draft; }, { auto: true });
    const auto = getState().settings.newMonthMode === 'auto';
    if ((auto || monthIsPrepared(getState(), key)) && monthNeedsGeneration(getState(), key)) {
      updateState(draft => { generateMonthTransactions(draft, key); return draft; }, { auto: true });
    }
    prepBanner.innerHTML = '';
    if (!auto && !monthIsPrepared(getState(), key) && getState().templates.length) {
      const p = preparationPreview(getState(), key);
      const btn = el('button', { class: 'btn btn--primary', type: 'button', text: '📅 მომზადება' });
      btn.addEventListener('click', () => openPrepareWizard(key, () => draw()));
      prepBanner.appendChild(el('div', { class: 'card prepare-card prepare-card--main' }, [
        el('div', { class: 'prepare-card__text' }, [
          el('div', { class: 'prepare-card__title', text: `${monthLabelFull(key)} ჯერ არ არის მომზადებული` }),
          el('div', { class: 'stat-card__sub', text: `${p.count} ხარჯი შაბლონებიდან ≈ ${formatMoney(p.total, 'EUR', 0)} — ნახე და შექმენი.` })
        ]),
        btn
      ]));
    }
    drawFilterState();

    const state = getState();
    const month = state.months[key];
    const categories = state.categories;

    let txns = month.transactions.slice();
    const isOpen = (t) => !t.paid; // envelopes count as open until closed for the month
    if (statusFilter === 'unpaid') txns = txns.filter(isOpen);
    if (statusFilter === 'moved') txns = txns.filter(t => !t.paid && t.transferredAt);
    // "⇄ transferred" only matters when the month has bills paid from a personal account
    statusBtns.moved.hidden = !month.transactions.some(t => isTwoStep(t, categories)) && statusFilter !== 'moved';
    if (statusFilter === 'paid') txns = txns.filter(t => t.paid || (isEnvelope(t) && envelopeSpent(t) > 0));
    if (ownerFilter !== 'all') txns = txns.filter(t => (t.account || 'shared') === ownerFilter);
    const q = searchQuery.trim().toLowerCase();
    if (q) txns = txns.filter(t => (t.name || '').toLowerCase().includes(q) || (t.note || '').toLowerCase().includes(q));
    sorter.value = sortMode();
    txns = sortEntries(txns, state, key);
    dragHint.hidden = txns.length < 2;

    // Totals for the currently visible (filtered) set.
    const planned = txns.reduce((s, t) => s + txnPlannedEur(t, month.exchangeRate), 0);
    const paid = txns.reduce((s, t) => s + txnPaidEur(t, month.exchangeRate), 0);
    totalsBar.replaceChildren(...(txns.length
      ? [`${txns.length} ჩანაწერი`, `გეგმა: ${formatMoney(planned, 'EUR', 0)}`, `გადახდილია: ${formatMoney(paid, 'EUR', 0)}`]
      : []).map(text => el('span', { text })));

    setTimeout(showPicked, 0);
    list.innerHTML = '';
    if (txns.length === 0) {
      const hasFilter = statusFilter !== 'all' || ownerFilter !== 'all' || !!q;
      const resetBtn = hasFilter ? el('button', { type: 'button', class: 'btn btn--secondary btn--sm', text: '↺ ფილტრების გასუფთავება' }) : null;
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          statusFilter = 'all'; ownerFilter = 'all'; searchQuery = ''; searchIn.value = ''; clearSearchBtn.hidden = true;
          drawFilterState(); draw();
        });
      }
      list.appendChild(el('div', { class: 'empty-state' }, [
        el('div', { class: 'empty-state__icon', text: '💳' }),
        el('div', { text: hasFilter ? 'არჩეულ ფილტრს არაფერი შეესაბამება' : 'ამ თვეში ჩანაწერები ჯერ არ არის' }),
        resetBtn ? el('div', { class: 'btn-row', style: 'justify-content:center' }, [resetBtn]) : null
      ]));
      return;
    }

    if (!groupByBucket && sortMode() === 'group') {
      // v30: shared, daily, each person, Georgia — with a heading that can be dragged with its rows
      groupOrder(state.settings).forEach(g => {
        const group = txns.filter(tr => groupOf(tr, categories) === g);
        if (!group.length) return;
        const sum = group.reduce((acc, tr) => acc + txnPlannedEur(tr, month.exchangeRate), 0);
        list.appendChild(el('div', { class: 'txn-group-title txn-group-title--drag', 'data-sid': g, 'data-sscope': 'groups' }, [
          el('span', { text: `⠿ ${groupTitle(g)}` }), el('span', { class: 'tabular-nums', text: `${group.length} · ${formatMoney(sum, 'EUR', 0)}` })
        ]));
        group.forEach(tr => {
          const row = entryRow(tr, month, key, categories, draw, { sort: { id: entryKey(tr), scope: `txn:${g}` } });
          row.dataset.swith = g;
          list.appendChild(row);
        });
      });
    } else if (!groupByBucket) {
      txns.forEach(tr => list.appendChild(entryRow(tr, month, key, categories, draw, { sort: { id: entryKey(tr), scope: 'txn' } })));
    } else {
      // One group per category (as in the "კატეგორიები" page), with count and sum.
      const order = [];
      categories.filter(c => !c.parentId).forEach(top => {
        order.push(top);
        categories.filter(c => c.parentId === top.id).forEach(ch => order.push(ch));
      });
      categories.filter(c => c.parentId === FREE_BUCKET_ID).forEach(c => order.push(c));
      categories.forEach(c => { if (!order.includes(c)) order.push(c); });
      const unknown = { id: '__none', name: 'კატეგორიის გარეშე' };
      [...order, unknown].forEach(cat => {
        const group = txns.filter(tr => (cat === unknown ? !categories.some(c => c.id === tr.categoryId) : tr.categoryId === cat.id));
        if (!group.length) return;
        const sum = group.reduce((acc, tr) => acc + txnPlannedEur(tr, month.exchangeRate), 0);
        list.appendChild(el('div', { class: 'txn-group-title' }, [
          el('span', {}, [cat.color ? el('span', { class: 'color-dot', style: `background:${cat.color}` }) : null, ` ${cat.name}`]),
          el('span', { class: 'tabular-nums', text: `${group.length} · ${formatMoney(sum, 'EUR', 0)}` })
        ]));
        group.forEach(tr => list.appendChild(entryRow(tr, month, key, categories, draw, { sort: { id: entryKey(tr), scope: `txn:${cat.id}` } })));
      });
    }
  }

  draw();
  showPicked();
}

function filterBtn(label, onClick, tkey) {
  const btn = el('button', { class: 'filter-btn', text: label, 'aria-pressed': 'false', ...(tkey ? { 'data-tkey': tkey } : {}) });
  btn.addEventListener('click', onClick);
  return btn;
}

/**
 * Saves the new sequence of the rows on screen (maybe only a filtered part of the month) as the
 * month's own order; later months without an own order follow it.
 */
export function saveEntryOrder(key, sids) {
  if (sortMode() !== 'group') setSortMode('own'); // inside the groups the own order counts as well
  updateState(d => {
    const m = d.months[key];
    const all = arrangeEntries(m.transactions, d.months, key).map(entryKey);
    m.order = reorderWithin([...new Set(all)], sids);
    return d;
  });
}

/** "26.11" — the year is added only in the tooltip. */
const dayMonth = (iso) => (iso ? formatDate(iso).slice(0, 5) : '');

/**
 * One entry as the shared list row (v26) — on this page and inside the dashboard cards.
 * A tap opens the edit form — "delete" is there too. `extra` overrides parts of the row.
 */
export function entryRow(txn, month, key, categories, refresh, extra = {}) {
  const category = categories.find(c => c.id === txn.categoryId);
  const envelope = isEnvelope(txn);
  const overdue = !envelope && !txn.paid && txn.dueDate && txn.dueDate < todayISO();
  const georgia = !!(txn.toGeorgia || category?.georgiaTransfer);
  const facts = {};
  if (envelope) {
    const spent = envelopeUsed(txn, month.transactions, month.exchangeRate); // incl. extras bought with it
    const left = (txn.amountPlanned || 0) - spent;
    facts.amount = `${formatMoney(spent, txn.currency, 0)} / ${formatMoney(txn.amountPlanned, txn.currency, 0)}`;
    facts.date = '🛒';
    facts.amountSub = txn.paid ? 'დახურულია' : `დარჩა ${formatMoney(left, txn.currency, 0)}`;
    facts.amountBad = left < -0.004;
  } else {
    facts.amount = formatMoney(txn.paid ? (txn.amountActual ?? txn.amountPlanned) : txn.amountPlanned, txn.currency);
    facts.date = dayMonth(txn.dueDate);
    facts.dateTitle = formatDate(txn.dueDate);
    if (georgia) { facts.note = '📤'; facts.noteTitle = 'საქართველოში გადასარიცხი'; }
    if (txn.currency === 'GEL') facts.note = `≈ ${formatMoney(txnAmountEur(txn, month.exchangeRate), 'EUR', 0)}`;
  }
  const bank = bankLabel(txn, getState().settings); // only for a person with several banks
  if (bank && isTwoStep(txn, categories)) facts.bank = bank;
  const { cls = '', ...over } = extra;
  return listRow({
    name: txn.name, color: category?.color, colorTitle: category?.name, payer: txn.account, ...facts,
    action: payButton(txn, month, refresh),
    open: () => openTransactionForm(txn, key, refresh),
    cls: [txn.paid ? 'row--paid' : '', overdue ? 'row--overdue' : '', !txn.paid && txn.transferredAt ? 'row--moved' : '', cls].filter(Boolean).join(' '),
    ...over
  });
}

/** Deletes one entry after a question, with "↩ undo". Resolves true if it was deleted. */
async function deleteTransaction(txn, refresh) {
  const ok = await confirmDialog('წავშალო ეს ტრანზაქცია?', { danger: true, confirmLabel: 'წაშლა' });
  if (!ok) return false;
  const key = monthOfTxn(getState(), txn.id);
  const fresh = key && getState().months[key].transactions.find(t => t.id === txn.id);
  if (!fresh) return true; // already gone (deleted on the other phone meanwhile)
  const copy = JSON.parse(JSON.stringify(fresh));
  updateState(draft => {
    const m = findMonthByTxnId(draft, txn.id);
    if (m) {
      m.transactions = m.transactions.filter(t => t.id !== txn.id);
      // A deleted template transaction must not silently come back on the next render.
      if (copy.templateId) {
        if (!Array.isArray(m.skipTemplates)) m.skipTemplates = [];
        if (!m.skipTemplates.includes(copy.templateId)) m.skipTemplates.push(copy.templateId);
      }
    }
    return draft;
  });
  undoToast('წაიშალა', () => {
    updateState(draft => {
      const m = draft.months[key];
      if (!m || m.transactions.some(t => t.id === copy.id)) return draft;
      delete copy._u;
      m.transactions.push(copy);
      if (copy.templateId) m.skipTemplates = (m.skipTemplates || []).filter(id => id !== copy.templateId);
      return draft;
    });
    toast('დაბრუნდა ✓');
    refresh();
  });
  refresh();
  return true;
}

/**
 * Pay controls of one entry (always ONE element, so rows lay out the same everywhere):
 *  - one step (shared account): "○ გადახდა" → "✓ გადახდილია" (tap again = unpaid, with undo);
 *  - two steps (v19, a bill debited from a personal account): "⇄" (v26: a small icon button left of
 *    the main one, its words are for screen readers) = the money is moved to that account, and
 *    "○ ჩამოჭრა" = the bank took it. Debited implies transferred;
 *  - food/fuel budget: "＋ ხარჯი"; extras and spent-from-savings: a chip (already paid).
 * Used here and in the dashboard cards.
 */
export function payButton(txn, month, refresh) {
  if (txn.kind === 'extra') return el('span', { class: 'chip pay-tag', title: 'დამატებითი ხარჯი (უკვე გადახდილი)', text: '🧺 დამატებითი' });
  if (txn.kind === 'fromSavings') return el('span', { class: 'chip pay-tag', title: 'დანაზოგიდან გადახდილი ხარჯი', text: '💸 დანაზოგიდან' });
  if (isEnvelope(txn)) {
    const b = el('button', { type: 'button', class: 'pay-btn pay-btn--envelope', 'aria-label': 'ხარჯის ან ნაშთის ჩაწერა', text: '＋ ხარჯი' });
    b.addEventListener('click', (e) => { e.stopPropagation(); openEnvelopeDialog(txn.id, refresh); });
    return b;
  }
  const two = isTwoStep(txn, getState().categories);
  const payBtn = el('button', {
    type: 'button',
    class: 'pay-btn' + (txn.paid ? ' pay-btn--done' : ''),
    'aria-label': txn.paid ? `${two ? 'ჩამოჭრილია' : 'გადახდილია'} — დააჭირე გასაუქმებლად` : (two ? 'ჩამოჭრილად მონიშვნა' : 'გადახდილად მონიშვნა'),
    text: two ? (txn.paid ? t('btn.debited') : `○ ${t('btn.debit')}`) : (txn.paid ? t('btn.paid') : `○ ${t('btn.pay')}`)
  });
  payBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePaid(txn, refresh, two); });
  if (!two) return payBtn;

  const moved = isTransferred(txn);
  const moveBtn = el('button', {
    type: 'button',
    class: 'pay-btn pay-btn--move' + (moved ? ' pay-btn--done' : ''),
    'aria-label': txn.paid ? 'ჩამოჭრილია — ესე იგი გადატანილიცაა' : moved ? 'გადატანილია — დააჭირე გასაუქმებლად' : `${genitive(personName(txn.account))} ანგარიშზე გადატანილად მონიშვნა`,
    title: moved ? `${t('btn.transferred')} ${dayMonth(txn.transferredAt)}`.trim() : t('btn.transfer')
  }, [
    el('span', { 'aria-hidden': 'true', 'data-noedit': '', text: '⇄' }),
    el('span', { class: 'sr-only', text: moved ? t('btn.transferred') : `⇄ ${t('btn.transfer')}` })
  ]);
  if (txn.paid) moveBtn.disabled = true;
  moveBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const was = txn.transferredAt || null;
    updateState(draft => {
      const tr = findTxn(draft, txn.id);
      if (was) delete tr.transferredAt; else tr.transferredAt = todayISO();
      return draft;
    });
    if (was) {
      undoToast('გადატანა გაუქმდა', () => { updateState(draft => { findTxn(draft, txn.id).transferredAt = was; return draft; }); refresh(); });
    } else {
      toast(`⇄ გადატანილია — ${genitive(personName(txn.account))} ანგარიშზეა, ელოდება ჩამოჭრას ✓`);
    }
    refresh();
  });
  return el('span', { class: 'pay-group' }, [moveBtn, payBtn]);
}

/** Paid ↔ unpaid (with undo). Variable or ₾ bills ask for the real amount first. */
function togglePaid(txn, refresh, two) {
  if (txn.paid) {
    const before = { paid: txn.paid, paidAt: txn.paidAt, rateAtPayment: txn.rateAtPayment, amountActual: txn.amountActual };
    updateState(draft => {
      const tr = findTxn(draft, txn.id);
      tr.paid = false; tr.paidAt = null; tr.rateAtPayment = null;
      return draft;
    });
    undoToast(two ? 'ჩამოჭრა გაუქმდა' : 'გადაუხდელად აღინიშნა', () => {
      updateState(draft => { Object.assign(findTxn(draft, txn.id), before); return draft; });
      refresh();
    });
    refresh();
    return;
  }
  if (txnIsVariable(txn) || txn.currency === 'GEL') {
    openActualAmountDialog(txn, () => refresh());
    return;
  }
  updateState(draft => {
    const tr = findTxn(draft, txn.id);
    tr.paid = true; tr.paidAt = todayISO(); tr.rateAtPayment = null;
    tr.amountActual = tr.amountActual ?? tr.amountPlanned;
    return draft;
  });
  toast(two ? 'ჩამოჭრილად აღინიშნა ✓' : 'გადახდილად აღინიშნა ✓');
  refresh();
}

function txnIsVariable(txn) {
  // A transaction is "variable" if it came from a variable-type template.
  const state = getState();
  if (!txn.templateId) return false;
  const tpl = state.templates.find(t => t.id === txn.templateId);
  return tpl ? tpl.type === 'variable' : false;
}

function findTxn(draft, id) {
  for (const key of Object.keys(draft.months)) {
    const t = draft.months[key].transactions.find(x => x.id === id);
    if (t) return t;
  }
  return null;
}
function findMonthByTxnId(draft, id) {
  for (const key of Object.keys(draft.months)) {
    if (draft.months[key].transactions.some(x => x.id === id)) return draft.months[key];
  }
  return null;
}

function openActualAmountDialog(txn, onDone) {
  const state = getState();
  const month = findMonthByTxnId(state, txn.id) || state.months[getSelectedMonth()];
  const isGel = txn.currency === 'GEL';
  const two = isTwoStep(txn, state.categories);
  const form = el('form', {});
  form.appendChild(el('p', { class: 'card__sub', text: `გეგმა: ${formatMoney(txn.amountPlanned, txn.currency)}` }));
  const input = el('input', { type: 'text', inputmode: 'decimal', value: txn.amountPlanned.toFixed(2).replace('.', ',') });
  form.appendChild(el('div', { class: 'field' }, [el('label', { text: `${two ? 'ჩამოჭრილი' : 'გადახდილი'} თანხა (${isGel ? '₾' : '€'})` }), input]));

  let rateInput = null;
  const eurPreview = el('div', { class: 'card__sub tabular-nums' });
  if (isGel) {
    rateInput = el('input', { type: 'text', inputmode: 'decimal', value: String(month.exchangeRate).replace('.', ',') });
    const bankBtn = el('button', { type: 'button', class: 'btn btn--secondary btn--sm', text: '🏦 საქ. ბანკის კურსი' });
    bankBtn.addEventListener('click', async () => {
      try {
        const r = await fetchEurGelRate();
        rateInput.value = String(r.rate).replace('.', ',');
        updatePreview();
        toast(`${r.source}: ${String(r.rate).replace('.', ',')}`);
      } catch (e) { toast(e.message, 'error'); }
    });
    form.appendChild(el('div', { class: 'field' }, [
      el('label', { text: 'კურსი, რომლითაც გადაცვალე (1 € = ? ₾) — გადახდის შემდეგ აღარ შეიცვლება' }),
      el('div', { style: 'display:flex;gap:8px;align-items:center' }, [rateInput, bankBtn])
    ]));
    form.appendChild(eurPreview);
  }
  function updatePreview() {
    if (!isGel) return;
    const amt = parseAmountInput(input.value), rate = parseAmountInput(rateInput.value, 4);
    eurPreview.textContent = rate > 0 ? `≈ ${formatMoney(amt / rate, 'EUR')}` : '';
  }
  input.addEventListener('input', updatePreview);
  if (rateInput) rateInput.addEventListener('input', updatePreview);
  updatePreview();

  const actions = el('div', { class: 'btn-row' });
  const saveBtn = el('button', { class: 'btn btn--primary', type: 'submit', text: two ? t('btn.debited') : t('btn.paid') });
  actions.appendChild(saveBtn);
  form.appendChild(actions);

  const { close } = openModal(form, { title: txn.name });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const actual = parseAmountInput(input.value);
    if (actual < 0) return;
    const rate = isGel ? parseAmountInput(rateInput.value, 4) : null;
    if (isGel && !(rate > 0)) { toast('ჩაწერე სწორი კურსი', 'error'); return; }
    updateState(draft => {
      const t = findTxn(draft, txn.id);
      t.paid = true;
      t.paidAt = todayISO();
      t.amountActual = actual;
      t.rateAtPayment = isGel ? rate : null;
      return draft;
    });
    toast(two ? 'ჩამოჭრილად აღინიშნა ✓' : 'გადახდილად აღინიშნა ✓');
    close();
    onDone();
    offerTemplateAmount(txn, actual, onDone);
  });
}

// ---------------- v20: keep the template in step with what really happens ----------------

/**
 * A FIXED bill was paid with a different amount than its template says (e.g. the insurance went
 * up): ask once whether the template — and the unpaid entries already made for later months —
 * should use the new amount too. Variable bills (electricity…) change anyway, so no question.
 */
function offerTemplateAmount(txn, actual, onDone) {
  if (!isOn('templateSync') || !txn.templateId) return;
  const tpl = getState().templates.find(x => x.id === txn.templateId);
  if (!tpl || tpl.type !== 'fixed' || tpl.currency !== txn.currency || Math.abs((tpl.amount || 0) - actual) < 0.005) return;
  setTimeout(async () => {
    const ok = await confirmDialog(`„${tpl.name}": გადახდილია ${formatMoney(actual, tpl.currency)}, შაბლონში კი ${formatMoney(tpl.amount, tpl.currency)} წერია. შაბლონშიც ჩავწერო ${formatMoney(actual, tpl.currency)}, რომ შემდეგ თვეებში ასე მოვიდეს?`,
      { confirmLabel: 'კი, შაბლონშიც', cancelLabel: 'არა, მხოლოდ ამჯერად' });
    if (!ok) return;
    const fromKey = monthOfTxn(getState(), txn.id);
    let n = 0;
    updateState(d => {
      const tp = d.templates.find(x => x.id === tpl.id);
      if (tp) tp.amount = actual;
      Object.keys(d.months).filter(k => fromKey && k > fromKey).forEach(k => d.months[k].transactions.forEach(t => {
        if (t.templateId === tpl.id && !t.paid && Math.abs(t.amountPlanned - tpl.amount) < 0.005) { t.amountPlanned = actual; n += 1; }
      }));
      return d;
    });
    toast(`შაბლონი განახლდა ✓${n ? ` (+ ${n} ჩანაწერი შემდეგ თვეებში)` : ''}`);
    onDone();
  }, 350);
}

function monthOfTxn(state, id) {
  return Object.keys(state.months).find(k => state.months[k].transactions.some(t => t.id === id)) || null;
}

/** Fields of an entry that differ from its template (what the user changed in the entry). */
function templateDiff(tpl, tr, before) {
  const out = [];
  const add = (field, label, now, was, tplVal, show) => {
    if (now !== was && now !== tplVal) out.push({ field, label, value: now, show: show || String(now) });
  };
  add('name', 'სახელი', tr.name, before.name, tpl.name);
  add('amount', 'თანხა', tr.amountPlanned, before.amountPlanned, tpl.amount, formatMoney(tr.amountPlanned, tr.currency));
  add('categoryId', 'კატეგორია', tr.categoryId, before.categoryId, tpl.categoryId, (getState().categories.find(c => c.id === tr.categoryId) || {}).name);
  add('account', 'ვინ იხდის', tr.account, before.account, tpl.account || 'shared', personName(tr.account));
  add('bank', '🏦 ბანკი', tr.bank, before.bank, tpl.bank, bankLabel(tr, getState().settings));
  add('currency', 'ვალუტა', tr.currency, before.currency, tpl.currency);
  add('toGeorgia', 'საქართველოში', !!tr.toGeorgia, !!before.toGeorgia, !!tpl.toGeorgia, tr.toGeorgia ? 'კი' : 'არა');
  const day = (iso) => (iso || '').slice(8, 10);
  if (day(tr.dueDate) && day(tr.dueDate) !== day(before.dueDate) && day(tr.dueDate) !== day(tpl.firstDueDate)) out.push({ field: 'day', label: 'გადახდის დღე', value: day(tr.dueDate), show: day(tr.dueDate) });
  return out;
}

/** After editing an entry made from a template: "should the template change too?" */
function offerTemplateUpdate(before, onDone) {
  if (!isOn('templateSync') || !before.templateId) return;
  const s = getState();
  const tpl = s.templates.find(x => x.id === before.templateId);
  const key = monthOfTxn(s, before.id);
  const tr = key && s.months[key].transactions.find(t => t.id === before.id);
  if (!tpl || !tr) return;
  const diff = templateDiff(tpl, tr, before);
  if (!diff.length) return;
  setTimeout(async () => {
    const ok = await confirmDialog(`შაბლონიც შევცვალო, რომ შემდეგ თვეებშიც ასე მოვიდეს? (${diff.map(d => `${d.label}: ${d.show}`).join('; ')})`,
      { confirmLabel: 'კი, შაბლონიც', cancelLabel: 'არა, მხოლოდ ეს ჩანაწერი' });
    if (!ok) return;
    updateState(d => {
      const tp = d.templates.find(x => x.id === tpl.id);
      if (!tp) return d;
      diff.forEach(x => {
        if (x.field === 'day' && tp.firstDueDate && tp.firstDueDate.length >= 8) tp.firstDueDate = `${tp.firstDueDate.slice(0, 8)}${x.value}`;
        else if (x.field === 'account') { tp.account = x.value; tp.owner = x.value; } else tp[x.field] = x.value;
      });
      return d;
    });
    toast('შაბლონი განახლდა ✓');
    onDone();
  }, 350);
}

export function openTransactionForm(existing, monthKeyStr, onSaved, presets = {}) {
  if (!existing && !guard(monthKeyStr)) return;
  const state = getState();
  const isEdit = !!existing;
  const form = el('form', {});

  const nameInput = el('input', { type: 'text', value: existing?.name || '' });
  const categorySelect = categoryOptions(state.categories, existing?.categoryId || presets.categoryId);
  const georgiaBox = el('input', { type: 'checkbox' });
  georgiaBox.checked = !!(existing ? existing.toGeorgia : presets.toGeorgia);
  if (existing) categorySelect.value = existing.categoryId;

  const currencySelect = el('select', {}, [el('option', { value: 'EUR', text: 'EUR' }), el('option', { value: 'GEL', text: 'GEL' })]);
  currencySelect.value = existing?.currency || 'EUR';

  const amountInput = el('input', { type: 'text', inputmode: 'decimal', value: (existing?.amountPlanned ?? 0).toFixed(2).replace('.', ',') });
  // v18: a PAID entry shows (and saves) the amount that was really paid — before, the form only
  // changed the plan, so the list (which shows the paid amount) kept the old number.
  const fromSav = !!existing && existing.kind === 'fromSavings';
  const showPaid = !!existing && existing.paid && !isEnvelope(existing);
  const paidInput = showPaid ? el('input', { type: 'text', inputmode: 'decimal', value: Number(existing.amountActual ?? existing.amountPlanned ?? 0).toFixed(2).replace('.', ',') }) : null;
  if (fromSav && paidInput) amountInput.value = paidInput.value;

  const dueDateInput = el('input', { type: 'date', value: existing?.dueDate || `${monthKeyStr}-01` });

  const accountSelect = el('select', {}, Object.entries(PAYER_LABELS).map(([v, t]) => el('option', { value: v, text: v === 'shared' ? 'საერთო ანგარიში' : t })));
  accountSelect.value = existing?.account || presets.account || 'shared';
  const bank = bankField(accountSelect, existing);

  // v19: a bill from a personal account — is the money already moved to that account?
  const movedBox = el('input', { type: 'checkbox' });
  movedBox.checked = !!(existing && existing.transferredAt);
  const movedField = el('label', { class: 'field checkbox-field' }, [movedBox, el('span', { text: '⇄ გადატანილია — ფული ამ ანგარიშზეა, ჩამოჭრის მოლოდინში' })]);
  const syncMoved = () => {
    const probe = { ...(existing || {}), kind: existing?.kind, account: accountSelect.value, categoryId: categorySelect.value };
    movedField.hidden = !isTwoStep(probe, state.categories) || !!existing?.paid;
  };
  accountSelect.addEventListener('change', syncMoved);
  categorySelect.addEventListener('change', syncMoved);
  syncMoved();
  /** Writes the transfer status onto the saved entry (inside updateState). */
  const applyMoved = (tr, cats) => {
    if (!tr) return;
    if (!isTwoStep(tr, cats)) { delete tr.transferredAt; return; }
    if (tr.paid) return; // debited = transferred anyway
    if (movedBox.checked) tr.transferredAt = tr.transferredAt || todayISO(); else delete tr.transferredAt;
  };

  const noteInput = el('input', { type: 'text', value: existing?.note || '' });

  // New expense that will repeat: save it as a template too (and keep it in this month).
  const asTemplateBox = el('input', { type: 'checkbox' });
  const cycleSelect = el('select', {}, [
    el('option', { value: '1', text: 'ყოველ თვე' }),
    el('option', { value: '2', text: '2 თვეში ერთხელ' }),
    el('option', { value: '3', text: '3 თვეში ერთხელ' }),
    el('option', { value: '6', text: '6 თვეში ერთხელ' }),
    el('option', { value: '12', text: 'წელიწადში ერთხელ' })
  ]);
  const typeSelect = el('select', {}, [
    el('option', { value: 'fixed', text: 'ფიქსირებული' }),
    el('option', { value: 'variable', text: 'ცვლადი' }),
    el('option', { value: 'envelope', text: '🛒 ყოველდღიური ბიუჯეტი' })
  ]);
  const tplExtra = el('div', { class: 'field-row', hidden: 'true' }, [
    el('div', { class: 'field' }, [el('label', { text: 'რამდენად ხშირად' }), cycleSelect]),
    el('div', { class: 'field' }, [el('label', { text: 'ტიპი' }), typeSelect])
  ]);
  asTemplateBox.addEventListener('change', () => { tplExtra.hidden = !asTemplateBox.checked; });
  const asTemplateField = isEdit && (existing.templateId || fromSav || existing.kind === 'extra') ? null : el('div', {}, [
    el('label', { class: 'field checkbox-field' }, [asTemplateBox, el('span', { text: '🔁 შაბლონადაც შევინახო — მომავალ თვეებშიც ავტომატურად მოვა' })]),
    tplExtra
  ]);

  // .filter(Boolean): a native append() would print "null" for the parts that do not apply
  form.append(...[
    el('div', { class: 'field' }, [el('label', { text: 'სახელი' }), nameInput]),
    el('div', { class: 'field-row' }, [
      fromSav ? null : el('div', { class: 'field' }, [el('label', { text: showPaid ? 'გეგმა (დაგეგმილი თანხა)' : 'თანხა' }), amountInput]),
      showPaid ? el('div', { class: 'field' }, [el('label', { text: '✓ გადახდილი თანხა' }), paidInput]) : null,
      el('div', { class: 'field' }, [el('label', { text: 'ვალუტა' }), currencySelect])
    ]),
    showPaid && !fromSav ? el('p', { class: 'card__sub', text: 'გადახდილ ჩანაწერს ორი თანხა აქვს: გეგმა და რეალურად გადახდილი. სიაში და ჯამებში ჩანს გადახდილი.' }) : null,
    showPaid && existing.currency === 'GEL' && existing.rateAtPayment ? el('p', { class: 'card__sub tabular-nums', text: `≈ ${formatMoney(txnAmountEur(existing, existing.rateAtPayment), 'EUR')} (კურსი ${String(existing.rateAtPayment).replace('.', ',')})` }) : null,
    fromSav ? el('p', { class: 'card__sub', text: '💸 ეს ხარჯი დანაზოგიდან გადაიხადეთ — თანხა აკლდება დანაზოგის ნაშთს.' }) : null,
    el('div', { class: 'field' }, [el('label', { text: 'კატეგორია' }), categorySelect]),
    el('div', { class: 'field' }, [el('label', { text: 'ვინ იხდის (ვისი ანგარიშიდან)' }), accountSelect]),
    bank.field,
    movedField,
    el('div', { class: 'field' }, [el('label', { text: 'გადახდის თარიღი' }), dueDateInput]),
    el('label', { class: 'field checkbox-field' }, [georgiaBox, el('span', { text: '📤 საქართველოში გადასარიცხი' })]),
    el('div', { class: 'field' }, [el('label', { text: 'შენიშვნა' }), noteInput]),
    asTemplateField
  ].filter(Boolean));

  const actions = el('div', { class: 'btn-row' });
  if (isEdit) {
    const del = el('button', { class: 'btn btn--danger-ghost', type: 'button', text: 'წაშლა' });
    del.addEventListener('click', async () => { if (await deleteTransaction(existing, onSaved)) whenHistorySettled(() => close()); });
    actions.appendChild(del);
  }
  actions.appendChild(el('button', { class: 'btn btn--primary', type: 'submit', text: isEdit ? 'შენახვა' : 'დამატება' }));
  form.appendChild(actions);

  const { close } = openModal(form, { title: isEdit ? 'ტრანზაქციის რედაქტირება' : 'ახალი ხარჯი ამ თვეში' });
  if (!isEdit) nameInput.focus();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    if (!name) { toast('შეავსე სახელი', 'error'); return; }
    const paidAmount = paidInput ? parseAmountInput(paidInput.value) : null;
    if (paidInput && !(paidAmount > 0)) { toast('ჩაწერე სწორი გადახდილი თანხა', 'error'); return; }
    // a "from savings" entry has no plan of its own (planned 0) — only the paid amount
    const amount = fromSav ? 0 : parseAmountInput(amountInput.value);
    if (!fromSav && amount <= 0) { toast('ჩაწერე სწორი თანხა', 'error'); return; }

    let madeTemplate = false;
    updateState(draft => {
      if (asTemplateBox.checked) {
        // Template first; the month's transaction is then created FROM it (linked, no duplicates).
        const tplId = uid('tpl');
        draft.templates.push({
          id: tplId, name, categoryId: categorySelect.value, type: typeSelect.value,
          amount, currency: currencySelect.value, cycleMonths: Number(cycleSelect.value) || 1,
          firstDueDate: dueDateInput.value || `${monthKeyStr}-01`, owner: accountSelect.value, account: accountSelect.value,
          toGeorgia: georgiaBox.checked, active: true, oneTime: false
        });
        bank.apply(draft.templates[draft.templates.length - 1], draft);
        madeTemplate = true;
        if (isEdit) {
          const m = findMonthByTxnId(draft, existing.id);
          const t = findTxn(draft, existing.id);
          Object.assign(t, { templateId: tplId, name, categoryId: categorySelect.value, currency: currencySelect.value, amountPlanned: amount, dueDate: dueDateInput.value, owner: accountSelect.value, account: accountSelect.value, toGeorgia: georgiaBox.checked, note: noteInput.value });
          bank.apply(t, draft);
          if (paidInput && t.paid) t.amountActual = paidAmount;
          applyMoved(t, draft.categories);
          if (m && !m.preparedAt) m.addedSingly = true;
        } else {
          addTemplateToMonth(draft, tplId, monthKeyStr);
          const t = draft.months[monthKeyStr].transactions.find(x => x.templateId === tplId);
          if (t) { t.note = noteInput.value; t.dueDate = dueDateInput.value || t.dueDate; applyMoved(t, draft.categories); }
        }
        return draft;
      }
      if (isEdit) {
        const t = findTxn(draft, existing.id);
        Object.assign(t, {
          name, categoryId: categorySelect.value, currency: currencySelect.value,
          amountPlanned: amount, dueDate: dueDateInput.value, owner: accountSelect.value, account: accountSelect.value, toGeorgia: georgiaBox.checked, note: noteInput.value
        });
        bank.apply(t, draft);
        if (paidInput && t.paid) t.amountActual = paidAmount;
        applyMoved(t, draft.categories);
      } else {
        ensureMonth(draft, monthKeyStr);
        const list = draft.months[monthKeyStr].transactions;
        list.push({
          id: uid('txn'), templateId: null, name, categoryId: categorySelect.value,
          owner: accountSelect.value, account: accountSelect.value, toGeorgia: georgiaBox.checked, currency: currencySelect.value, amountPlanned: amount,
          amountActual: null, paid: false, paidAt: null, rateAtPayment: null,
          dueDate: dueDateInput.value, note: noteInput.value
        });
        bank.apply(list[list.length - 1], draft);
        applyMoved(list[list.length - 1], draft.categories);
      }
      return draft;
    });
    toast(madeTemplate ? 'შენახულია ✓ — შაბლონიც შეიქმნა, მომავალ თვეებშიც მოვა' : 'შენახულია ✓');
    close();
    onSaved();
    if (isEdit && !madeTemplate) offerTemplateUpdate(existing, onSaved);
  });
}
