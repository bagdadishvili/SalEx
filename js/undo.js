// undo.js — the "↩" button (v27): takes back the last change, whatever it was; tapping again goes
// one step further back. The message says what was undone and offers to do it again.
// The button stands at the right end of the month bar, on pages without one in the title line.

import { getState, updateState } from './state.js';
import { onHistory, lastStep, undoLast, redoLast } from './history.js';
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

/** A "↩" button that is pale while there is nothing to undo. */
export function undoButton() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'icon-btn undo-btn';
  btn.textContent = '↩';
  btn.addEventListener('click', undo);
  let off = () => {};
  const show = () => {
    // a button of a page that was left behind stops listening
    if (btn.dataset.shown && !btn.isConnected) { off(); return; }
    if (btn.isConnected) btn.dataset.shown = '1';
    const step = lastStep();
    btn.disabled = !step;
    const label = step ? `ბოლო ცვლილების გაუქმება: ${shortLabel(step.changes, getState(), getSelectedMonth())}` : 'ბოლო ცვლილების გაუქმება';
    btn.title = label;
    btn.setAttribute('aria-label', label);
  };
  off = onHistory(show);
  show();
  return btn;
}
