// views/dash/payday.js — ✅ the salary day, step by step (v29): how much each person sends to the
// shared account, how much goes back (or stays) and to WHICH bank, what must be left on the shared
// account, savings, and the transfer to Georgia with its fee. Also the screens "which bank is what
// debited from" and "sending money to Georgia".

import { getState, updateState } from '../../state.js';
import { formatMoney, parseAmountInput, isEnvelope, isExtra, isFromSavings, isTwoStep, txnPlannedEur } from '../../calc.js';
import { paydaySteps, sharedNeeds, georgiaTransfer } from '../../insights.js';
import { setPaydayStep, setBanks, planTransferFee, sendToGeorgia } from '../../actions.js';
import { banksOf, guessBank, BANK_HINTS } from '../../banks.js';
import { el, openModal, toast, undoToast } from '../../ui.js';
import { tx, personTag } from '../../texts.js';
import { getUiPref, setUiPref } from '../../monthNav.js';
import { lastStep } from '../../history.js';
import { undo } from '../../undo.js';
import { expanded, markDone, cardHead } from './shared.js';

const m0 = (v) => formatMoney(v, 'EUR', Math.abs(v - Math.round(v)) < 0.005 ? 0 : 2);

/** Runs a change and offers "↩" for exactly this change. */
export function change(mutate, message, rerender) {
  let said = '';
  try { updateState(d => { said = mutate(d) || ''; return d; }); } catch (e) { toast(e.message, 'error'); return false; }
  const step = lastStep();
  rerender();
  undoToast(message || said, () => { if (lastStep() === step) undo(); else toast('მას შემდეგ სხვა რამეც შეიცვალა — გამოიყენე ღილაკი ↩'); });
  return true;
}

/** The two ways of moving the money (same choice as on the split card). */
export function splitTabs(rerender) {
  const view = splitView();
  const tabs = el('div', { class: 'segmented split-tabs', role: 'tablist' });
  [['keep', 'split.tabKeep'], ['full', 'split.tabFull']].forEach(([k, tkey]) => {
    const b = el('button', { type: 'button', class: 'segmented__btn', 'aria-pressed': String(view === k), ...tx(tkey) });
    b.addEventListener('click', () => { setUiPref('splitView', k); rerender(); });
    tabs.appendChild(b);
  });
  return tabs;
}
export const splitView = () => (['half', 'full'].includes(getUiPref('splitView')) ? 'full' : 'keep');

export const paydayDone = ({ month, categories, settings }) => paydaySteps(month, categories, settings, splitView() === 'keep').every(p => p.allDone)
  && !georgiaTransfer(month, categories).open.length;

