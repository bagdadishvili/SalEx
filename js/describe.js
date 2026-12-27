// describe.js — a list of differences (history.js diffStates) in plain Georgian (v27): what is
// added, removed or changed, always as "before → after". Used for the "↩" message and for the
// assistant's proposals, so both always say what REALLY changes in the data. Pure, no DOM.

import { formatMoney, isEnvelope, envelopeSpent, FREE_BUCKET_ID } from './calc.js';
import { personName } from './texts.js';
import { monthLabel } from './monthNav.js';
import { banksOf } from './banks.js';
import { FEATURES } from './features.js';

const money = (v, cur = 'EUR') => (v === null || v === undefined || v === '' ? '—' : formatMoney(v, cur, Number.isInteger(Number(v)) ? 0 : 2));
const date = (v) => (v ? `${String(v).slice(8, 10)}.${String(v).slice(5, 7)}.${String(v).slice(0, 4)}` : '—');
const yes = (v) => (v ? 'კი' : 'არა');
const str = (v) => (v === null || v === undefined || v === '' ? '—' : `„${String(v).slice(0, 60)}“`);
const num = (v) => (v === null || v === undefined ? '—' : String(v).replace('.', ','));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const nextMonth = (k) => { const [y, m] = k.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };

const TYPES = { fixed: 'ფიქსირებული', variable: 'ცვლადი', envelope: 'ყოველდღიური ბიუჯეტი' };
const TERMS = { short: 'მოკლევადიანი', long: 'გრძელვადიანი' };
const UNITS = { wizard: 'მომზადების ეკრანით', auto: 'ავტომატურად' };
const cycle = (v) => (Number(v) > 1 ? `${v} თვეში ერთხელ` : 'ყოველ თვე');

/** Fields that only follow another one: not shown on their own. */
const QUIET = {
  txn: new Set(['owner', 'moves', 'rateAtPayment', 'templateId', 'kind', 'id']),
  tpl: new Set(['owner', 'id']),
  cat: new Set(['id', 'georgiaTransfer', 'percent', 'amount', 'targetType']),
  month: new Set(['rateSource', 'generatedFromTemplates', 'addedSingly', 'plannedSavings', 'preparedAt', 'skipTemplates', 'plan']),
  settings: new Set(['planFree', 'aiNotes'])
};

function targetText(cfg) {
  if (!cfg) return '—';
  if (cfg.targetType === 'auto') return 'ავტო';
  if (cfg.targetType === 'amount') return money(cfg.amount || 0);
  return `${num(cfg.percent || 0)} %`;
}

/**
 * changes → [{ icon, title, lines: ['თანხა: 100 € → 120 €', …] }], most important first.
 * `state` = any state that knows the names of the categories; `month` = the month on screen
 * (other months are named in the title).
 */
