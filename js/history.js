// history.js — "↩ undo": the last changes made on this device, step by step (v27).
//
// Every updateState() leaves one step: which records and fields changed, with their value before
// and after. Undo writes the old values back through updateState again, so it is stamped, synced
// and saved like any other change. Only what the step itself changed goes back: if the other
// phone edited the same field in the meantime, that newer value stays (and the user is told).
// Automatic changes (bank rate, filling a prepared month) are not steps.
// The list stays on this device (localStorage) and survives closing the app.

import { settingsFields } from './records.js';

const STORE = 'familyBudget.undo.v1';
const MAX_STEPS = 50;
const MAX_CHARS = 300000;
const SKIP_SETTINGS = new Set(['lastBackupAt', 'aiNotes']);

let undoStack = null;   // newest last; each step = { at, changes: [...] }
let redoStack = [];
let openStep = null;    // changes made in the same moment belong to one step
const listeners = new Set();

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const bare = (r) => {
  if (!r) return null;
  const { _u, _uf, ...rest } = r;
  if (rest.spends) rest.spends = rest.spends.map(bare);
  return copy(rest);
};
/** Key order does not matter when two records are compared. */
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, sorted(v[k])])) : v);
const equal = (a, b) => same(sorted(a), sorted(b));

function load() {
  if (undoStack) return undoStack;
  undoStack = [];
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) || '[]');
    if (Array.isArray(raw)) undoStack = raw.filter(s => s && Array.isArray(s.changes) && s.changes.length);
  } catch { /* unreadable: start empty */ }
  return undoStack;
}

function save() {
  try {
    let text = JSON.stringify(undoStack);
    while (text.length > MAX_CHARS && undoStack.length > 1) { undoStack.shift(); text = JSON.stringify(undoStack); }
    localStorage.setItem(STORE, text);
  } catch { /* storage full: undo still works until the app is closed */ }
  listeners.forEach(fn => { try { fn(); } catch (e) { console.error('[history]', e); } });
}