export function paydayCard(ctx) {
  const { month, key, categories, settings, rerender } = ctx;
  if ((month.income?.giorgi || 0) + (month.income?.nino || 0) <= 0) return [];
  const keep = splitView() === 'keep';
  const people = paydaySteps(month, categories, settings, keep).filter(p => p.steps.length);
  if (!people.length) return [];
  const card = el('div', { class: 'card stat-card stat-card--wide payday-card card--expandable' });
  const { head, box } = cardHead(tx('card.payday'), 'მიჰყევი ზემოდან ქვემოთ და მონიშნე, რაც გადარიცხე. პირად ანგარიშზე გადატანა ამ ანგარიშის გადასახადებსაც ⇄ გადატანილად ნიშნავს, დანაზოგის ✓ კი დანაზოგის ბარათზეც გადარიცხულად ჩანს.');
  card.append(head, box);
  const geo = georgiaTransfer(month, categories);
  const allDone = people.every(p => p.allDone) && !geo.open.length;
  const open = !allDone || expanded.has('payday');
  if (allDone) markDone(card, 'ყველა გადარიცხვა შესრულებულია');
  if (open) {
    card.appendChild(splitTabs(rerender));
    const tick = (p, s, bank) => (on) => change(d => setPaydayStep(d, key, { person: p, step: s, done: on, bank }), on ? '✓ შესრულებულია' : 'მონიშვნა მოიხსნა', rerender);
    const group = (title, rows, total = null) => {
      if (rows.length) card.appendChild(el('div', { class: 'payday-group' }, [
        el('div', { class: 'payday-group__head' }, [el('span', title), total === null ? null : el('span', { class: 'tabular-nums', text: total })]), ...rows
      ]));
    };
    const stepOf = (p, id) => p.steps.find(s => s.id === id);

    // 1. to the shared account (a negative amount = more is debited at home than the own half)
    group({ text: '1. ➡️ საერთო ანგარიშზე' }, people.filter(p => stepOf(p, 'toShared')).map(p => {
      const s = stepOf(p, 'toShared');
      return stepRow(s.amount < 0 ? `${personTag(p.person)} · საერთოდან უკან` : personTag(p.person), Math.abs(s.amount), s, tick(p.person, 'toShared'));
    }));

    // 2. own bills: back from the shared account, or simply left at home — per bank
    const own = [];
    people.forEach(p => {
      const s = stepOf(p, 'debits');
      if (!s) return;
      const label = `${personTag(p.person)}${s.open ? ` · ${s.open} გადასახადი` : ''}`;
      if (!s.banks.length) { own.push(stepRow(label, s.amount, s, tick(p.person, 'debits'))); return; }
      if (s.banks.length > 1) {
        own.push(el('div', { class: 'payday-step payday-step--sum' }, [el('span', { class: 'payday-step__name', text: `${personTag(p.person)} · ჯამში` }), el('span', { class: 'payday-step__amount tabular-nums', text: m0(s.amount) })]));
        s.banks.forEach(b => own.push(stepRow(b.bank.name, b.amount, { done: b.done, auto: b.locked }, tick(p.person, 'debits', b.bank.id), 'payday-step--bank')));
      } else own.push(stepRow(`${personTag(p.person)} · ${s.banks[0].bank.name}`, s.amount, s, tick(p.person, 'debits', s.banks[0].bank.id)));
    });
    group({ text: keep ? '2. 🏠 დარჩეს პირად ანგარიშზე' : '2. ↩️ საერთოდან უკან, პირად ანგარიშზე' }, own);
    const setup = el('button', { type: 'button', class: 'btn btn--ghost btn--sm payday-setup', text: '🏦 რომელი ბანკიდან რა იჭრება' });
    setup.addEventListener('click', (e) => { e.stopPropagation(); openBanksDialog(ctx); });
    card.appendChild(setup);

    // what is left on the shared account — a number to compare with the bank app
    const need = sharedNeeds(month, categories);
    if (need.total > 0.5) card.appendChild(el('div', { class: 'payday-shared' }, [
      el('div', { class: 'payday-group__head' }, [el('span', { text: '👥 საერთოზე უნდა დარჩეს' }), el('span', { class: 'tabular-nums', text: m0(need.total) })]),
      ...[...need.envelopes.map(x => [x.name, x.amount, true]), ['გადასახადები', need.bills], ['საქართველო', need.georgia]].filter(x => x[1] > 0.5)
        .map(([name, amount, data]) => el('div', { class: 'payday-shared__line' }, [
          el('span', { ...(data ? { 'data-noedit': '' } : {}), text: name }), el('span', { class: 'tabular-nums', text: m0(amount) })]))
    ]));

    // 3. Georgia, 4. savings
    if (geo.items.length) {
      const btn = el('button', { type: 'button', class: 'pay-btn' + (geo.open.length ? '' : ' pay-btn--done'), text: geo.open.length ? '○ გადარიცხვა' : '✓ გადარიცხულია' });
      btn.addEventListener('click', (e) => { e.stopPropagation(); openGeorgiaDialog(ctx); });
      const fee = el('button', { type: 'button', class: 'link-btn', text: geo.fee > 0 ? `საკომისიო ${m0(geo.fee)}` : '+ საკომისიო' });
      fee.addEventListener('click', (e) => { e.stopPropagation(); openGeorgiaDialog(ctx); });
      group({ text: '3. 📤 საქართველოში' }, [el('div', { class: 'payday-geo' }, [
        el('div', { class: 'payday-geo__sum tabular-nums' }, [el('strong', { text: m0(geo.eur + geo.fee) }), geo.gel > 0 ? el('span', { text: formatMoney(geo.gel, 'GEL', 0) }) : null, fee]), btn
      ])]);
    }
    group({ text: `${geo.items.length ? 4 : 3}. 💰 დანაზოგზე` }, people.filter(p => stepOf(p, 'savings')).map(p => {
      const s = stepOf(p, 'savings');
      return stepRow(personTag(p.person), s.amount, s, tick(p.person, 'savings'));
    }));
  }
  if (allDone) {
    const btn = el('button', { type: 'button', class: 'card-expand', 'aria-expanded': String(open), text: open ? '▲ დაკეცვა' : '▼ ნახვა' });
    btn.addEventListener('click', (e) => { e.stopPropagation(); if (expanded.has('payday')) expanded.delete('payday'); else expanded.add('payday'); rerender(); });
    card.appendChild(btn);
  }
  return card;
}

