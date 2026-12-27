// views/dash/savings.js — the one 💰 savings card (v17) and "💸 დანაზოგიდან დავხარჯე" (v18).

import { updateState } from '../../state.js';
import { computeSavingsOverview, formatMoney, parseAmountInput, savingsCategories, isFromSavings, FREE_BUCKET_ID } from '../../calc.js';
import { spendFromSavings, transferSavings } from '../../actions.js';
import { el, openModal, toast, undoToast } from '../../ui.js';
import { tx, personTag } from '../../texts.js';
import { payerChip } from '../../components.js';
import { expanded, markDone } from './shared.js';
import { openSavingsTransferDialog } from './blocks.js';
import { change } from './payday.js';
import { sortEntries } from '../../sorting.js';
import { entryRow, openTransactionForm } from '../transactions.js';
import { isOn } from '../../features.js';
import { goalProgress } from '../../insights.js';
import { reorderWithin } from '../../order.js';
import { makeSortable } from '../../sortable.js';

/**
 * 💰 One card for all savings: each saving (whose, short/long term) with plan and what is
 * transferred, totals for short-term, long-term and all. v29: each saving has its own "გადარიცხვა"
 * button, and a tap on it opens its entries right there, inside the same card.
 */
export function savingsCard(ctx) {
  const { dash, categories, rerender, month, key } = ctx;
  const blocks = dash.buckets.filter(b => b.goalType === 'min');
  if (!blocks.length) return [];
  const so = computeSavingsOverview(ctx.month, categories, ctx.state.months, ctx.key);
  const card = el('div', { class: 'card stat-card stat-card--wide savings-card' });
  card.appendChild(el('div', { class: 'stat-card__label', ...tx('card.savings') }));
  card.appendChild(el('div', { class: 'stat-card__value tabular-nums', text: formatMoney(so.total.planned, 'EUR') }));
  const m0 = (v) => formatMoney(v, 'EUR', 0);
  const TERM = { short: 'მოკლევადიანი', long: 'გრძელვადიანი' };
  const list = el('div', { class: 'savings-list' });
  const goalsOn = isOn('goals');
  so.items.forEach(r => {
    const none = r.planned <= 0.004 && r.done <= 0.004; // nothing planned this month: "0 / 0", no ✓
    const done = !none && r.open <= 0.5;
    const cat = categories.find(c => c.id === r.id);
    const g = goalsOn ? goalProgress(cat, r.balance, ctx.key) : null;
    let goalBox = null;
    if (goalsOn) {
      const goalBtn = el('button', { type: 'button', class: 'link-btn', title: 'მიზნის დამატება' }, g
        ? [el('span', { text: `🎯 ${m0(g.goal)}${g.by ? ` · ${g.by.slice(5, 7)}.${g.by.slice(0, 4)}-მდე` : ''}` })]
        : [el('span', { 'aria-hidden': 'true', text: '🎯' }), el('span', { class: 'sr-only', text: 'მიზნის დამატება' })]);
      goalBtn.addEventListener('click', (e) => { e.stopPropagation(); openGoalDialog(cat, ctx); });
      goalBox = [goalBtn, !g ? null : el('div', { class: 'goal-row' }, [
        goalBtn,
        el('span', { class: 'detail-row__meta tabular-nums' + (g.late ? ' text-danger' : ''), text: `${Math.round(g.pct)}%${g.left > 0.5 ? ` · აკლია ${m0(g.left)}` : ' ✓'}${g.perMonth ? ` · თვეში ${m0(g.perMonth)}` : ''}` }),
        el('div', { class: 'goal-bar' }, [el('div', { class: 'goal-bar__fill', style: `width:${g.pct}%` })])
      ])];
    }
    const id = `sav:${r.id}`;
    const isOpen = expanded.has(id);
    const flip = () => { if (isOpen) expanded.delete(id); else expanded.add(id); rerender(); };
    const more = el('button', { type: 'button', class: 'link-btn savings-item__more', 'aria-expanded': String(isOpen), 'aria-label': `${r.name}: ჩანაწერები`, text: isOpen ? '▴' : '▾' });
    more.addEventListener('click', (e) => { e.stopPropagation(); flip(); });
    const pay = none ? null : el('button', { type: 'button', class: 'pay-btn' + (done ? ' pay-btn--done' : ''), text: done ? '✓ გადარიცხულია' : '○ გადარიცხვა' });
    if (pay) pay.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!done) openSavingsTransferDialog({ id: r.id, name: r.name, one: true }, ctx);
      else change(d => transferSavings(d, key, { categoryIds: [r.id], done: false }), '', rerender);
    });
    const item = el('div', { class: 'savings-item' + (done ? ' savings-item--done' : none ? ' savings-item--none' : ''), 'data-sid': r.id, 'data-sscope': 'savings' }, [
      el('div', { class: 'row__line' }, [
        el('span', { class: 'savings-item__icon', text: done ? '✓' : none ? '0' : '⏳' }),
        el('div', { class: 'row__name', title: r.name, text: r.name }),
        goalBox && !goalBox[1] ? goalBox[0] : null,
        more
      ]),
      el('div', { class: 'row__line savings-item__line' }, [
        el('span', { class: 'row__meta' }, [payerChip(r.owner)]),
        // the term is not repeated when the name already says it
        el('span', { class: 'row__note', text: r.name.includes(TERM[r.term]) ? '' : TERM[r.term] || '' }),
        el('span', { class: 'row__amount tabular-nums', text: `${m0(r.done)} / ${m0(r.planned)}` }),
        pay
      ]),
      r.balance !== null || r.withdrawn > 0.004 ? el('div', { class: 'fact-line tabular-nums' }, [
        el('span', { text: r.balance !== null ? `ნაშთი სულ ${m0(r.balance)}` : '' }),
        r.withdrawn > 0.004 ? el('span', { text: `💸 დაიხარჯა ${m0(r.withdrawn)}` }) : null
      ]) : null,
      goalBox ? goalBox[1] : null,
      isOpen ? savingEntries(r, ctx) : null
    ]);
    item.addEventListener('click', (e) => {
      if (document.body.classList.contains('text-edit-mode') || e.target.closest('button, input, select, a, label, .savings-item__box')) return;
      flip();
    });
    list.appendChild(item);
  });
  card.appendChild(makeSortable(list, (scope, sids) => {
    updateState(d => { d.settings.categoryOrder = reorderWithin(d.categories.map(c => c.id), sids); return d; });
    rerender();
  }));
  // money taken OUT of savings for an expense — one step, no editing of the transfer
  const spendBtn = el('button', { type: 'button', class: 'btn btn--secondary btn--sm', text: '💸 დანაზოგიდან დავხარჯე' });
  spendBtn.addEventListener('click', (e) => { e.stopPropagation(); openSpendFromSavingsDialog(ctx); });
  card.appendChild(el('div', { class: 'btn-row savings-card__actions' }, [spendBtn]));
  const totals = el('table', { class: 'split-table savings-totals tabular-nums' });
  const anyOut = so.total.withdrawn > 0.004;
  totals.appendChild(el('thead', {}, [el('tr', {}, [el('th', { text: '' }), el('th', { text: 'გეგმა' }), el('th', { text: 'გადარიცხული' }), anyOut ? el('th', { text: 'დაიხარჯა' }) : null].filter(Boolean))]));
  const row = (label, x, cls = '') => el('tr', { class: cls }, [el('th', { scope: 'row', text: label }), el('td', { text: m0(x.planned) }), el('td', { text: m0(x.done) }), anyOut ? el('td', { text: x.withdrawn > 0.004 ? `−${m0(x.withdrawn)}` : '—' }) : null].filter(Boolean));
  totals.appendChild(el('tbody', {}, [
    so.items.some(r => r.term === 'short') ? row('მოკლევადიანი', so.short) : null,
    so.items.some(r => r.term === 'long') ? row('გრძელვადიანი', so.long) : null,
    row('ჯამში', so.total, 'savings-totals__all')
  ].filter(Boolean)));
  card.appendChild(totals);
  if (so.total.planned + so.total.done > 0.004 && so.items.every(r => r.open <= 0.5)) markDone(card, 'ყველაფერი გადარიცხულია');
  void month;
  return card;
}

