// order.js — the family's own order of expenses, templates and categories (v27, drag & drop).
//
// An order is a separate list of keys, never a field inside the records: moving a row can not
// overwrite an edit made on the other phone at the same moment (records merge one by one, see
// records.js), and each list syncs as one value.
//   settings.categoryOrder, settings.templateOrder : [id, …]
//   months[key].order                              : [templateId || id, …]
// A month without its own list follows the newest earlier one, so January is arranged like December.
// Pure functions: no DOM, no imports.

const isList = (x) => Array.isArray(x) && x.length > 0;

/** The list arranged by `keys`; what is not in `keys` keeps its place at the end. */
export function sortByKeys(list, keys, keyOf = (r) => r.id) {
  if (!isList(keys) || !Array.isArray(list)) return list;
  const pos = new Map(keys.map((k, i) => [k, i]));
  const at = (r, i) => (pos.has(keyOf(r)) ? pos.get(keyOf(r)) : keys.length + i);
  return list.map((r, i) => [r, at(r, i)]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
}

/**
 * Puts state.categories and state.templates into the family's order. Every page simply lists the
 * arrays, so nothing else has to know about it. Without own lists nothing changes.
 */
export function applyListOrder(s) {
  const st = (s && s.settings) || {};
  if (isList(st.categoryOrder)) s.categories = sortByKeys(s.categories, st.categoryOrder);
  if (isList(st.templateOrder)) s.templates = sortByKeys(s.templates, st.templateOrder);
  return s;
}

/** `all` with the members of `sequence` in their new sequence; everything else stays where it is. */
export function reorderWithin(all, sequence) {
  const moved = new Set(sequence);
  const known = new Set(all);
  const seq = [...moved].filter(k => known.has(k));
  let i = 0;
  return all.map(k => (moved.has(k) ? seq[i++] : k)).concat([...moved].filter(k => !known.has(k)));
}

/** Key of an expense in a month's order: its template (the same in every month) or its own id. */
export const entryKey = (t) => t.templateId || t.id;

/** The order in force for a month: its own, or the newest earlier one ([] = by date). */
export function monthOrder(months, key) {
  const own = months && months[key] && months[key].order;
  if (Array.isArray(own)) return own;
  const prev = Object.keys(months || {}).filter(k => k < key && isList(months[k].order)).sort().pop();
  return prev ? months[prev].order : [];
}

/** Entries by due date, then by the family's order when the month has one. */
export function arrangeEntries(txns, months, key, byDate = false) {
  const dated = txns.slice().sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
  return byDate ? dated : sortByKeys(dated, monthOrder(months, key), entryKey);
}
