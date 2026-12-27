// sortable.js — drag & drop ordering of any list (v27). One engine for expenses, templates, plan,
// savings and the card list, so it feels the same everywhere:
//   phone:    hold a row ~0,4 s until it lifts, then move it up or down;
//   mouse:    press and move;
//   keyboard: Alt + ↑ / ↓ on the row's own button.
//
// A row takes part when it carries:
//   data-sid     its key in the saved order
//   data-sscope  rows change places only within the same scope (a group, a parent category…)
//   data-swith   the data-sid of the row it follows (a sub-category moves with its category)
//
// makeSortable(list, (scope, sids) => …) gets the scope's keys in the new sequence.

const HOLD_MS = 400;
const TOUCH_SLOP = 10;
const MOUSE_SLOP = 6;
const EDGE = 90;          // px from the screen edge where the page starts to scroll

const NO_DRAG = 'input, select, textarea, a, .pay-btn, .btn, .icon-btn, .link-btn, .plan-unit, .plan-input';

let drag = null;          // the row being moved now

export const isDragging = () => !!drag;

export function makeSortable(list, onOrder) {
  let press = null;

  const rowOf = (target) => {
    const row = target.closest && target.closest('[data-sid]');
    return row && list.contains(row) ? row : null;
  };
  const mates = (row) => [...list.querySelectorAll('[data-sid]')].filter(r => r.dataset.sscope === row.dataset.sscope);
  /** A row with everything that moves together with it. */
  const blockOf = (row) => [row, ...[...list.querySelectorAll('[data-swith]')].filter(r => r.dataset.swith === row.dataset.sid)];

  const cancelPress = () => { if (press) { clearTimeout(press.timer); press = null; } };

  function start(row, y) {
    const rows = mates(row);
    if (rows.length < 2) return false;
    const scroll = window.scrollY;
    const blocks = rows.map(r => {
      const nodes = blockOf(r);
      const boxes = nodes.map(n => n.getBoundingClientRect());
      const top = Math.min(...boxes.map(b => b.top)) + scroll;
      const bottom = Math.max(...boxes.map(b => b.bottom)) + scroll;
      return { sid: r.dataset.sid, nodes, top, bottom, mid: (top + bottom) / 2, height: bottom - top };
    }).sort((a, b) => a.top - b.top);
    const from = blocks.findIndex(b => b.sid === row.dataset.sid);
    // distance between neighbours (gap or border) — what the others move by
    const gap = blocks.length > 1 ? Math.max(0, blocks[1].top - blocks[0].bottom) : 0;
    drag = { list, scope: row.dataset.sscope, blocks, from, to: from, startY: y + scroll, y, gap, raf: 0 };
    list.classList.add('is-sorting');
    document.body.classList.add('is-dragging');
    blocks[from].nodes.forEach(n => n.classList.add('is-lifted'));
    try { if (navigator.vibrate) navigator.vibrate(18); } catch { /* not allowed */ }
    drag.raf = requestAnimationFrame(autoScroll);
    return true;
  }

  function place() {
    const { blocks, from, gap } = drag;
    const me = blocks[from];
    const first = blocks[0], last = blocks[blocks.length - 1];
    const dy = Math.max(first.top - me.top, Math.min(last.bottom - me.bottom, drag.y + window.scrollY - drag.startY));
    // a neighbour gives way when the edge of the moved row passes its middle
    let to = from;
    blocks.forEach((b, i) => {
      if (i < from && me.top + dy < b.mid) to = Math.min(to, i);
      if (i > from && me.bottom + dy > b.mid) to = Math.max(to, i);
    });
    drag.to = to;
    const step = me.height + gap;
    blocks.forEach((b, i) => {
      const shift = i === from ? dy : (i > from && i <= to) ? -step : (i < from && i >= to) ? step : 0;
      b.nodes.forEach(n => { n.style.transform = shift ? `translateY(${shift}px)` : ''; });
    });
  }

  function autoScroll() {
    if (!drag) return;
    const h = window.innerHeight;
    const speed = drag.y < EDGE ? (drag.y - EDGE) / 7 : drag.y > h - EDGE ? (drag.y - (h - EDGE)) / 7 : 0;
    if (speed) {
      const before = window.scrollY;
      window.scrollBy(0, Math.max(-14, Math.min(14, speed)));
      if (window.scrollY !== before) place();
    }
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function finish(commit) {
    if (!drag) return;
    const { blocks, from, to, scope, raf } = drag;
    cancelAnimationFrame(raf);
    drag = null;
    list.classList.remove('is-sorting');
    document.body.classList.remove('is-dragging');
    blocks.forEach(b => b.nodes.forEach(n => { n.style.transform = ''; n.classList.remove('is-lifted'); }));
    if (!commit || to === from) return;
    const sids = blocks.map(b => b.sid);
    const sid = sids.splice(from, 1)[0];
    sids.splice(to, 0, sid);
    // several ticked rows: they gather where this one was dropped, in their own sequence
    const also = blocks.filter(b => b.nodes[0].classList.contains('is-picked')).map(b => b.sid);
    if (also.length > 1 && also.includes(sid)) {
      const rest = sids.filter(s => !also.includes(s));
      const at = sids.slice(0, sids.indexOf(sid)).filter(s => !also.includes(s)).length;
      onOrder(scope, [...rest.slice(0, at), ...also, ...rest.slice(at)]);
    } else onOrder(scope, sids);
  }

  /** The click that follows a drag must not open the row. */
  function swallowClick() {
    const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 350);
  }

  // ---- touch: hold, then move ----
  list.addEventListener('touchstart', (e) => {
    cancelPress();
    if (drag || e.touches.length !== 1 || document.body.classList.contains('text-edit-mode')) return;
    const row = rowOf(e.target);
    if (!row || e.target.closest(NO_DRAG)) return;
    const { clientX: x, clientY: y } = e.touches[0];
    press = { x, y, timer: setTimeout(() => { press = null; start(row, y); }, HOLD_MS) };
  }, { passive: true });
  list.addEventListener('touchmove', (e) => {
    const p = e.touches[0];
    if (drag && drag.list === list) {
      if (e.cancelable) e.preventDefault(); // the page stands still while a row is moved
      drag.y = p.clientY;
      place();
    } else if (press && Math.hypot(p.clientX - press.x, p.clientY - press.y) > TOUCH_SLOP) cancelPress();
  }, { passive: false });
  const touchEnd = (commit) => (e) => {
    cancelPress();
    if (!drag || drag.list !== list) return;
    if (e.cancelable) e.preventDefault(); // no click after the drop
    finish(commit);
  };
  list.addEventListener('touchend', touchEnd(true), { passive: false });
  list.addEventListener('touchcancel', touchEnd(false), { passive: false });
  // a long press must not open the phone's own menu or select text
  list.addEventListener('contextmenu', (e) => { if (drag || press) e.preventDefault(); });

  // ---- mouse: press and move ----
  list.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || drag || document.body.classList.contains('text-edit-mode')) return;
    const row = rowOf(e.target);
    if (!row || e.target.closest(NO_DRAG)) return;
    const y0 = e.clientY;
    let moved = false;
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientY - y0) > MOUSE_SLOP) moved = start(row, y0);
      if (moved && drag) { ev.preventDefault(); drag.y = ev.clientY; place(); }
    };
    const stop = (commit) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('keydown', esc);
      if (moved) { swallowClick(); finish(commit); }
    };
    const up = () => stop(true);
    const esc = (ev) => { if (ev.key === 'Escape') stop(false); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    window.addEventListener('keydown', esc);
  });

  // ---- keyboard: Alt + arrows ----
  list.addEventListener('keydown', (e) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const row = rowOf(e.target);
    if (!row) return;
    e.preventDefault();
    const sids = mates(row).map(r => r.dataset.sid);
    const i = sids.indexOf(row.dataset.sid);
    const j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (j < 0 || j >= sids.length) return;
    [sids[i], sids[j]] = [sids[j], sids[i]];
    const { sid, sscope } = row.dataset;
    onOrder(sscope, sids);
    const again = [...document.querySelectorAll('[data-sid]')].find(r => r.dataset.sid === sid && r.dataset.sscope === sscope);
    const btn = again && again.querySelector('button');
    if (btn) btn.focus();
  });
  return list;
}
