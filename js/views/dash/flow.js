// views/dash/flow.js — money-flow helpers on the dashboard (v20, each can be switched off):
// 🏦 bank-balance check (payday card: payday.js; the upcoming debits are part of dueCard, blocks.js).

import { getState, updateState } from '../../state.js';
import { formatMoney } from '../../calc.js';
import { bankCheck } from '../../insights.js';
import { el } from '../../ui.js';
import { tx, personTag, personIcon } from '../../texts.js';
import { banksOf } from '../../banks.js';
import { inlineNumberField, cardHead } from './shared.js';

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