export function describeChanges(changes, state, month = null) {
  const cats = new Map(state.categories.map(c => [c.id, c]));
  changes.filter(c => c.kind === 'cat').forEach(c => { if (!cats.has(c.id)) cats.set(c.id, c.after || c.before); });
  const catName = (id) => (id === FREE_BUCKET_ID ? 'თავისუფალი' : id ? `„${(cats.get(id) || {}).name || '?'}“` : '—');
  const inMonth = (k) => (k && k !== month ? ` · ${monthLabel(k)}` : '');
  const arrow = (label, a, b) => `${label}: ${a} → ${b}`;

  const bankName = (id) => (['giorgi', 'nino'].flatMap(p => banksOf(state.settings, p)).find(b => b.id === id) || {}).name || '—';
  const fields = {
    txn: {
      bank: ['🏦 ბანკი', bankName],
      name: ['სახელი', str], categoryId: ['კატეგორია', catName], account: ['ვინ იხდის', personName], currency: ['ვალუტა', num],
      dueDate: ['თარიღი', date], paidAt: ['გადახდის თარიღი', date], transferredAt: ['გადატანილია', date], note: ['შენიშვნა', str],
      toGeorgia: ['საქართველოში გადასარიცხი', yes], dailyHint: ['დღიური მინიშნება', (v) => yes(v !== false)], fromSavings: ['დანაზოგი', catName]
    },
    tpl: {
      bank: ['🏦 ბანკი', bankName],
      name: ['სახელი', str], categoryId: ['კატეგორია', catName], type: ['ტიპი', (v) => TYPES[v] || TYPES.fixed], currency: ['ვალუტა', num],
      cycleMonths: ['რამდენად ხშირად', cycle], firstDueDate: ['გადახდის თარიღი', date], account: ['ვინ იხდის', personName],
      toGeorgia: ['საქართველოში გადასარიცხი', yes], active: ['ჩართულია', yes], oneTime: ['ერთჯერადი', yes], dailyHint: ['დღიური მინიშნება', (v) => yes(v !== false)]
    },
    cat: {
      name: ['სახელი', str], color: ['ფერი', num], owner: ['ვის ეკუთვნის', personName], parentId: ['სად ითვლება', (v) => (v ? catName(v) : 'ცალკე ბარათი')],
      goalType: ['მიზნის ტიპი', (v) => (v === 'min' ? 'მინ. (დანაზოგი)' : 'მაქს.')], term: ['დანაზოგის ვადა', (v) => TERMS[v] || '—'],
      goalAmount: ['დაგროვების მიზანი', money], goalBy: ['მიზნის ვადა', (v) => (v ? monthLabel(v) : '—')]
    }
  };

  const recordLines = (c) => {
    const { before: a, after: b, kind } = c;
    const lines = [];
    const cur = (r) => (r.currency === 'GEL' ? 'GEL' : 'EUR');
    if (kind === 'txn') {
      if (!same(a.amountPlanned, b.amountPlanned) || (!same(a.currency, b.currency) && !b.paid)) lines.push(arrow(isEnvelope(b) ? 'ბიუჯეტი' : 'თანხა', money(a.amountPlanned, cur(a)), money(b.amountPlanned, cur(b))));
      if (isEnvelope(b)) {
        if (!same(a.spends, b.spends)) lines.push(arrow('დახარჯული', money(envelopeSpent(a), cur(a)), money(envelopeSpent(b), cur(b))));
        if (!!a.paid !== !!b.paid) lines.push(b.paid ? '✓ დახურულია' : 'ისევ ღიაა');
      } else {
        if (!!a.paid !== !!b.paid) lines.push(b.paid ? `✓ გადახდილია: ${money(b.amountActual ?? b.amountPlanned, cur(b))}` : arrow('გადახდილი', 'კი', 'არა'));
        else if (b.paid && !same(a.amountActual, b.amountActual)) lines.push(arrow('გადახდილი თანხა', money(a.amountActual ?? a.amountPlanned, cur(a)), money(b.amountActual ?? b.amountPlanned, cur(b))));
      }
    }
    if (kind === 'tpl' && !same(a.amount, b.amount)) lines.push(arrow('თანხა', money(a.amount, cur(a)), money(b.amount, cur(b))));
    Object.entries(fields[kind]).forEach(([f, [label, show]]) => {
      if (same(a[f], b[f]) || QUIET[kind].has(f)) return;
      if (f === 'paidAt' && !!a.paid !== !!b.paid) return;
      if (f === 'transferredAt' && !a[f] !== !b[f]) { lines.push(b[f] ? '⇄ გადატანილია' : arrow('გადატანილი', 'კი', 'არა')); return; }
      lines.push(arrow(label, show(a[f]), show(b[f])));
    });
    return lines;
  };

  const factsOf = (r, kind) => {
    const cur = r.currency === 'GEL' ? 'GEL' : 'EUR';
    if (kind === 'txn') {
      const paid = isEnvelope(r) ? '' : r.paid ? 'გადახდილი' : r.transferredAt ? 'გადატანილი' : 'გადაუხდელი';
      return [[money(r.paid ? (r.amountActual ?? r.amountPlanned) : r.amountPlanned, cur), catName(r.categoryId), personName(r.account), date(r.dueDate), paid].filter(Boolean).join(' · ')]
        .concat(r.fromSavings ? [`💰 დანაზოგიდან: ${catName(r.fromSavings)}`] : []);
    }
    if (kind === 'tpl') return [[money(r.amount, cur), catName(r.categoryId), personName(r.account), r.oneTime ? 'ერთჯერადი' : cycle(r.cycleMonths), date(r.firstDueDate)].join(' · ')];
    return [[r.goalType === 'min' ? 'დანაზოგი' : '', personName(r.owner), r.parentId ? `→ ${catName(r.parentId)}` : ''].filter(Boolean).join(' · ')];
  };

  // ---- plan targets: the same change in many months is told once, with the months ----
  const plan = new Map();
  const globalOf = (ref) => {
    if (ref.free) { const c = changes.find(x => x.kind === 'settings' && x.id === 'planFree'); return ((c && c.before) || state.settings.planFree || {})[ref.free]; }
    const c = changes.find(x => x.kind === 'cat' && x.id === ref.cat);
    return (c && c.before) || cats.get(ref.cat);
  };
  changes.filter(c => c.kind === 'month' && c.id === 'plan').forEach(c => {
    const read = (p, ref) => (p ? (ref.free ? (p.free || {})[ref.free] : (p.cats || {})[ref.cat]) : undefined) || globalOf(ref);
    const refs = [
      ...new Set([...Object.keys((c.before || {}).cats || {}), ...Object.keys((c.after || {}).cats || {})])
    ].map(cat => ({ cat })).concat(['giorgi', 'nino'].map(free => ({ free })));
    refs.forEach(ref => {
      const a = targetText(read(c.before, ref)), b = targetText(read(c.after, ref));
      if (a === b) return;
      const name = ref.free ? `🛍 თავისუფალი (${personName(ref.free)})` : catName(ref.cat);
      const id = `${name}|${a}|${b}`;
      if (!plan.has(id)) plan.set(id, { name, a, b, months: [] });
      plan.get(id).months.push(c.month);
    });
  });
  const planItems = [...plan.values()].map(p => ({
    icon: '🎯', title: `${p.name}: ${p.a} → ${p.b}`,
    lines: [p.months.length > 1 ? `${monthLabel(p.months[0])} – ${monthLabel(p.months[p.months.length - 1])}` : monthLabel(p.months[0])]
  }));

  const out = [];
  changes.forEach(c => {
    if (!fields[c.kind]) return;
    const r = c.after || c.before;
    const noun = { txn: '', tpl: 'შაბლონი ', cat: 'კატეგორია ' }[c.kind];
    const name = noun ? `${noun}„${r.name}“` : r.name;
    const where = c.kind === 'txn' ? inMonth(c.month) : '';
    if (!c.before) out.push({ icon: '➕', title: name + where, lines: factsOf(r, c.kind) });
    else if (!c.after) out.push({ icon: '🗑', title: name + where, lines: factsOf(r, c.kind) });
    else {
      const lines = recordLines(c);
      if (lines.length) out.push({ icon: '✎', title: name + where, lines });
      else if (c.kind === 'cat' && !plan.size) out.push({ icon: '🎯', title: `${catName(c.id)}: ${targetText(c.before)} → ${targetText(c.after)}`, lines: [] });
    }
  });
  out.push(...planItems);

  // ---- month facts ----
  const months = new Map();
  const line = (k, text) => { if (!months.has(k)) months.set(k, []); months.get(k).push(text); };
  changes.forEach(c => {
    if (c.kind === 'monthAll' && !c.after) { out.unshift({ icon: '🗑', title: `თვე ${monthLabel(c.month)}`, lines: ['მთლიანად, ყველა ჩანაწერით'] }); return; }
    if (c.kind !== 'month' || QUIET.month.has(c.id)) return;
    const { before: a, after: b, month: k } = c;
    if (c.id === 'income') ['giorgi', 'nino'].forEach(p => { if (!same((a || {})[p], (b || {})[p])) line(k, arrow(`💶 ${personName(p)}`, money((a || {})[p] || 0), money((b || {})[p] || 0))); });
    else if (c.id === 'exchangeRate') line(k, arrow('💱 კურსი', num(a), num(b)));
    else if (c.id === 'salaryDate') line(k, arrow('ხელფასის დღე', date(a), date(b)));
    else if (c.id === 'closedAt') line(k, b ? '🔒 თვე დახურულია' : '🔓 თვე ისევ ღიაა');
    else if (c.id === 'order') line(k, '↕ დალაგება');
    else if (c.id === 'bank') ['shared', 'giorgi', 'nino'].forEach(p => { const x = (a || {})[p], y = (b || {})[p]; if (!same(x && x.amount, y && y.amount)) line(k, arrow(`🏦 ${personName(p)}`, money(x && x.amount), money(y && y.amount))); });
    else if (c.id === 'payday') line(k, '✅ ხელფასის დღის სია');
    else line(k, `✎ ${c.id}`);
  });
  // a month that did not exist before and brought nothing else that could be named
  if (!out.length && !months.size) changes.filter(c => c.kind === 'monthAll' && !c.before).forEach(c => {
    const inc = c.after.income || {};
    line(c.month, `💶 ${['giorgi', 'nino'].map(p => `${personName(p)}: ${money(inc[p] || 0)}`).join(' · ')}`);
  });
  // neighbouring months with exactly the same change are told together
  let run = null;
  [...months.keys()].sort().forEach(k => {
    const lines = months.get(k);
    if (run && nextMonth(run.last) === k && same(run.item.lines, lines)) {
      run.last = k;
      run.item.title = `${monthLabel(run.first)} – ${monthLabel(k)}`;
      return;
    }
    run = { first: k, last: k, item: { icon: '🗓', title: monthLabel(k), lines } };
    out.push(run.item);
  });
  if (!out.length && changes.some(c => c.kind === 'month' && c.id === 'preparedAt')) out.push({ icon: '📅', title: monthLabel(changes[0].month), lines: ['თვის მომზადება'] });

  // ---- settings ----
  const SET = {
    salaryDay: ['ხელფასის ჩვეულებრივი დღე', num], theme: ['თემა', (v) => (v === 'dark' ? 'მუქი' : 'ღია')], fontScale: ['ფონტის ზომა', (v) => ({ small: 'პატარა', medium: 'საშუალო', large: 'დიდი' }[v] || '—')],
    accentColor: ['აქცენტის ფერი', num], newMonthMode: ['ახალი თვე', (v) => UNITS[v] || '—'], rateAuto: ['ავტომატური კურსი', yes],
    contributionBasis: ['გადარიცხვა აუცილებელ ხარჯზე', (v) => (v === 'plan' ? 'გეგმით' : 'ხარჯებით')]
  };
  const sLines = [];
  changes.filter(c => c.kind === 'settings' && !QUIET.settings.has(c.id)).forEach(c => {
    const { before: a, after: b, id } = c;
    if (SET[id]) sLines.push(arrow(SET[id][0], SET[id][1](a), SET[id][1](b)));
    else if (id === 'features') FEATURES.forEach(([k, label, , def]) => { const x = (a || {})[k] ?? def, y = (b || {})[k] ?? def; if (x !== y) sLines.push(arrow(label, yes(x), yes(y))); });
    else if (id.startsWith('texts.')) sLines.push(arrow('ტექსტი', str(a), str(b)));
    else if (id === 'groupOrder') sLines.push('↕ ჯგუფების დალაგება');
    else if (id === 'categoryOrder') sLines.push('↕ კატეგორიების დალაგება');
    else if (id === 'templateOrder') sLines.push('↕ შაბლონების დალაგება');
    else if (id === 'dashboardCardOrder') sLines.push('↕ ბარათების დალაგება');
    else if (id === 'hiddenCards') sLines.push('👁 ბარათების ჩვენება / დამალვა');
    else sLines.push(`✎ ${id}`);
  });
  if (sLines.length) out.push({ icon: '⚙️', title: 'პარამეტრები', lines: sLines });
  return out;
}

/** One short line for the "↩" message: "ქირა — თანხა: 900 € → 950 €". */
export function shortLabel(changes, state, month = null) {
  const items = describeChanges(changes, state, month);
  if (!items.length) return 'ბოლო ცვლილება';
  const it = items[0];
  const head = `${it.icon} ${it.title}`;
  const tail = items.length > 1 ? ` + ${items.length - 1}` : it.lines.length ? ` — ${it.lines[0]}${it.lines.length > 1 ? '…' : ''}` : '';
  return (head + tail).slice(0, 140);
}