/** The entries of one saving this month (transfers and what was spent from it), inside its row. */
function savingEntries(r, ctx) {
  const { month, key, categories, rerender, state } = ctx;
  const txns = sortEntries(month.transactions.filter(t => (t.categoryId === r.id && !isFromSavings(t)) || (isFromSavings(t) && t.fromSavings === r.id)), state, key);
  const add = el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: '+ ახალი ჩანაწერი' });
  add.addEventListener('click', () => openTransactionForm(null, key, rerender, { categoryId: r.id, account: r.owner }));
  return el('div', { class: 'savings-item__box' }, [
    txns.length ? el('div', { class: 'card-list' }, txns.map(t => entryRow(t, month, key, categories, rerender))) : el('div', { class: 'card__sub', text: 'ამ თვეში ჩანაწერი არ არის.' }), add
  ]);
}

/** 🎯 Goal of a saving: amount and (optional) month to reach it by. Empty amount = no goal. */
function openGoalDialog(cat, ctx) {
  if (!cat) return;
  const form = el('form', {});
  form.appendChild(el('p', { class: 'card__sub', text: 'რამდენი გინდა დააგროვო და რომელ თვემდე. აპი ითვლის, თვეში რამდენი უნდა გადარიცხო (ნაშთი = ყველა გადარიცხვა − დახარჯული).' }));
  const amount = el('input', { type: 'text', inputmode: 'decimal', value: cat.goalAmount ? String(cat.goalAmount).replace('.', ',') : '', placeholder: '0' });
  const by = el('input', { type: 'month', value: cat.goalBy || '' });
  form.append(
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', { text: 'მიზანი (€)' }), amount]),
      el('div', { class: 'field' }, [el('label', { text: 'ვადა (თვე)' }), by])
    ]),
    el('div', { class: 'btn-row' }, [el('button', { class: 'btn btn--primary', type: 'submit', text: 'შენახვა' })])
  );
  const { close } = openModal(form, { title: `🎯 ${cat.name}` });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = parseAmountInput(amount.value);
    updateState(d => {
      const c = d.categories.find(x => x.id === cat.id);
      if (!c) return d;
      if (v > 0) { c.goalAmount = v; c.goalBy = /^\d{4}-\d{2}$/.test(by.value) ? by.value : ''; } else { delete c.goalAmount; delete c.goalBy; }
      return d;
    });
    close();
    toast(v > 0 ? 'მიზანი შენახულია ✓' : 'მიზანი მოიხსნა');
    ctx.rerender();
  });
}