function stepRow(label, amount, s, onTick, cls = '') {
  const cb = el('input', { type: 'checkbox' });
  cb.checked = !!s.done;
  cb.disabled = !!s.auto;
  cb.addEventListener('change', () => onTick(cb.checked));
  return el('label', { class: `payday-step ${cls}${s.done ? ' payday-step--done' : ''}` }, [
    cb, el('span', { class: 'payday-step__name', text: label }), el('span', { class: 'payday-step__amount tabular-nums', text: m0(amount) })
  ]);
}

// ---------------- 🏦 which bank ----------------

/** Names of both people's banks and, for whoever has several, one tap per bill. */
export function openBanksDialog(ctx) {
  const { key, rerender } = ctx;
  const s = getState();
  const people = ['giorgi', 'nino'];
  const banks = Object.fromEntries(people.map(p => [p, banksOf(s.settings, p).map(b => ({ ...b }))]));
  people.forEach(p => { if (!banks[p].length) banks[p].push(fresh('')); });
  const assign = {}; // template id or entry id → bank id
  const month = s.months[key] || { transactions: [] };
  const billsOf = (p) => {
    const tpls = s.templates.filter(t => t.active && t.account === p && t.type !== 'envelope' && isTwoStep(t, s.categories));
    const known = new Set(tpls.map(t => t.id));
    return tpls.concat(month.transactions.filter(t => t.account === p && !known.has(t.templateId) && !isEnvelope(t) && !isExtra(t) && !isFromSavings(t) && isTwoStep(t, s.categories)));
  };
  const form = el('form', { class: 'banks-form' });
  form.appendChild(el('p', { class: 'card__sub', text: 'ჩაწერე ბანკები (პირველი = მთავარი) და მიუთითე, რომელი გადასახადი საიდან იჭრება. ახალ თვეებშიც ასე მოვა.' }));
  form.appendChild(el('datalist', { id: 'bank-names' }, BANK_HINTS.map(n => el('option', { value: n }))));
  const parts = people.map(p => { const box = el('div', { class: 'banks-person' }); form.appendChild(box); return [p, box]; });
  function draw() { parts.forEach(([p, box]) => drawPerson(p, box)); }
  function drawPerson(p, box) {
    const list = el('div', { class: 'banks-bills' });
    const drawBills = () => {
      const named = banks[p].filter(b => b.name.trim());
      list.replaceChildren(...(named.length < 2 ? [] : billsOf(p).map(t => {
        const now = assign[t.id] && named.some(b => b.id === assign[t.id]) ? assign[t.id] : guessBank(t, named).id;
        assign[t.id] = now;
        const seg = el('div', { class: 'segmented banks-seg' }, named.map(b => {
          const x = el('button', { type: 'button', class: 'segmented__btn', 'aria-pressed': String(b.id === now), 'data-noedit': '', text: b.name });
          x.addEventListener('click', () => { assign[t.id] = b.id; drawBills(); });
          return x;
        }));
        return el('div', { class: 'banks-bill' }, [el('div', { class: 'banks-bill__name', 'data-noedit': '', text: t.name }),
          el('span', { class: 'tabular-nums', text: formatMoney(t.amount ?? t.amountPlanned, t.currency, 2) }), seg]);
      })));
    };
    const rows = banks[p].map((b, i) => {
      const inp = el('input', { type: 'text', list: 'bank-names', maxlength: '24', value: b.name, placeholder: i ? 'ბანკი' : 'მთავარი ბანკი', 'aria-label': `${personTag(p)} — ბანკი ${i + 1}` });
      inp.addEventListener('input', () => { b.name = inp.value; drawBills(); });
      const del = i ? el('button', { type: 'button', class: 'icon-btn icon-btn--sm', 'aria-label': 'წაშლა', text: '✕' }) : null;
      if (del) del.addEventListener('click', () => { banks[p].splice(i, 1); drawPerson(p, box); });
      return el('div', { class: 'field banks-row' }, [inp, del]);
    });
    const add = el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: '+ კიდევ ერთი ბანკი' });
    add.addEventListener('click', () => { banks[p].push(fresh('')); drawPerson(p, box); box.querySelectorAll('.banks-row input')[banks[p].length - 1].focus(); });
    box.replaceChildren(el('h3', { text: personTag(p) }), ...rows, add, list);
    drawBills();
  }
  draw();
  form.appendChild(el('div', { class: 'btn-row' }, [el('button', { class: 'btn btn--primary', type: 'submit', text: 'შენახვა' })]));
  const { close } = openModal(form, { title: '🏦 რომელი ბანკიდან რა იჭრება' });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const clean = Object.fromEntries(people.map(p => [p, banks[p].map(b => ({ id: b.id, name: b.name.trim() })).filter(b => b.name)]));
    const valid = new Set(people.flatMap(p => clean[p].map(b => b.id)));
    const chosen = Object.fromEntries(Object.entries(assign).filter(([, b]) => valid.has(b)));
    close();
    change(d => setBanks(d, key, { banks: clean, assign: chosen }), 'შენახულია ✓', rerender);
  });
}
const fresh = (name) => ({ id: `bank_${Math.random().toString(36).slice(2, 9)}`, name });