/** fn() after every new, undone or repeated step. Returns the unsubscribe function. */
export function onHistory(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export const lastStep = () => load()[undoStack.length - 1] || null;
export const canRedo = () => redoStack.length > 0;
export function clearHistory() { undoStack = []; redoStack = []; openStep = null; save(); }

// ---------------- what changed ----------------

function diffList(kind, month, before, after, out) {
  const was = new Map((before || []).map((r, i) => [r.id, [r, i]]));
  const now = new Set();
  (after || []).forEach((r, i) => {
    now.add(r.id);
    const p = was.get(r.id);
    if (!p) out.push({ kind, month, id: r.id, before: null, after: bare(r), at: i });
    else if (p[0] !== r) {
      const a = bare(p[0]), b = bare(r);
      if (!same(a, b)) out.push({ kind, month, id: r.id, before: a, after: b });
    }
  });
  was.forEach(([r, i], id) => { if (!now.has(id)) out.push({ kind, month, id, before: bare(r), after: null, at: i }); });
}

function diffFields(kind, month, before, after, skip, out) {
  new Set([...Object.keys(before), ...Object.keys(after)]).forEach(f => {
    if (f === '_u' || f === '_uf' || skip.has(f) || same(before[f], after[f])) return;
    out.push({ kind, month, id: f, before: copy(before[f]), after: copy(after[f]) });
  });
}

const NO_TXNS = new Set(['transactions']);

/** Every difference between two states: [{ kind, month?, id, before, after, at? }]. Pure. */
export function diffStates(prev, next) {
  const out = [];
  const months = new Set([...Object.keys(prev.months || {}), ...Object.keys(next.months || {})]);
  [...months].sort().forEach(k => {
    const a = prev.months && prev.months[k], b = next.months && next.months[k];
    if (a === b) return;
    if (!a || !b) {
      const head = bare(a || b); delete head.transactions;
      out.push({ kind: 'monthAll', month: k, id: k, before: a ? head : null, after: b ? head : null });
    } else diffFields('month', k, a, b, NO_TXNS, out);
    diffList('txn', k, a && a.transactions, b && b.transactions, out);
  });
  diffList('tpl', null, prev.templates, next.templates, out);
  diffList('cat', null, prev.categories, next.categories, out);
  diffFields('settings', null, settingsFields(prev.settings), settingsFields(next.settings), SKIP_SETTINGS, out);
  return out;
}

const keyOf = (c) => `${c.kind}|${c.month || ''}|${c.id}`;

function isInverse(a, b) {
  if (a.length !== b.length) return false;
  const m = new Map(a.map(c => [keyOf(c), c]));
  return b.every(c => { const o = m.get(keyOf(c)); return !!o && equal(o.before, c.after) && equal(o.after, c.before); });
}

/** Called by updateState with the state before and after a change made by the user. */
export function recordStep(prev, next) {
  load();
  const changes = diffStates(prev, next);
  if (!changes.length) return;
  redoStack = [];
  if (openStep && undoStack[undoStack.length - 1] === openStep) {
    // several updates of one tap = one step
    changes.forEach(c => {
      const o = openStep.changes.find(x => keyOf(x) === keyOf(c));
      if (o) o.after = c.after; else openStep.changes.push(c);
    });
    openStep.changes = openStep.changes.filter(c => !equal(c.before, c.after));
    if (!openStep.changes.length) { undoStack.pop(); openStep = null; }
  } else {
    const top = undoStack[undoStack.length - 1];
    // the step was taken back by hand ("↩" in the message, the same button again): nothing is left to undo
    if (top && isInverse(top.changes, changes)) { undoStack.pop(); openStep = null; save(); return; }
    openStep = { at: new Date().toISOString(), changes };
    undoStack.push(openStep);
    if (undoStack.length > MAX_STEPS) undoStack.shift();
    setTimeout(() => { openStep = null; }, 0);
  }
  save();
}

// ---------------- writing values back ----------------

const listOf = (d, c) => (c.kind === 'txn' ? d.months[c.month] && d.months[c.month].transactions : c.kind === 'tpl' ? d.templates : d.categories);

/** Turns one record or field from its `from` value into `to`. Returns false if something newer stayed. */
function applyChange(d, c, from, to) {
  if (c.kind === 'monthAll') {
    const m = d.months[c.month];
    if (to) {
      // opening a deleted month makes an empty one again: it gets its income, rate… back too
      if (!m || !m.transactions.length) d.months[c.month] = { ...(m || {}), ...copy(to), transactions: [] };
      if (d.deleted) delete d.deleted[`month:${c.month}`];
      return true;
    }
    if (!m || m.transactions.length) return !m;
    if (c.after === null) delete d.months[c.month]; // the deletion is repeated
    else delete m.preparedAt;                       // a month made by the step stays, empty and not prepared
    return true;
  }
  if (c.kind === 'month') {
    const m = d.months[c.month];
    if (!m) return false;
    if (!equal(m[c.id], from)) return equal(m[c.id], to);
    if (to === undefined) delete m[c.id]; else m[c.id] = copy(to);
    return true;
  }
  if (c.kind === 'settings') {
    const bag = c.id.startsWith('texts.') ? (d.settings.texts = { ...(d.settings.texts || {}) }) : d.settings;
    const f = c.id.startsWith('texts.') ? c.id.slice(6) : c.id;
    if (!equal(bag[f], from)) return equal(bag[f], to);
    if (to === undefined) delete bag[f]; else bag[f] = copy(to);
    return true;
  }
  const list = listOf(d, c);
  if (!list) return false;
  const i = list.findIndex(r => r.id === c.id);
  if (!to) {
    if (i < 0) return true;
    if (!equal(bare(list[i]), from)) return false;
    list.splice(i, 1);
    return true;
  }
  if (!from) {
    if (i >= 0) return equal(bare(list[i]), to);
    list.splice(Math.min(c.at ?? list.length, list.length), 0, copy(to));
    if (d.deleted) delete d.deleted[c.id];
    return true;
  }
  if (i < 0) return false;
  let ok = true;
  new Set([...Object.keys(from), ...Object.keys(to)]).forEach(f => {
    if (equal(from[f], to[f])) return;
    if (f === 'spends' && Array.isArray(list[i].spends)) {
      const current = list[i].spends;
      const a = new Map((from[f] || []).map(x => [x.id, x]));
      const b = new Map((to[f] || []).map(x => [x.id, x]));
      for (const id of new Set([...a.keys(), ...b.keys()])) {
        if (equal(a.get(id), b.get(id))) continue;
        const index = current.findIndex(s => s.id === id);
        const value = index < 0 ? undefined : bare(current[index]);
        if (equal(value, b.get(id))) continue;
        if (!equal(value, a.get(id))) { ok = false; continue; }
        if (!b.has(id)) current.splice(index, 1);
        else if (index >= 0) current[index] = copy(b.get(id));
        else current.push(copy(b.get(id)));
      }
      return;
    }
    if (equal(list[i][f], from[f])) { if (to[f] === undefined) delete list[i][f]; else list[i][f] = copy(to[f]); }
    else if (!equal(list[i][f], to[f])) ok = false;
  });
  return ok;
}

/** Entries a prepared month got by itself from a template that this step had created. */
function autoEntriesOf(state, step) {
  const made = new Set(step.changes.filter(c => c.kind === 'tpl' && !c.before).map(c => c.id));
  if (!made.size) return [];
  const known = new Set(step.changes.map(c => c.id));
  const out = [];
  Object.entries(state.months).forEach(([month, m]) => m.transactions.forEach((t, at) => {
    if (made.has(t.templateId) && !known.has(t.id) && String(t._u || '').startsWith('1970')) out.push({ kind: 'txn', month, id: t.id, before: null, after: bare(t), at });
  }));
  return out;
}

function run(step, state, update, back) {
  let kept = 0;
  // a month comes back before its entries and goes after them
  const rank = (c) => (c.kind !== 'monthAll' ? 1 : (back ? c.before : c.after) ? 0 : 2);
  const todo = step.changes.slice().sort((a, b) => rank(a) - rank(b));
  update(d => {
    kept = 0;
    todo.forEach(c => { if (!applyChange(d, c, back ? c.after : c.before, back ? c.before : c.after)) kept += 1; });
    return d;
  });
  return kept;
}

/**
 * Takes the last step back. update(mutator) must save without making a new step.
 * Returns { step, kept } (kept = parts left alone because someone changed them later) or null.
 */
export function undoLast(state, update) {
  const step = load().pop();
  if (!step) return null;
  openStep = null;
  step.changes.push(...autoEntriesOf(state, step));
  const kept = run(step, state, update, true);
  redoStack.push(step);
  save();
  return { step, kept };
}

export const nextStep = () => redoStack[redoStack.length - 1] || null;

/** Repeats the step that was undone last. */
export function redoLast(state, update) {
  const step = redoStack.pop();
  if (!step) return null;
  const kept = run(step, state, update, false);
  load().push(step);
  save();
  return { step, kept };
}