/**
 * "💸 დანაზოგიდან დავხარჯე": an expense paid with saved money. Recorded as a paid expense in the
 * chosen category and subtracted from that saving's balance — the month's transfer stays as it was.
 */
import { guard } from '../../dailyKit.js';
export function openSpendFromSavingsDialog(ctx) {
  if (!guard(ctx.key)) return;
  const { key, categories, rerender, state } = ctx;
  const savs = savingsCategories(categories);
  if (!savs.length) { toast('დანაზოგის კატეგორია არ არის', 'error'); return; }
  const balances = computeSavingsOverview(ctx.month, categories, state.months, key).items;
  const form = el('form', {});
  form.appendChild(el('p', { class: 'card__sub', text: 'ხარჯი ჩაიწერება გადახდილად და დააკლდება არჩეული დანაზოგის ნაშთს. ამ თვის გადარიცხვა უცვლელი რჩება.' }));
  const from = el('select', {}, savs.map(c => {
    const b = balances.find(x => x.id === c.id);
    return el('option', { value: c.id, text: `${c.name} · ${personTag(c.owner || 'shared')}${b && b.balance !== null ? ` (ნაშთი ${formatMoney(b.balance, 'EUR', 0)})` : ''}` });
  }));
  const name = el('input', { type: 'text', placeholder: 'რაში (მაგ. მანქანის შეკეთება)', maxlength: '80' });
  const amount = el('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00' });
  const spendCats = categories.filter(c => !savs.some(s => s.id === c.id));
  const cat = el('select', {}, spendCats.map(c => el('option', { value: c.id, text: `${c.parentId && c.parentId !== FREE_BUCKET_ID ? '↳ ' : ''}${c.name}` })));
  const ess = spendCats.find(c => c.id === 'cat_essentials') || spendCats[0];
  if (ess) cat.value = ess.id;
  form.append(
    el('div', { class: 'field' }, [el('label', { text: 'რომელი დანაზოგიდან' }), from]),
    el('div', { class: 'field' }, [el('label', { text: 'რაში დაიხარჯა' }), name]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', { text: 'თანხა (€)' }), amount]),
      el('div', { class: 'field' }, [el('label', { text: 'ხარჯის კატეგორია' }), cat])
    ])
  );
  form.appendChild(el('div', { class: 'btn-row' }, [el('button', { class: 'btn btn--primary', type: 'submit', text: '✓ ჩაწერა' })]));
  const { close } = openModal(form, { title: '💸 დანაზოგიდან ხარჯი' });
  setTimeout(() => name.focus(), 50);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    let msg = '';
    let newId = null;
    try {
      updateState(d => {
        msg = spendFromSavings(d, key, { savingsCategoryId: from.value, amount: parseAmountInput(amount.value), name: name.value.trim() || 'დანაზოგიდან ხარჯი', categoryId: cat.value });
        newId = d.months[key].transactions[d.months[key].transactions.length - 1].id;
        return d;
      });
    } catch (err) { toast(err.message, 'error'); return; }
    close();
    undoToast(msg, () => {
      updateState(d => { d.months[key].transactions = d.months[key].transactions.filter(t => t.id !== newId); return d; });
      rerender();
    });
    rerender();
  });
}
