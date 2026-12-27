// views/dash/shared.js — pieces every dashboard card uses: inline number field, progress bar,
// the compact stat card, the green "done" look, and "tap a card → its entries open below".

import { parseAmountInput } from '../../calc.js';
import { el, infoTip } from '../../ui.js';
import { tx } from '../../texts.js';
import { entryRow, openTransactionForm, saveEntryOrder } from '../transactions.js';
import { navigate } from '../../app.js';
import { entryKey } from '../../order.js';
import { sortEntries, sortSelect, sortMode } from '../../sorting.js';
import { makeSortable } from '../../sortable.js';

/** Which expandable cards are open (kept while the app runs, so a redraw keeps them open). */
export const expanded = new Set();

export function inlineNumberField(value, onCommit, decimals = 2) {
  const fmt = (v) => (v ?? 0).toFixed(decimals).replace('.', ',');
  const input = el('input', { class: 'inline-edit tabular-nums', type: 'text', inputmode: 'decimal', value: fmt(value) });
  input.addEventListener('focus', () => input.select());
  const commit = () => {
    const parsed = parseAmountInput(input.value, decimals);
    if (parsed < 0) { input.value = fmt(value); return; }
    if (Math.abs(parsed - (value ?? 0)) < 0.005) return; // unchanged — no save/toast spam
    onCommit(parsed);
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  return input;
}

export function progressBar(pct, color) {
  const bar = el('div', { class: 'progress progress--compact' });
  const fill = el('div', { class: 'progress__fill', style: `width:${Math.max(0, Math.min(100, pct))}%` });
  if (color) fill.style.background = color;
  bar.appendChild(fill);
  return bar;
}

export function statCard({ label, labelKey, value, sub, pct, color, accentBorder = true, wide = false }) {
  const card = el('div', {
    class: 'card stat-card' + (wide ? ' stat-card--wide' : ''),
    style: accentBorder && color ? `border-left:4px solid ${color}` : ''
  });
  card.appendChild(el('div', { class: 'stat-card__label', ...(labelKey ? tx(labelKey) : { text: label }) }));
  card.appendChild(el('div', { class: 'stat-card__value tabular-nums', text: value }));
  if (sub) card.appendChild(el('div', { class: 'stat-card__sub', text: sub }));
  if (pct !== undefined) card.appendChild(progressBar(pct, color));
  return card;
}

/** Card header with pure label (for data-tkey / text edit) + optional compact "ⓘ" hint toggle. */
export function cardHead(labelAttrs, tipText = null, hasValue = false) {
  const label = el('div', { class: 'stat-card__label', ...labelAttrs });
  if (!tipText) return { head: label, box: null };
  const tip = infoTip(tipText);
  const head = el('div', { class: 'stat-card__head' + (hasValue ? ' stat-card__head--split' : '') }, [label, tip.btn]);
  return { head, box: tip.box };
}

/** Paid-in-full look: green frame + "✓ …" line, so a done card is seen at a glance. */
export function markDone(card, text) {
  card.classList.add('card--done');
  card.style.borderLeft = '';
  // below the title + amount line, so the two stay on one line
  const anchor = card.querySelector(':scope > .stat-card__value') || card.querySelector(':scope > .stat-card__head') || card.querySelector(':scope > .stat-card__label');
  card.insertBefore(el('div', { class: 'done-badge', text: `✓ ${text}` }), anchor ? anchor.nextSibling : card.firstChild);
  return card;
}

/**
 * Makes a card expandable: a tap on the card (or "▼ N ხარჯი") shows all its entries under it,
 * the same rows as on the expenses page (tap = edit), plus "+ ახალი ხარჯი აქ".
 */
export function attachDetails(card, id, ctx, filterFn, preset = null, extraFor = () => ({})) {
  const { month, key, rerender } = ctx;
  const txns = sortEntries(month.transactions.filter(filterFn), ctx.state, key);
  const own = sortMode() === 'own';
  if (own) txns.sort((a, b) => a.paid - b.paid); // what is still open comes first
  const open = expanded.has(id);
  card.classList.add('card--expandable');
  const toggle = () => { if (expanded.has(id)) expanded.delete(id); else expanded.add(id); rerender(); };
  const btn = el('button', { type: 'button', class: 'card-expand', 'aria-expanded': String(open), text: open ? '▲ დამალვა' : `▼ ${txns.length} ხარჯი — ნახვა / რედაქტირება` });
  btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  card.addEventListener('click', (e) => {
    if (document.body.classList.contains('text-edit-mode')) return;
    if (e.target.closest('button, input, select, a, label, .card-details')) return;
    toggle();
  });
  card.appendChild(btn);
  if (!open) return card;

  const box = el('div', { class: 'card-details' });
  if (!txns.length) box.appendChild(el('div', { class: 'card__sub', text: 'ამ თვეში ჩანაწერი არ არის.' }));
  if (txns.length > 1) box.appendChild(el('div', { class: 'sort-line' }, [sortSelect(rerender)]));
  // the same own order as on the expenses page, draggable here too (open and paid ones apart)
  const rows = txns.map(tr => entryRow(tr, month, key, ctx.categories, rerender, { ...extraFor(tr), sort: { id: entryKey(tr), scope: `${id}:${own && tr.paid ? 'paid' : 'open'}` } }));
  box.appendChild(makeSortable(el('div', { class: 'card-list' }, rows), (scope, sids) => { saveEntryOrder(key, sids); rerender(); }));
  const actions = el('div', { class: 'btn-row card-details__actions' });
  if (preset) {
    const add = el('button', { type: 'button', class: 'btn btn--secondary btn--sm', text: '+ ახალი ხარჯი აქ' });
    add.addEventListener('click', (e) => { e.stopPropagation(); openTransactionForm(null, key, rerender, preset); });
    actions.appendChild(add);
  }
  const all = el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: 'ყველა ტრანზაქცია →' });
  all.addEventListener('click', (e) => { e.stopPropagation(); navigate('transactions'); });
  actions.appendChild(all);
  box.appendChild(actions);
  card.appendChild(box);
  return card;
}
