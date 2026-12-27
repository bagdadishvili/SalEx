// views/dash/analysis.js — analysis cards (v20, switchable): 📊 spending month by month,
// 📈 what the same lari cost in earlier months, 🧮 "what if" for salaries and a new cost.

import { formatMoney } from '../../calc.js';
import { categoryTrend, fxImpact, lariPayments, lariThen, whatIf, shiftKey } from '../../insights.js';
import { pastRate, loadPastRates } from '../../rates.js';
import { salaryStart } from '../../state.js';
import { el } from '../../ui.js';
import { tx, personTag, personName } from '../../texts.js';
import { MONTH_NAMES_SHORT, getUiPref, setUiPref } from '../../monthNav.js';
import { expanded, cardHead } from './shared.js';

const m0 = (v) => formatMoney(v, 'EUR', 0);
const monthShort = (key) => `${MONTH_NAMES_SHORT[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

/**
 * 📊 One line per month with the amount written out (v27): a bar of own money and, in a second
 * colour, money taken from savings; the mark on the bar is the plan.
 */
export function trendsCard(ctx) {
  const { state, key, rerender } = ctx;
  const tops = state.categories.filter(c => !c.parentId);
  const choice = getUiPref('trendCat', 'spend');
  const topId = ['spend', 'own', 'saved'].includes(choice) || tops.some(c => c.id === choice) ? choice : 'spend';
  const saving = (tops.find(c => c.id === topId) || {}).goalType === 'min';
  const card = el('div', { class: 'card stat-card stat-card--wide trends-card' });
  const { head, box } = cardHead(tx('card.trends'), 'ითვლება მხოლოდ უკვე გადახდილი. დანაზოგზე გადარიცხვა ხარჯი არ არის; დანაზოგიდან დახარჯული კი ხარჯია და ცალკე ფერით ჩანს.');
  card.append(head, box);
  const sel = el('select', { class: 'tpl-select', 'aria-label': 'კატეგორია' }, [
    el('option', { value: 'spend', text: 'ყველა ხარჯი + დანაზოგიდან' }),
    el('option', { value: 'own', text: 'მხოლოდ თვის ფულით' }),
    el('option', { value: 'saved', text: 'მხოლოდ დანაზოგიდან დახარჯული' }),
    ...tops.map(c => el('option', { value: c.id, text: c.goalType === 'min' ? `${c.name} — გადარიცხული` : c.name }))
  ]);
  sel.value = topId;
  sel.addEventListener('change', () => { setUiPref('trendCat', sel.value); rerender(); });
  card.appendChild(sel);

  const used = categoryTrend(state, topId, key, 12).filter(d => !d.empty).reverse();
  if (!used.length) { card.appendChild(el('div', { class: 'stat-card__sub', text: 'ჯერ გადახდილი მონაცემები არ არის.' })); return card; }
  const max = Math.max(1, ...used.map(d => Math.max(d.paid, d.target)));
  const pct = (v) => `${Math.round((v / max) * 1000) / 10}%`;
  const anySaved = used.some(d => d.saved > 0.004);
  const anyOwn = used.some(d => d.own > 0.004);
  const anyPlan = used.some(d => d.target > 0.004);

  const list = el('div', { class: 'trend-list' });
  used.forEach(d => {
    const parts = [];
    if (d.saved > 0.004) {
      const who = ['giorgi', 'nino', 'shared'].filter(p => d.savedBy[p] > 0.004).map(p => `${personName(p)} ${m0(d.savedBy[p])}`).join(' · ');
      if (topId !== 'saved') parts.push(`დანაზოგიდან ${m0(d.saved)} (${who})`); else parts.push(who);
    }
    if (d.target > 0.004) parts.push(d.own > d.target + 0.5 ? `გეგმაზე ${m0(d.own - d.target)}-ით მეტი` : `გეგმა ${m0(d.target)}`);
    const over = d.target > 0.004 && d.own > d.target + 0.5;
    list.appendChild(el('div', { class: 'trend-row' + (d.key === key ? ' trend-row--cur' : '') }, [
      el('span', { class: 'trend-row__month', text: monthShort(d.key) }),
      el('span', { class: 'trend-row__sum tabular-nums', text: m0(d.paid) }),
      el('div', { class: 'trend-row__bar', 'aria-hidden': 'true' }, [
        d.own > 0.004 ? el('i', { class: 'trend-own', style: `width:${pct(d.own)}` }) : null,
        d.saved > 0.004 ? el('i', { class: 'trend-saved', style: `width:${pct(d.saved)}` }) : null,
        d.target > 0.004 ? el('b', { class: 'trend-plan', style: `left:${pct(d.target)}` }) : null
      ]),
      parts.length ? el('div', { class: 'trend-row__sub tabular-nums' + (over ? ' text-danger' : ''), text: parts.join(' · ') }) : null
    ]));
  });
  card.appendChild(list);

  if (anySaved || anyPlan) {
    card.appendChild(el('div', { class: 'trend-legend' }, [
      anyOwn ? el('span', {}, [el('i', { class: 'trend-own' }), el('span', { text: saving ? 'გადარიცხული' : 'თვის ფულით' })]) : null,
      anySaved ? el('span', {}, [el('i', { class: 'trend-saved' }), el('span', { text: 'დანაზოგიდან' })]) : null,
      anyPlan ? el('span', {}, [el('b', { class: 'trend-plan' }), el('span', { text: 'გეგმა' })]) : null
    ]));
  }
  if (used.length > 1) {
    const sum = used.reduce((s, d) => s + d.paid, 0);
    card.appendChild(el('div', { class: 'stat-card__sub tabular-nums', text: `საშუალოდ ${m0(sum / used.length)}/თვე · ${used.length} თვეში სულ ${m0(sum)}` }));
  }
  return card;
}

/** 📈 The month's lari payments: what the same lari cost in earlier months, and the difference to now. */
export function fxCard(ctx) {
  const { state, month, key } = ctx;
  const pays = lariPayments(month);
  const past = fxImpact(state.months, shiftKey(key, -11), key);
  if (!pays.length && !past.rows.length) return [];
  const card = el('div', { class: 'card stat-card stat-card--wide fx-card' });
  card.appendChild(el('div', { class: 'stat-card__label', ...tx('card.fx') }));

  // what to compare: everything paid in lari this month, or one payment (e.g. 1000 ₾)
  const options = pays.length ? pays.slice() : [{ id: 'sample', name: '1000 ₾', gel: 1000, eur: 1000 / (month.exchangeRate || 3) }];
  if (pays.length > 1) options.unshift({ id: 'all', name: 'ყველა ლარის გადახდა', gel: pays.reduce((s, p) => s + p.gel, 0), eur: pays.reduce((s, p) => s + p.eur, 0) });
  const saved = getUiPref('fxPick', 'all');
  // the same payment has another id in every month — it is remembered by name
  let pick = options.find(o => o.name === saved || o.id === saved) || options[0];
  if (options.length > 1) {
    const sel = el('select', { class: 'tpl-select', 'aria-label': 'გადახდა' }, options.map(o => el('option', { value: o.id, text: `${o.name} — ${formatMoney(o.gel, 'GEL', 0)}` })));
    sel.value = pick.id;
    sel.addEventListener('change', () => { pick = options.find(o => o.id === sel.value) || options[0]; setUiPref('fxPick', pick.id === 'all' ? 'all' : pick.name); draw(); });
    card.appendChild(sel);
  }
  const body = el('div', { class: 'fx-body' });
  card.appendChild(body);
  const dateOf = (k) => salaryStart(k);
  const num = (r) => r.toFixed(3).replace('.', ',');

  function draw() {
    body.innerHTML = '';
    const open = expanded.has('fx');
    const rows = lariThen(state.months, key, pick.gel, pick.eur, (k) => pastRate(dateOf(k)), 12);
    body.appendChild(el('div', { class: 'stat-card__value tabular-nums', text: `${formatMoney(pick.gel, 'GEL', 0)} = ${m0(pick.eur)}` }));
    body.appendChild(el('div', { class: 'stat-card__sub tabular-nums', text: `${monthShort(key)} · კურსი ${num(pick.gel / pick.eur)}` }));
    if (!rows.length) {
      body.appendChild(el('div', { class: 'stat-card__sub', text: 'წინა თვეების კურსი ჯერ არ ჩამოტვირთულა — გამოჩნდება, როცა ინტერნეტი იქნება.' }));
    } else {
      const say = (diff) => (Math.abs(diff) < 0.5 ? 'თითქმის იგივე' : diff > 0 ? `ახლა ${m0(diff)}-ით მეტია` : `ახლა ${m0(-diff)}-ით ნაკლებია`);
      const ref = rows.find(r => r.ago === 6) || rows[rows.length - 1];
      const near = rows.slice(0, 6);
      const avg = near.reduce((s, r) => s + r.diff, 0) / near.length;
      body.appendChild(el('div', { class: 'fx-note tabular-nums ' + (Math.abs(ref.diff) < 0.5 ? '' : ref.diff > 0 ? 'text-danger' : 'text-success'), text: `${ref.ago} თვის წინ იგივე თანხა ${m0(ref.eur)} ღირდა — ${say(ref.diff)}.` }));
      if (near.length > 1) body.appendChild(el('div', { class: 'stat-card__sub tabular-nums', text: Math.abs(avg) < 0.5 ? `წინა ${near.length} თვის საშუალოსთან სხვაობა თითქმის არ არის.` : `წინა ${near.length} თვის საშუალოსთან შედარებით ${avg > 0 ? `${m0(avg)} მეტი დაიხარჯა` : `${m0(-avg)} დაიზოგა`}.` }));
      const table = el('table', { class: 'split-table fx-table tabular-nums' });
      table.appendChild(el('thead', {}, [el('tr', {}, [el('th', { text: '' }), el('th', { text: 'კურსი' }), el('th', { text: 'ღირდა' }), el('th', { text: 'ახლა' })])]));
      table.appendChild(el('tbody', {}, (open ? rows : near).map(r => el('tr', {}, [
        el('th', { scope: 'row', text: monthShort(r.key) }),
        el('td', { text: `${r.approx ? '≈ ' : ''}${num(r.rate)}` }),
        el('td', { text: m0(r.eur) }),
        el('td', { class: Math.abs(r.diff) < 0.5 ? '' : r.diff > 0 ? 'text-danger' : 'text-success', text: Math.abs(r.diff) < 0.5 ? '0 €' : `${r.diff > 0 ? '+' : '−'}${m0(Math.abs(r.diff))}` })
      ]))));
      body.appendChild(table);
      body.appendChild(el('div', { class: 'fx-foot', text: `+ ახლა მეტი ჯდება, − ნაკლები.${rows.some(r => r.approx) ? ' ≈ თვე, როცა აპში ლარით არ გადაგიხდიათ: კურსი ეროვნული ბანკის მიხედვითაა.' : ''}` }));
    }
    if (open && past.rows.length) {
      const good = past.gain >= 0;
      body.appendChild(el('div', { class: 'stat-card__sub tabular-nums', text: `აპში ლარით გადახდილია ${formatMoney(past.gel, 'GEL', 0)} = ${m0(past.eurPaid)}. საშუალო კურსი ${num(past.avgRate)} — გეგმის კურსთან შედარებით ${good ? 'დაიზოგა' : 'მეტი დაჯდა'} ${m0(Math.abs(past.gain))}.` }));
    }
    if (rows.length > 6 || past.rows.length) {
      const btn = el('button', { type: 'button', class: 'card-expand', 'aria-expanded': String(open), text: open ? '▲ დაკეცვა' : '▼ 12 თვე' });
      btn.addEventListener('click', (e) => { e.stopPropagation(); if (open) expanded.delete('fx'); else expanded.add('fx'); draw(); });
      body.appendChild(btn);
    }
  }
  draw();
  // months without lari payments in the app: the rate of that day, once per device
  const need = [];
  for (let i = 1; i <= 12; i++) { const k = shiftKey(key, -i); if (!lariThen(state.months, shiftKey(k, 1), 1, 1, () => null, 1).length) need.push(dateOf(k)); }
  loadPastRates(need).then(got => { if (got && card.isConnected) draw(); }).catch(() => {});
  return card;
}

// "what if" inputs survive redraws while the app is open
const wi = { giorgi: '', nino: '', cost: '', acc: 'shared' };

/** 🧮 What changes if a salary changes or a new monthly cost appears. */
export function whatIfCard(ctx) {
  const { month, categories, settings } = ctx;
  if ((month.income?.giorgi || 0) + (month.income?.nino || 0) <= 0) return [];
  const card = el('div', { class: 'card stat-card stat-card--wide whatif-card' });
  const { head, box } = cardHead(tx('card.whatif'), 'ეს მხოლოდ წინასწარი გამოთვლაა — რეალური მონაცემები არ იცვლება. ფრჩხილებში ჩანს სხვაობა ახლანდელთან.');
  card.append(head, box);
  const num = (k, label) => {
    const i = el('input', { type: 'text', inputmode: 'decimal', value: wi[k], placeholder: '0', 'aria-label': label });
    i.addEventListener('input', () => { wi[k] = i.value; draw(); });
    return el('div', { class: 'field' }, [el('label', { text: label }), i]);
  };
  const acc = el('select', { 'aria-label': 'ვინ იხდის' }, ['shared', 'giorgi', 'nino'].map(a => el('option', { value: a, text: personTag(a) })));
  acc.value = wi.acc;
  acc.addEventListener('change', () => { wi.acc = acc.value; draw(); });
  card.appendChild(el('div', { class: 'field-row whatif-inputs' }, [
    num('giorgi', `${personTag('giorgi')}: ხელფასი ± €`), num('nino', `${personTag('nino')}: ხელფასი ± €`),
    num('cost', 'ახალი ხარჯი თვეში €'), el('div', { class: 'field' }, [el('label', { text: 'ვინ იხდის' }), acc])
  ]));
  const out = el('div', {});
  card.appendChild(out);
  const n = (s) => Number(String(s || '').replace(',', '.').replace(/\s/g, '')) || 0;
  function draw() {
    out.innerHTML = '';
    const keep = getUiPref('splitView') !== 'full' && getUiPref('splitView') !== 'half';
    const r = whatIf(month, categories, settings, { giorgi: n(wi.giorgi), nino: n(wi.nino), cost: n(wi.cost), costAccount: wi.acc }, keep);
    const table = el('table', { class: 'split-table tabular-nums' });
    table.appendChild(el('thead', {}, [el('tr', {}, [el('th', { text: '' }), el('th', tx('person.giorgi')), el('th', tx('person.nino'))])]));
    const cell = (p, f) => {
      const a = r.before[p][f], b = r.after[p][f];
      const d = b - a;
      return el('td', { class: Math.abs(d) < 0.5 ? '' : (d > 0) === (f === 'free') ? 'text-success' : 'text-danger', text: Math.abs(d) < 0.5 ? m0(b) : `${m0(b)} (${d > 0 ? '+' : '−'}${m0(Math.abs(d))})` });
    };
    table.appendChild(el('tbody', {}, [
      el('tr', {}, [el('th', { scope: 'row', ...tx('split.toShared') }), cell('giorgi', 'toShared'), cell('nino', 'toShared')]),
      el('tr', { class: 'summary-table__free' }, [el('th', { scope: 'row', ...tx('split.free') }), cell('giorgi', 'free'), cell('nino', 'free')])
    ]));
    out.appendChild(table);
  }
  draw();
  return card;
}
