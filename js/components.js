// components.js — small shared UI building blocks reused across views.

import { el, openModal } from './ui.js';
import { getSelectedMonth, setSelectedMonth, shiftSelectedMonth, MONTH_NAMES_SHORT } from './monthNav.js';
import { getState, monthKey, budgetMonthKey, FREE_BUCKET_ID } from './state.js';
import { resolveTopCategory } from './calc.js';
import { personName, personTag } from './texts.js';

const YEAR_RANGE_BACK = 3;
const YEAR_RANGE_FWD = 4;

/**
 * Month selector on ONE line (v25): "◀ [month ▾] [year ▾] ▶  🔒 [დღეს]" — calls onChange(newKey)
 * after updating the shared selection. It stays at the top while the page scrolls. "დღეს" appears
 * only when another month is selected; the lock (its text is the tooltip) only on a closed month.
 */
export function renderMonthNav(onChange) {
  const wrap = el('div', { class: 'month-nav' });
  const prev = el('button', { class: 'icon-btn', 'aria-label': 'წინა თვე', text: '◀' });
  const next = el('button', { class: 'icon-btn', 'aria-label': 'შემდეგი თვე', text: '▶' });
  const today = el('button', { class: 'btn btn--secondary btn--sm month-nav__today', 'aria-label': 'მიმდინარე თვეზე დაბრუნება', text: 'დღეს' });

  const [curY, curM] = getSelectedMonth().split('-').map(Number);
  const thisYear = new Date().getFullYear();
  const yearSelect = el('select', { class: 'month-nav__select', 'aria-label': 'წელი' });
  for (let y = thisYear - YEAR_RANGE_BACK; y <= thisYear + YEAR_RANGE_FWD; y++) {
    yearSelect.appendChild(el('option', { value: String(y), text: String(y) }));
  }
  // If the selected month's year fell outside the default range, add it so the select stays accurate.
  if (![...yearSelect.options].some(o => o.value === String(curY))) {
    const opt = el('option', { value: String(curY), text: String(curY) });
    curY < thisYear - YEAR_RANGE_BACK ? yearSelect.prepend(opt) : yearSelect.appendChild(opt);
  }
  yearSelect.value = String(curY);

  const monthSelect = el('select', { class: 'month-nav__select', 'aria-label': 'თვე' });
  MONTH_NAMES_SHORT.forEach((name, idx) => {
    monthSelect.appendChild(el('option', { value: String(idx + 1), text: name }));
  });
  monthSelect.value = String(curM);

  const closedBadge = el('span', { class: 'chip chip--closed month-nav__closed', title: '🔒 დახურულია', text: '🔒 დახურულია', hidden: 'true' });

  function syncFromSelected() {
    const sel = getSelectedMonth();
    const [y, m] = sel.split('-').map(Number);
    if (![...yearSelect.options].some(o => o.value === String(y))) {
      yearSelect.appendChild(el('option', { value: String(y), text: String(y) }));
    }
    yearSelect.value = String(y);
    monthSelect.value = String(m);
    today.hidden = sel === budgetMonthKey();
    closedBadge.hidden = !(getState()?.months?.[sel]?.closedAt);
  }
  syncFromSelected();

  today.addEventListener('click', () => {
    setSelectedMonth(budgetMonthKey());
    syncFromSelected();
    onChange(getSelectedMonth());
  });

  prev.addEventListener('click', () => {
    shiftSelectedMonth(-1);
    syncFromSelected();
    onChange(getSelectedMonth());
  });
  next.addEventListener('click', () => {
    shiftSelectedMonth(1);
    syncFromSelected();
    onChange(getSelectedMonth());
  });
  function commitFromSelects() {
    const y = yearSelect.value;
    const m = String(monthSelect.value).padStart(2, '0');
    setSelectedMonth(`${y}-${m}`);
    syncFromSelected();
    onChange(getSelectedMonth());
  }
  yearSelect.addEventListener('change', commitFromSelects);
  monthSelect.addEventListener('change', commitFromSelects);

  wrap.append(prev, monthSelect, yearSelect, next, closedBadge, today);
  return wrap;
}

/**
 * The floating "+" of a page (v25), always under the thumb: with its full label at the top of the
 * page, a round "+" while scrolling. `label` = tx('btn.…') or { text: '…' } — the same wording
 * (and the same renames) as the old buttons; a "+" at its start is shown as the icon.
 */
export function renderFab(label, onClick) {
  const text = el('span', { class: 'fab__label', ...label });
  text.textContent = text.textContent.replace(/^\s*[+＋]\s*/, '');
  const btn = el('button', { type: 'button', class: 'fab', 'aria-label': text.textContent }, [
    el('span', { class: 'fab__icon', 'aria-hidden': 'true', text: '+ ' }), text
  ]);
  btn.addEventListener('click', onClick);
  return btn;
}

/**
 * Tapping a list row opens its edit form (v25). The row also keeps a real "›" button for the
 * keyboard and screen readers. Taps on the row's own buttons and fields are left alone.
 */
export function tapToOpen(row, open) {
  row.classList.add('row--tap');
  row.addEventListener('click', (e) => {
    if (document.body.classList.contains('text-edit-mode')) return;
    if (e.target.closest('button, input, select, a, label')) return;
    open();
  });
  const btn = el('button', { type: 'button', class: 'row__open', 'aria-label': 'რედაქტირება', text: '›' });
  btn.addEventListener('click', open);
  return btn;
}

