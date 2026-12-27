// v28. All projections are read-only and use the same plan and exchange-rate rules as Classic.
import { salaryStart, todayISO } from './state.js';
import { shiftKey, forecastTemplate } from './insights.js';
import { generateMonthTransactions } from './monthEngine.js';
import { computeRemaining, computeSavingsOverview, savingsBalances, isFromSavings, isSavingsTxn,
  envelopeUsed, isEnvelope, isExtra, txnPaidEur, txnPlannedEur, totalIncome, isGeorgia } from './calc.js';

export const sum = (rows, fn = x => x) => rows.reduce((a, x) => a + fn(x), 0);
const days = (a,b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export function period(state, key, today = todayISO()) {
  const start = salaryStart(key, state), next = salaryStart(shiftKey(key, 1), state);
  const end = new Date(Date.parse(next) - 86400000).toISOString().slice(0, 10);
  const length = Math.max(1, days(start, next));
  const elapsed = Math.min(length, Math.max(0, days(start, today) + 1));
  return { start, end, next, length, elapsed, left: Math.max(0, days(today, next)), fraction: elapsed / length };
}

export function pace(state, key, env, today = todayISO()) {
  const p = period(state, key, today), month = state.months[key];
  const spent = envelopeUsed(env, month.transactions, month.exchangeRate);
  const plan = env.amountPlanned, left = plan - spent;
  const ratios = [];
  if (env.templateId) for (let n = 1; n <= 6; n++) {
    const k = shiftKey(key, -n), m = state.months[k];
    const old = m?.transactions.find(t => t.templateId === env.templateId && isEnvelope(t));
    if (!old || !old.spends?.length) continue;
    const past = period(state, k, today);
    const cutoff = Math.ceil(past.length * p.fraction);
    const early = d => d && d >= past.start && days(past.start, d) < cutoff;
    const used = envelopeUsed(old, m.transactions, m.exchangeRate);
    const part = envelopeUsed({ ...old, spends: old.spends.filter(s => early(s.date)) },
      m.transactions.filter(t => early(t.paidAt)), m.exchangeRate);
    if (used > 0 && part >= 0 && part <= used) ratios.push(part / used);
  }
  const expected = (p.fraction * 2 + sum(ratios)) / (2 + ratios.length);
  const estimate = env.paid || !p.left ? spent : p.elapsed >= 3 && expected > 0 ? spent / expected : null;
  const risk = left < -0.004 ? 'over' : estimate > plan + 0.01 ? 'warn' : 'ok';
  return { ...p, leftDays:p.left, used: spent, plan, left, estimate, risk, samples: ratios.length };
}

export function funds(month, categories) {
  const rem = computeRemaining(month, categories);
  const banks = ['shared', 'giorgi', 'nino'].map(account => ({ account, ...month.bank?.[account] }));
  const present = banks.filter(b => Number.isFinite(b.amount));
  const balance = sum(present, b => b.amount);
  const latest = month.transactions.reduce((a,t) => t._u > a ? t._u : a, '');
  const stale = present.some(b => !b.at || b.at < latest || Date.now() - Date.parse(b.at) > 86400000);
  return { rem, banks, balance, stale, available: present.length === 3 ? balance - rem.total : null };
}

export function savingsLedger(state, key) {
  const m = state.months[key];
  const opening = sum(Object.values(savingsBalances(state.months, state.categories, shiftKey(key, -1))));
  const entries = m.transactions.filter(t => (isFromSavings(t) || isSavingsTxn(t, state.categories)) && t.paid);
  const deposits = sum(entries.filter(t => !isFromSavings(t)), t => txnPaidEur(t, m.exchangeRate));
  const withdrawals = sum(entries.filter(isFromSavings), t => txnPaidEur(t, m.exchangeRate));
  const net = deposits - withdrawals;
  return { opening, deposits, withdrawals, net, closing: opening + net, entries };
}

export function projection(state, key) {
  const copy = JSON.parse(JSON.stringify(state)), rows = [];
  let balance = savingsLedger(state, key).opening;
  for (let i = 0; i < 12; i++) {
    const k = shiftKey(key, i);
    const existing = new Set((copy.months[k]?.transactions || []).map(x => x.id));
    const m = generateMonthTransactions(copy, k);
    const rare = [];
    for (const t of m.transactions) {
      const tpl = copy.templates.find(x => x.id === t.templateId);
      if (tpl?.type === 'variable' && !existing.has(t.id)) {
        t.amountPlanned = forecastTemplate(state.months, tpl, k)?.avg ?? t.amountPlanned;
      }
      if (tpl && (tpl.oneTime || tpl.cycleMonths > 1)) rare.push(t.name);
    }
    const income = totalIncome(m);
    const costs = sum(m.transactions, t => {
      if (isSavingsTxn(t, copy.categories) || isFromSavings(t) || (isExtra(t) && t.fromEnvelope)) return 0;
      if (isEnvelope(t)) {
        const used = envelopeUsed(t, m.transactions, m.exchangeRate) / (t.currency === 'GEL' ? m.exchangeRate : 1);
        return t.paid ? used : Math.max(used, txnPlannedEur(t, m.exchangeRate));
      }
      return t.paid ? txnPaidEur(t, m.exchangeRate) : txnPlannedEur(t, m.exchangeRate);
    });
    const so = computeSavingsOverview(m, copy.categories);
    const savings = sum(so.items, x => x.done + (m.closedAt ? 0 : x.open));
    const withdrawals = sum(m.transactions.filter(isFromSavings), t => txnPaidEur(t, m.exchangeRate));
    balance += savings - withdrawals;
    rows.push({ key:k, income, costs, savings, balance, rare, left: income - costs - savings });
  }
  return rows;
}

export function transferTotals(month, categories) {
  const tx = month.transactions.filter(t => isGeorgia(t, categories) && !t.transferFee);
  const gel = tx.filter(t => t.currency === 'GEL');
  const paid = gel.filter(t => t.paid);
  return {
    due: sum(gel.filter(t => !t.paid), t => t.amountPlanned),
    paid: sum(paid, t => txnPaidEur(t, month.exchangeRate)),
    delta: sum(paid, t => txnPaidEur(t, month.exchangeRate) - (t.amountActual ?? t.amountPlanned) / month.exchangeRate),
    fees: sum(month.transactions.filter(t => t.transferFee), t => txnPaidEur(t, month.exchangeRate))
  };
}