/** The bank field of the expense and template forms; hidden while there is nothing to choose. */
export function bankField(accountSelect, record) {
  const NEW = '__new';
  const select = el('select', { 'aria-label': 'ბანკი' });
  const name = el('input', { type: 'text', maxlength: '24', list: 'bank-hints', placeholder: 'ბანკის სახელი', 'aria-label': 'ახალი ბანკი', hidden: 'true' });
  const field = el('div', { class: 'field bank-field' }, [el('label', { text: '🏦 რომელი ბანკიდან იჭრება' }), select, name,
    el('datalist', { id: 'bank-hints' }, BANK_HINTS.map(n => el('option', { value: n })))]);
  const showName = () => { name.hidden = select.value !== NEW; if (!name.hidden) name.focus(); };
  const sync = () => {
    const personal = ['giorgi', 'nino'].includes(accountSelect.value);
    const list = banksOf(getState().settings, accountSelect.value);
    const keep = select.value || (record && record.bank);
    select.replaceChildren(...(list.length ? [] : [el('option', { value: '', text: 'არ არის მითითებული' })]),
      ...list.map(b => el('option', { value: b.id, text: b.name })), el('option', { value: NEW, text: '➕ ახალი ბანკი…' }));
    select.value = list.some(b => b.id === keep) ? keep : (list[0] ? list[0].id : '');
    field.hidden = !personal;
    name.hidden = true;
  };
  select.addEventListener('change', showName);
  accountSelect.addEventListener('change', sync);
  sync();
  /** Writes the choice onto the record; a new bank is added to its person first (inside updateState). */
  const apply = (rec, draft) => {
    if (field.hidden) { delete rec.bank; return rec; }
    if (select.value !== NEW) { if (select.value) rec.bank = select.value; else delete rec.bank; return rec; }
    const text = name.value.trim();
    if (!text) return rec;
    const all = JSON.parse(JSON.stringify(draft.settings.banks || {}));
    const mine = all[rec.account] = banksOf(draft.settings, rec.account).map(b => ({ ...b }));
    let b = mine.find(x => x.name.toLowerCase() === text.toLowerCase());
    if (!b) { b = fresh(text); mine.push(b); }
    draft.settings.banks = all;
    rec.bank = b.id;
    return rec;
  };
  return { field, apply };
}

