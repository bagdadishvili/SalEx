// sorting.js — one "how to sort" choice for every list of expenses (v29). Remembered on the device.
import { txnAmountEur, isEnvelope } from './calc.js';
import { arrangeEntries } from './order.js';
import { getUiPref, setUiPref } from './monthNav.js';
import { bankLabel } from './banks.js';
import { el } from './ui.js';

const MODES = [['own', '⇅ ჩემი რიგით'], ['date', '⇅ თარიღით'], ['amountDesc', '⇅ თანხით (დიდიდან)'], ['amountAsc', '⇅ თანხით (პატარიდან)'],
  ['name', '⇅ სახელით (ა-ჰ)'], ['payer', '⇅ ანგარიშით'], ['open', '⇅ ჯერ გადაუხდელი']];

export const sortMode = () => { const m = getUiPref('entrySort', 'own'); return MODES.some(x => x[0] === m) ? m : 'own'; };
export const setSortMode = (m) => setUiPref('entrySort', m);

/** Entries of a month in the chosen order; "own" = drag & drop order (by date until there is one). */
export function sortEntries(txns, state, key) {
  const mode = sortMode();
  const list = arrangeEntries(txns, state.months, key, mode === 'date');
  const rate = (state.months[key] || {}).exchangeRate;
  const eur = (t) => (isEnvelope(t) && t.currency !== 'GEL' ? Number(t.amountPlanned) || 0 : txnAmountEur(t, rate));
  const acc = { shared: 0, giorgi: 1, nino: 2 };
  const by = {
    amountDesc: (a, b) => eur(b) - eur(a),
    amountAsc: (a, b) => eur(a) - eur(b),
    name: (a, b) => (a.name || '').localeCompare(b.name || '', 'ka'),
    payer: (a, b) => (acc[a.account] || 0) - (acc[b.account] || 0) || bankLabel(a, state.settings).localeCompare(bankLabel(b, state.settings)),
    open: (a, b) => !!a.paid - !!b.paid
  }[mode];
  return by ? list.sort(by) : list;
}

export function sortSelect(onChange) {
  const s = el('select', { class: 'sort-select', 'aria-label': 'დალაგება' }, MODES.map(([v, text]) => el('option', { value: v, text })));
  s.value = sortMode();
  s.addEventListener('click', (e) => e.stopPropagation());
  s.addEventListener('change', () => { setSortMode(s.value); onChange(); });
  return s;
}
