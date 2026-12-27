// views/dashboard.js — the dashboard page: month selector + the cards in the family's order.
// Each card lives in views/dash/<file>.js (see CARD_RENDERERS below); a category block that is
// not a fixed card is drawn by categoryCard. To add a card: write its renderer(ctx) in a dash
// file, register it here and add its key to FIXED_CARDS in calc.js (+ a title in texts.js).

import { getState, updateState, budgetMonthKey } from '../state.js';
import { generateMonthTransactions, monthNeedsGeneration, monthIsPrepared, initMonth } from '../monthEngine.js';
import { openPrepareWizard, preparationPreview } from '../prepare.js';
import { monthLabel, monthLabelFull, getSelectedMonth, setSelectedMonth, onMonthChange, getUiPref, setUiPref } from '../monthNav.js';
import { computeDashboard, effectiveCardOrder, formatMoney, planFor } from '../calc.js';
import { el, toast } from '../ui.js';
import { renderMonthNav, renderFab } from '../components.js';
import { openTransactionForm } from './transactions.js';
import { tx } from '../texts.js';
import { navigate } from '../app.js';
import { revealInSettings } from './settings.js';
import { summaryCard, incomeCard, rateCard, autoRefreshRate } from './dash/top.js';
import { dueCard, georgiaCard, categoryCard } from './dash/blocks.js';
import { savingsCard } from './dash/savings.js';
import { extrasCard } from './dash/budgets.js';
import { splitCard } from './dash/split.js';
import { yearCard } from './dash/period.js';
import { bankCard } from './dash/flow.js';
import { paydayCard, paydayDone } from './dash/payday.js';
import { reserveCard, closeCard } from './dash/planning.js';
import { trendsCard, fxCard, whatIfCard } from './dash/analysis.js';
import { isOn } from '../features.js';
import { dailyHome, dailyTools, currentSection, ledgerCard, forecastCard, historyDialog } from './daily.js';
import { daily } from '../dailyKit.js';

/** Fixed cards: key → renderer(ctx) returning a card (or an array of cards, or []). */
const CARD_RENDERERS = {
  summary: summaryCard,
  income: incomeCard,
  rate: rateCard,
  georgia: georgiaCard,
  savings: savingsCard,
  year: yearCard,
  due: dueCard,
  extras: extrasCard,
  split: splitCard,
  payday: paydayCard,
  bank: bankCard,
  reserve: reserveCard,
  close: closeCard,
  trends: trendsCard,
  fx: fxCard,
  whatif: whatIfCard,
  // from the "new view" (v29); there they are part of its own analysis page
  ledger: (ctx) => (daily() ? [] : ledgerCard(ctx)),
  outlook: (ctx) => (daily() ? [] : forecastCard(ctx))
};

/** Optional cards and the feature (Settings → 🧩 ფუნქციები) that switches them on. */
const CARD_FEATURE = { payday: 'payday', bank: 'bank', reserve: 'reserve', close: 'close', trends: 'trends', fx: 'fx', whatif: 'whatIf' };

/**
 * v20: the dashboard is split into sections, so each one is short (less scrolling).
 * Category blocks belong to "ფული". "ყველა" shows everything in one list as before.
 */
export const DASH_SECTIONS = [['main', '📋 მთავარი'], ['money', '💶 ფული'], ['analysis', '📊 ანალიზი'], ['all', 'ყველა']];
const SECTION_OF = {
  summary: 'main', due: 'main', payday: 'main', close: 'main', extras: 'main',
  income: 'money', rate: 'money', bank: 'money', georgia: 'money', savings: 'money', reserve: 'money', split: 'money',
  year: 'analysis', trends: 'analysis', fx: 'analysis', whatif: 'analysis',
  ledger: 'analysis', outlook: 'analysis'
};
export const sectionOf = (cardKey) => SECTION_OF[cardKey] || 'money';
/** Is this card switched on (its feature, if it has one)? */
export const cardEnabled = (cardKey, settings) => !CARD_FEATURE[cardKey] || isOn(CARD_FEATURE[cardKey], settings);

let unsubscribe = null;

