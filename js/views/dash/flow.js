// views/dash/flow.js — money-flow helpers on the dashboard (v20, each can be switched off):
// 📅 upcoming debits, 🏦 bank-balance check (the payday card is in payday.js).

import { getState, updateState, todayISO, budgetMonthKey } from '../../state.js';
import { formatMoney } from '../../calc.js';
import { calendarItems, bankCheck } from '../../insights.js';
import { el } from '../../ui.js';
import { tx, personTag, personIcon } from '../../texts.js';
import { banksOf } from '../../banks.js';
import { expanded, inlineNumberField, cardHead } from './shared.js';
import { entryRow } from '../transactions.js';

/** 📅 The next debits by date; warns when a personal-account bill is near but not moved yet. */
export function calendarCard(ctx) {
  const { month, key, categories, rerender } = ctx;
  const today = todayISO();
  if (key < budgetMonthKey() && !month.transactions.some(t => !t.paid)) return [];
  const items = calendarItems(month, categories, today, 10);
  const card = el('div', { class: 'card stat-card stat-card--wide calendar-card' });
  card.appendChild(el('div', { class: 'stat-card__label', ...tx('card.calendar') }));
  const warn = items.filter(x => x.warn || x.overdue).length;
  card.appendChild(el('div', { class: 'stat-card__value tabular-nums' + (warn ? ' text-danger' : ''), text: items.length ? `${items.length}` : '✓' }));
  if (!items.length) {
    card.appendChild(el('div', { class: 'stat-card__sub', text: 'მომდევნო 10 დღეში ჩამოსაჭრელი არაფერია.' }));
    return card;
  }
  const late = items.filter(x => x.daysTo < 0).length;
  const notMoved = items.filter(x => x.warn).length;
  if (late || notMoved) card.appendChild(el('div', { class: 'fact-line text-danger' }, [
    late ? el('span', { text: `ვადაგასული: ${late}` }) : null,
    notMoved ? el('span', { text: `⚠️ ჯერ არ არის გადატანილი: ${notMoved}` }) : null
  ]));
  const open = expanded.has('calendar');
  const list = el('div', { class: 'card-list' });
  const dayLabel = (d) => (d < 0 ? null : d === 0 ? 'დღეს' : d === 1 ? 'ხვალ' : `${d} დღეში`);
  (open ? items : items.slice(0, 4)).forEach(x => {
    list.appendChild(entryRow(x.t, month, key, categories, rerender, {
      amountSub: dayLabel(x.daysTo), cls: 'cal-row--interactive' + (x.warn ? ' row--warn' : '')
    }));
  });
  card.appendChild(list);
  if (items.length > 4) {
    const btn = el('button', { type: 'button', class: 'card-expand', 'aria-expanded': String(open), text: open ? '▲ ნაკლები' : `▼ კიდევ ${items.length - 4}` });
    btn.addEventListener('click', (e) => { e.stopPropagation(); if (open) expanded.delete('calendar'); else expanded.add('calendar'); rerender(); });
    card.appendChild(btn);
  }
  return card;
}

/** 🏦 Type the real balance of an account — see what stays after everything still to pay. */
export function bankCard(ctx) {
  const { month, key, categories, rerender } = ctx;
  const rows = bankCheck(month, categories, ctx.settings).filter(r => r.toGo > 0.5 || r.balance !== null);
  if (!rows.length) return [];
  const card = el('div', { class: 'card stat-card stat-card--wide bank-card' });
  const { head, box } = cardHead(tx('card.bank'), 'ჩაწერე ბანკის აპში ნანახი ნაშთი. „გადასახდელია“ = ამ თვის ჯერ გადაუხდელი გადასახადები, ბიუჯეტების ნაშთი და გადასარიცხი დანაზოგი. თუ „დარჩება“ მოულოდნელად ცოტაა — რაღაც გადახდა ჯერ არ ჩაწერილა.');
  card.append(head, box);
  rows.forEach(r => {
    const input = inlineNumberField(r.balance ?? 0, (v) => {
      updateState(d => {
        const m = d.months[key];
        m.bank = JSON.parse(JSON.stringify(m.bank || {}));
        const at = new Date().toISOString();
        if (r.bank) {
          const parts = { ...((m.bank[r.account] || {}).parts || {}), [r.bank.id]: v };
          const all = banksOf(getState().settings, r.account).map(b => parts[b.id]);
          // the person's sum is known only when every bank is typed in
          m.bank[r.account] = { parts, at, ...(all.every(x => typeof x === 'number') ? { amount: all.reduce((s, x) => s + x, 0) } : {}) };
        } else m.bank[r.account] = { amount: v, at };
        return d;
      });
      rerender();
    });
    input.classList.add('bank-row__input');
    input.setAttribute('aria-label', `${personTag(r.account)}${r.bank ? ` ${r.bank.name}` : ''} — ანგარიშის ნაშთი ახლა`);
    if (r.balance === null) input.value = '';
    input.placeholder = 'ნაშთი';
    const result = r.after === null ? `ჯერ გადასახდელია ${formatMoney(r.toGo, 'EUR', 0)}`
      : r.after < -0.5 ? `⚠️ აკლია ${formatMoney(-r.after, 'EUR', 0)} (გადასახდელია ${formatMoney(r.toGo, 'EUR', 0)})`
      : `დარჩება ${formatMoney(r.after, 'EUR', 0)} (გადასახდელია ${formatMoney(r.toGo, 'EUR', 0)})`;
    card.appendChild(el('div', { class: 'bank-row' }, [
      el('div', { class: 'bank-row__name', text: r.bank ? `${personIcon(r.account)}\u00A0${r.bank.name}` : personTag(r.account) }),
      input,
      el('div', { class: 'bank-row__result tabular-nums' + (r.after !== null && r.after < -0.5 ? ' text-danger' : ''), text: result })
    ]));
  });
  return card;
}