// ---------------- 📤 Georgia ----------------

export function openGeorgiaDialog(ctx) {
  const { month, key, categories, rerender } = ctx;
  const geo = georgiaTransfer(month, categories);
  const form = el('form', { class: 'geo-form' });
  const money = (v) => el('input', { type: 'text', inputmode: 'decimal', value: v ? String(v).replace('.', ',') : '', placeholder: '0,00' });
  const rate = money(month.exchangeRate);
  const planned = geo.fees.find(t => !t.paid);
  const fee = money(planned ? planned.amountPlanned : '');
  const monthly = el('input', { type: 'checkbox' });
  monthly.checked = !getState().templates.some(t => t.transferFee) || !!(planned && planned.templateId);
  const sum = el('div', { class: 'geo-form__sum tabular-nums' });
  const items = el('div', { class: 'geo-form__list' });
  form.appendChild(items);
  const boxes = geo.open.map(t => {
    const cb = el('input', { type: 'checkbox' });
    cb.checked = true;
    cb.addEventListener('change', draw);
    items.appendChild(el('label', { class: 'payday-step' }, [cb, el('span', { class: 'payday-step__name', 'data-noedit': '', text: t.name }), el('span', { class: 'payday-step__amount tabular-nums', text: formatMoney(t.amountPlanned, t.currency) })]));
    return { t, cb };
  });
  if (!boxes.length) form.appendChild(el('p', { class: 'card__sub', text: 'ყველაფერი გადარიცხულია. საკომისიოს ცალკეც ჩაწერ.' }));
  const num = (i, d = 2) => parseAmountInput(i.value || '0', d);
  function draw() {
    const on = boxes.filter(x => x.cb.checked).map(x => x.t);
    const gel = on.filter(t => t.currency === 'GEL').reduce((s, t) => s + t.amountPlanned, 0);
    const r = num(rate, 4), f = Math.max(0, num(fee));
    const eur = (r > 0 ? gel / r : 0) + on.filter(t => t.currency !== 'GEL').reduce((s, t) => s + txnPlannedEur(t, month.exchangeRate), 0);
    sum.replaceChildren(el('span', { text: gel > 0 ? `${formatMoney(gel, 'GEL')} = ${formatMoney(eur, 'EUR')}` : formatMoney(eur, 'EUR') }), el('strong', { text: `საკომისიოთი ${formatMoney(eur + f, 'EUR')}` }));
  }
  [rate, fee].forEach(i => i.addEventListener('input', draw));
  const plan = el('button', { type: 'button', class: 'btn btn--secondary', text: 'საკომისიოს დაგეგმვა' });
  const send = el('button', { type: 'submit', class: 'btn btn--primary', text: '✓ გადავრიცხე' });
  form.append(el('div', { class: 'field-row' }, [
    el('div', { class: 'field' }, [el('label', { text: 'კურსი (1 € = ? ₾)' }), rate]), el('div', { class: 'field' }, [el('label', { text: 'საკომისიო (€)' }), fee])
  ]), el('label', { class: 'field checkbox-field' }, [monthly, el('span', { text: '🔁 საკომისიო ყოველთვიურ გეგმაშიც იყოს' })]), sum, el('div', { class: 'btn-row' }, [plan, send]));
  draw();
  const { close } = openModal(form, { title: '📤 საქართველოში გადარიცხვა' });
  plan.addEventListener('click', () => { if (change(d => planTransferFee(d, key, { amount: num(fee), monthly: monthly.checked }), '', rerender)) close(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = Math.max(0, num(fee));
    if (change(d => {
      if (f > 0 && monthly.checked) planTransferFee(d, key, { amount: f, monthly: true });
      return sendToGeorgia(d, key, { txnIds: boxes.filter(x => x.cb.checked).map(x => x.t.id), rate: num(rate, 4), fee: f });
    }, '', rerender)) close();
  });
}