export function renderDashboard(root) {
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }

  const container = el('div', { class: 'dashboard-view' });
  root.appendChild(container);

  let monthNav = renderMonthNav(() => draw());
  container.appendChild(monthNav);

  const sectionTabs = el('div', { class: 'segmented dash-sections', role: 'tablist', 'aria-label': 'დეშბორდის ნაწილი' });
  container.appendChild(sectionTabs);
  const drawTabs = () => {
    const cur = currentSection();
    sectionTabs.innerHTML = '';
    DASH_SECTIONS.forEach(([id, label]) => {
      const b = el('button', { type: 'button', class: 'segmented__btn', role: 'tab', 'aria-pressed': String(cur === id), 'aria-selected': String(cur === id), text: label });
      b.addEventListener('click', () => { setUiPref(daily() ? 'dailyPage' : 'dashSection', id); drawTabs(); draw(); window.scrollTo({ top: 0 }); });
      sectionTabs.appendChild(b);
    });
  };
  drawTabs();

  const cardsWrap = el('div', { class: 'card-grid' });
  container.appendChild(cardsWrap);
  const openIn = (card) => !!card.querySelector('.card-expand[aria-expanded="true"]');
  cardsWrap.addEventListener('click', (e) => {
    const card = e.target.closest('[data-card]');
    if (!card || !openIn(card)) return;
    const id = card.dataset.card;
    setTimeout(() => {
      const now = [...cardsWrap.children].find(c => c.dataset.card === id);
      if (now && !openIn(now) && now.getBoundingClientRect().top < 60) window.scrollTo({ top: Math.max(0, now.getBoundingClientRect().top + window.scrollY - 62) });
    }, 0);
  }, true);

  unsubscribe = onMonthChange(() => {
    // View was replaced by another route — stop listening instead of drawing into detached DOM.
    if (!container.isConnected) {
      if (unsubscribe) { unsubscribe(); unsubscribe = null; }
      return;
    }
    draw();
  });

  function ensureCurrentMonth() {
    const key = getSelectedMonth();
    if (!getState().months[key]) updateState(draft => { initMonth(draft, key); return draft; }, { auto: true });
    // Only a PREPARED month is topped up automatically (e.g. a template added later).
    // An unprepared month shows the preparation card instead — nothing appears silently.
    // (Setting "new month: automatically" restores the old silent behaviour.)
    const auto = getState().settings.newMonthMode === 'auto';
    if ((auto || monthIsPrepared(getState(), key)) && monthNeedsGeneration(getState(), key)) {
      updateState(draft => { generateMonthTransactions(draft, key); return draft; }, { auto: true });
    }
    return key;
  }

  function draw() {
    const key = ensureCurrentMonth();
    const state = getState();
    const month = state.months[key];
    // everything on the dashboard uses THIS month's plan (its own copy or the global one)
    const { categories, settings } = planFor(month, state.categories, state.settings);
    const dash = computeDashboard(month, categories, settings);

    cardsWrap.innerHTML = '';
    const hidden = new Set(settings.hiddenCards || []);
    const section = currentSection();
    // v26: the reminder is a task, so it stands on the main section only (not above money and charts)
    if (settings.newMonthMode !== 'auto' && (section === 'main' || section === 'all')) {
      prepareCards(state, key, (k) => openPrepareWizard(k, () => goToMonth(k)), draw).forEach(c => cardsWrap.appendChild(c));
    }
    const order = effectiveCardOrder(settings, categories)
      .filter(k => !hidden.has(k) && cardEnabled(k, settings) && (section === 'all' || sectionOf(k) === section));
    const ctx = { month, key, dash, categories, settings, state, rerender: draw, goToMonth };
    if (daily()) {
      if (section === 'main') {
        cardsWrap.append(...dailyHome(ctx));
        if (cardEnabled('close',settings) && !hidden.has('close')) {
          const end=closeCard(ctx); if (!Array.isArray(end)) cardsWrap.append(end);
        }
        return;
      }
      cardsWrap.append(...dailyTools(ctx,section));
    }

    // v29: until everything is moved, the salary-day steps of the current month come first
    if (section === 'main' && order.includes('payday') && key >= budgetMonthKey() && monthIsPrepared(state, key) && !paydayDone(ctx)) {
      order.splice(order.indexOf('payday'), 1);
      order.unshift('payday');
    }
    order.forEach(cardKey => {
      const renderer = CARD_RENDERERS[cardKey];
      if (renderer) {
        const out = renderer(ctx);
        (Array.isArray(out) ? out : [out]).forEach(node => { node.dataset.card = cardKey; cardsWrap.appendChild(node); });
        return;
      }
      // Not a fixed card — it's a user category block.
      const b = dash.buckets.find(x => x.id === cardKey);
      if (b) { const c = categoryCard(b, ctx); c.dataset.card = cardKey; cardsWrap.appendChild(c); }
    });
    if (!cardsWrap.querySelector('.card:not(.prepare-card)')) {
      cardsWrap.appendChild(el('div', { class: 'empty-state', text: 'ამ ნაწილში ბარათები დამალულია ან ფუნქცია გამორთულია — შეცვლა: პარამეტრები → 🧩 ფუნქციები / გარეგნობა.' }));
    }
  }

  const customize = el('div', { class: 'dash-customize' }, [
    el('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: '⚙️ ბარათების დამალვა / დალაგება' }),
    el('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: '🕘 ცვლილებების ისტორია', onclick: () => historyDialog() })
  ]);
  customize.firstChild.addEventListener('click', () => { navigate('settings'); setTimeout(() => revealInSettings('dashboard-layout'), 50); });
  container.appendChild(customize);
  // v25: a new expense can be added from here too, without opening the expenses page
  container.appendChild(renderFab(tx('btn.newExpense'), () => openTransactionForm(null, getSelectedMonth(), draw)));

  /** Jump to another month (from the period table) and keep the selector in sync. */
  function goToMonth(k) {
    setSelectedMonth(k);
    const fresh = renderMonthNav(() => draw());
    monthNav.replaceWith(fresh);
    monthNav = fresh;
    draw();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  draw();
  autoRefreshRate(getSelectedMonth(), () => { if (container.isConnected) draw(); });
}

// ---------------- Month preparation prompts ----------------

function prepareCards(state, key, open, redraw) {
  const cards = [];
  if (!state.templates.length) return cards;
  const cur = budgetMonthKey();
  const dismissed = new Set(getUiPref('dismissedPrepare', []));
  const make = (k, title, sub, primary) => {
    const btn = el('button', { class: 'btn ' + (primary ? 'btn--primary' : 'btn--secondary'), type: 'button', text: '📅 მომზადება' });
    btn.addEventListener('click', () => open(k));
    const closeBtn = el('button', { class: 'icon-btn icon-btn--sm prepare-card__close', type: 'button', 'aria-label': 'შეხსენების დამალვა ამ თვისთვის', title: 'დამალვა (ამ თვისთვის). სულ გამორთვა — პარამეტრებში', text: '✕' });
    closeBtn.addEventListener('click', () => {
      setUiPref('dismissedPrepare', [...dismissed, k].slice(-24));
      toast('დაიმალა. „📅 თვის მომზადება“ ყოველთვის ხელმისაწვდომია შაბლონების გვერდზე; სულ გამორთვა — პარამეტრებში.');
      redraw();
    });
    return el('div', { class: 'card stat-card stat-card--wide prepare-card' + (primary ? ' prepare-card--main' : '') }, [
      el('div', { class: 'prepare-card__text' }, [el('div', { class: 'prepare-card__title', text: title }), el('div', { class: 'stat-card__sub', text: sub })]),
      btn,
      closeBtn
    ]);
  };
  const p = preparationPreview(state, key);
  if (!p.prepared && !dismissed.has(key)) {
    cards.push(make(key, `📅 ${monthLabelFull(key)} ჯერ არ არის მომზადებული`,
      p.count ? `${p.count} ხარჯი შაბლონებიდან ≈ ${formatMoney(p.total, 'EUR', 0)}. ნახე სია, შეცვალე რაც საჭიროა და შექმენი ერთი დაჭერით.` : 'ამ თვეში შაბლონები არ მოდის — მაინც შეგიძლია ჩაწერო ხელფასი და კურსი.',
      true));
  } else if (key !== cur && !monthIsPrepared(state, cur) && !dismissed.has(cur)) {
    const pc = preparationPreview(state, cur);
    cards.push(make(cur, `🗓 ${monthLabel(cur)} დაიწყო`, `${pc.count} ხარჯი ≈ ${formatMoney(pc.total, 'EUR', 0)} ელოდება მომზადებას.`, false));
  }
  return cards;
}
