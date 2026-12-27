// undo.js — the "↩" button (v27): takes back the last change, whatever it was; tapping again goes
// one step further back. The message says what was undone and offers to do it again.
// The button stands at the right end of the month bar, on pages without one in the title line.

import { getState, updateState } from './state.js';
import { onHistory, lastStep, nextStep, undoLast, redoLast } from './history.js';
import { shortLabel } from './describe.js';
import { getSelectedMonth } from './monthNav.js';
import { toast } from './ui.js';

let redraw = () => {};
/** app.js tells how to show the changed data. */
export function setUndoRedraw(fn) { redraw = fn; }

const quiet = (mutator) => updateState(mutator, { auto: true, log: true });
const KEPT = ' (ნაწილი დარჩა — მას შემდეგ მეორე მოწყობილობიდან შეიცვალა)';

function said(prefix, r) {
  // the names come from the data as it is AND from the step itself (a deleted record is in there)
  return `${prefix}: ${shortLabel(r.step.changes, getState(), getSelectedMonth())}${r.kept ? KEPT : ''}`;
}

function redo() {
  const r = redoLast(getState(), quiet);
  if (!r) return;
  redraw();
  toast(said('↪ ისევ შესრულდა', r), 'ok', { duration: 4000 });
}

export function undo() {
  const r = undoLast(getState(), quiet);
  if (!r) { toast('გასაუქმებელი აღარაფერია'); return; }
  redraw();
  toast(said('↩ გაუქმდა', r), 'ok', { actionLabel: '↪ ისევ შესრულება', onAction: redo, duration: 7000 });
}

const NS = 'http://www.w3.org/2000/svg';
function arrow(back) {
  const svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', back ? 'M8 4 3 9l5 5M3 9h11a6 6 0 0 1 0 12H9' : 'm16 4 5 5-5 5M21 9H10a6 6 0 0 0 0 12h5');
  svg.appendChild(p);
  return svg;
}

/** "↩ | ↪" side by side (v29); each is pale while it has nothing to do. */
export function undoButtons() {
  const pair = document.createElement('div');
  pair.className = 'undo-pair';
  pair.append(stepButton(true), stepButton(false));
  return pair;
}

function stepButton(back) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = back ? 'undo-btn' : 'undo-btn redo-btn';
  btn.appendChild(arrow(back));
  btn.addEventListener('click', back ? undo : redo);
  let off = () => {};
  const show = () => {
    // a button of a page that was left behind stops listening
    if (btn.dataset.shown && !btn.isConnected) { off(); return; }
    if (btn.isConnected) btn.dataset.shown = '1';
    const step = back ? lastStep() : nextStep();
    btn.disabled = !step;
    const what = back ? 'ბოლო ცვლილების გაუქმება' : 'გაუქმებულის დაბრუნება';
    const label = step ? `${what}: ${shortLabel(step.changes, getState(), getSelectedMonth())}` : what;
    btn.title = label;
    btn.setAttribute('aria-label', label);
  };
  off = onHistory(show);
  show();
  return btn;
}
