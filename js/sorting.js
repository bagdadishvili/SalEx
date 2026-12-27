// sorting.js — one "how to sort" choice for every list of expenses (v29). Remembered on the device.
import { txnAmountEur, isEnvelope, isExtra, isGeorgia } from './calc.js';
import { arrangeEntries } from './order.js';
import { getUiPref, setUiPref } from './monthNav.js';
import { personTag } from './texts.js';
import { bankLabel } from './banks.js';
import { el } from './ui.js';

const MODES = [['own', '⇅ ჩემი რიგით'], ['group', '⇅ ჯგუფებით'], ['date', '⇅ თარიღით'], ['amountDesc', '⇅ თანხით (დიდიდან)'], ['amountAsc', '⇅ თანხით (პატარიდან)'],
  ['name', '⇅ სახელით (ა-ჰ)'], ['payer', '⇅ ანგარიშით'], ['open', '⇅ ჯერ გადაუხდელი']];

/** The groups of "ჯგუფებით", in the family's own sequence (settings.groupOrder; drag a heading to change it). */
const GROUPS = ['shared', 'daily', 'giorgi', 'nino', 'georgia'];
export const groupOrder = (settings) => {
  const own = Array.isArray(settings.groupOrder) ? settings.groupOrder.filter(g => GROUPS.includes(g)) : [];
  return [...own, ...GROUPS.filter(g => !own.includes(g))];
};
export function groupOf(t, categories) {
  if (isEnvelope(t) || (isExtra(t) && t.fromEnvelope)) return 'daily';
  if (isGeorgia(t, categories)) return 'georgia';
  return ['giorgi', 'nino'].includes(t.account) ? t.account : 'shared';
}
export const groupTitle = (g) => (g === 'daily' ? '🛒 ყოველდღიური' : g === 'georgia' ? '📤 საქართველოში გადასარიცხი' : personTag(g));

export const sortMode = () => { const m = getUiPref('entrySort', 'own'); return MODES.some(x => x[0] === m) ? m : 'own'; };
export const setSortMode = (m) => setUiPref('entrySort', m);

/** Entries of a month in the chosen order; "own" = drag & drop order (by date until there is one). */
export function sortEntries(txns, state, key) {
  const mode = sortMode();
  const list = arrangeEntries(txns, state.months, key, mode === 'date');
  const rate = (state.months[key] || {}).exchangeRate;
  const eur = (t) => (isEnvelope(t) && t.currency !== 'GEL' ? Number(t.amountPlanned) || 0 : txnAmountEur(t, rate));
  const acc = { shared: 0, giorgi: 1, nino: 2 };
  const place = groupOrder(state.settings);
  const at = (t) => place.indexOf(groupOf(t, state.categories));
  const by = {
    group: (a, b) => at(a) - at(b),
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