function hexToRgb(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '#94a3b8');
  return m ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) } : { r: 148, g: 163, b: 184 };
}

/** Colored chip for a bucket (or the special free-spending pseudo-bucket). */
export function bucketChip(bucket) {
  if (!bucket) return el('span', { class: 'chip', text: '—' });
  const { r, g, b } = hexToRgb(bucket.color);
  return el('span', {
    class: 'chip',
    style: `background: rgba(${r},${g},${b},0.15); color: ${bucket.color}; border-color: transparent;`,
    text: bucket.name
  });
}

export function ownerChip(owner) {
  const labels = { giorgi: 'გიორგი', nino: 'ნინო', shared: 'საერთო' };
  return el('span', { class: 'chip', text: labels[owner] || owner });
}

export function georgiaBadge() {
  return el('span', { class: 'chip chip--georgia-flag', text: '📤 საქართველო' });
}

export const COLOR_PRESETS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#db2777', '#0891b2', '#65a30d', '#ea580c', '#4f46e5', '#0d9488', '#be123c'];

/** Modal color picker over the preset palette. Resolves with the color or null if cancelled. */
export function pickColor(currentColor) {
  return new Promise((resolve) => {
    const body = el('div', {});
    const grid = el('div', { class: 'color-swatch-row' });
    COLOR_PRESETS.forEach(color => {
      const swatch = el('button', { type: 'button', class: 'color-swatch', style: `background:${color}`, 'aria-pressed': String(color === currentColor) });
      swatch.addEventListener('click', () => { resolve(color); close(); });
      grid.appendChild(swatch);
    });
    body.appendChild(grid);
    const { close } = openModal(body, { title: 'აირჩიე ფერი', onClose: () => resolve(null) });
  });
}

/** Pseudo-category shown for free-spending grouping. */
export function freePseudoCategory() {
  return { id: 'free', name: 'თავისუფალი ხარჯვა', color: '#94a3b8' };
}

export { hexToRgb };

// ---------------- shared labels (one place, so every page says the same thing) ----------------

// Names come from the editable texts (admin page), so "გიორგი"/"ნინო" can be renamed.
export const PAYER_LABELS = {
  get shared() { return personName('shared'); },
  get giorgi() { return personName('giorgi'); },
  get nino() { return personName('nino'); }
};

/** "👨 გიორგი" / "👩 ნინო" — who pays (from whose bank account). */
export function payerChip(account) {
  const who = ['giorgi', 'nino'].includes(account) ? account : 'shared';
  return el('span', { class: `chip chip--account chip--p-${who}`, title: 'ვინ იხდის (ვისი ანგარიშიდან)', text: personTag(account) });
}

export function georgiaChip() {
  return el('span', { class: 'chip chip--georgia-flag', title: 'საქართველოში გადასარიცხი', text: '📤 საქართველო' });
}

/**
 * Category chips without repetition: the main block (e.g. "აუცილებელი") and — only if the
 * item sits in a sub-category with a different name — that sub-category too.
 */
export function categoryChips(categories, categoryId) {
  const cat = categories.find(c => c.id === categoryId);
  if (!cat) return [el('span', { class: 'chip', text: '—' })];
  const top = resolveTopCategory(categories, cat.id);
  const block = top && top.parentId === FREE_BUCKET_ID ? freePseudoCategory() : top;
  const chips = [bucketChip(block)];
  if (block && cat.id !== block.id && cat.name !== block.name) chips.push(el('span', { class: 'chip', text: cat.name }));
  return chips;
}

/** Groups used by the templates list and the month preparation screen. */
export const TEMPLATE_GROUPS = [
  ['essentials', '🏠 აუცილებელი გადასახადები'],
  ['georgia', '📤 საქართველოში გადასარიცხი'],
  ['envelope', '🛒 ყოველდღიური ბიუჯეტი (კვება, საწვავი…)'],
  ['other', '📦 სხვა (დანაზოგი, თავისუფალი…)']
];

export function groupOfTemplate(categories, tpl) {
  if (tpl.type === 'envelope') return 'envelope';
  const cat = categories.find(c => c.id === tpl.categoryId);
  if (tpl.toGeorgia || (cat && cat.georgiaTransfer)) return 'georgia';
  const top = cat ? resolveTopCategory(categories, cat.id) : null;
  if (top && top.parentId !== FREE_BUCKET_ID && top.goalType !== 'min') return 'essentials';
  return 'other';
}

/** <select> of categories, sub-categories indented. */
export function categoryOptions(categories, selectedId) {
  const select = el('select', {});
  const tops = categories.filter(c => !c.parentId);
  const addOpt = (c, prefix) => select.appendChild(el('option', { value: c.id, text: prefix + c.name }));
  tops.forEach(t => {
    addOpt(t, '');
    categories.filter(c => c.parentId === t.id).forEach(ch => addOpt(ch, '   ↳ '));
  });
  const free = categories.filter(c => c.parentId === FREE_BUCKET_ID);
  if (free.length) free.forEach(c => addOpt(c, '🛍 '));
  categories.forEach(c => { if (![...select.options].some(o => o.value === c.id)) addOpt(c, ''); });
  if (selectedId) select.value = selectedId;
  return select;
}
