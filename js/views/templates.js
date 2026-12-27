// views/templates.js — Templates CRUD per master-prompt §5.3.

import { getState, updateState } from '../state.js';
import { isTwoStep, isTemplateDueInMonth, gelToEur, formatMoney, parseAmountInput } from '../calc.js';
import { parseTemplatePack, addStarterTemplates } from '../starterPack.js';
import { el, openModal, confirmDialog, toast, undoToast, infoTip, whenHistorySettled } from '../ui.js';
import { budgetMonthKey } from '../state.js';
import { getSelectedMonth, monthLabel, shiftMonthKey } from '../monthNav.js';
import { openPrepareWizard } from '../prepare.js';
import { monthIsPrepared, addTemplateToMonth } from '../monthEngine.js';
import { navigate } from '../app.js';
import { tx, personTag } from '../texts.js';
import { getUiPref, setUiPref } from '../monthNav.js';
import { isOn } from '../features.js';
import { forecastTemplate } from '../insights.js';
import { reorderWithin } from '../order.js';
import { makeSortable } from '../sortable.js';
import { bankLabel } from '../banks.js';
import { bankField, openBanksDialog } from './dash/payday.js';
import { renderFab, listRow, TEMPLATE_GROUPS, groupOfTemplate, categoryOptions, PAYER_LABELS } from '../components.js';

const TYPE_LABELS = { fixed: 'ფიქსირებული', variable: 'ცვლადი', envelope: '🛒 ყოველდღიური ბიუჯეტი' };

const CYCLE_OPTIONS = [
  { value: 1, label: 'ყოველ თვე' },
  { value: 2, label: '2 თვეში ერთხელ' },
  { value: 3, label: '3 თვეში ერთხელ' },
  { value: 6, label: '6 თვეში ერთხელ' },
  { value: 12, label: 'წელიწადში ერთხელ' }
];

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function nextDueMonth(tpl) {
  let cursor = budgetMonthKey();
  for (let i = 0; i < 36; i++) {
    if (isTemplateDueInMonth(tpl, cursor)) return cursor;
    const [y, m] = cursor.split('-').map(Number);
    const idx = y * 12 + (m - 1) + 1;
    cursor = `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
  }
  return null;
}

/** 📈 v20: average of the last paid months and the latest change (variable bills, or a fixed one that drifted). */
function forecastNote(state, tpl) {
  if (!isOn('forecast') || tpl.type === 'envelope' || !tpl.active) return null;
  const f = forecastTemplate(state.months, tpl, budgetMonthKey());
  if (!f) return null;
  if (tpl.type !== 'variable' && Math.abs(f.avg - tpl.amount) < Math.max(0.5, tpl.amount * 0.01)) return null;
  const arrow = Math.abs(f.changePct) < 1 ? '' : f.changePct > 0 ? ` ↑${Math.round(f.changePct)}%` : ` ↓${Math.round(-f.changePct)}%`;
  return { title: `ბოლო ${f.n} თვის საშუალო; ↑↓ = ბოლო გადახდა წინასთან შედარებით`, text: `📈 საშ. ${formatMoney(f.avg, tpl.currency, 0)}${arrow}` };
}

export function renderTemplates(root) {
  const container = el('div', { class: 'templates-view' });
  root.appendChild(container);

  // Visual month preparation: opens on the current month if it isn't prepared yet, else the next one.
  const nextBtn = el('button', { type: 'button', class: 'btn btn--secondary', ...tx('btn.prepare') });
  nextBtn.addEventListener('click', () => {
    const cur = budgetMonthKey();
    const target = monthIsPrepared(getState(), cur) ? shiftMonthKey(cur, 1) : cur;
    openPrepareWizard(target, () => navigate('dashboard'));
  });

  // Bulk-add templates from a private JSON file (kept outside the public repo) — placed cleanly at page bottom.
  const fileInput = el('input', { type: 'file', accept: '.json,application/json', style: 'display:none' });
  const fileBtn = el('button', { class: 'btn btn--ghost btn--sm', text: '📂 შაბლონების ფაილიდან დამატება' });
  fileBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const text = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error('ფაილის წაკითხვა ვერ მოხერხდა'));
        r.readAsText(file, 'UTF-8');
      });
      const list = parseTemplatePack(JSON.parse(text));
      openStarterDialog(list, () => draw());
    } catch (e) {
      toast(e instanceof SyntaxError ? 'ფაილი არ არის სწორი JSON' : e.message, 'error');
    }
  });
  const tplTip = infoTip('შაბლონი = რეგულარული (ყოველთვიური ან 2/3/6/12-თვიანი) ხარჯის ნიმუში. ყოველი თვის დასაწყისში „📅 თვის მომზადება“ გაჩვენებს, რომელი შაბლონები მოდის — მონიშნავ, საჭიროებისამებრ შეცვლი თანხას და ერთი შეხებით შექმნი.');

  // ---- filter & sort (remembered on this device) ----
  const f = Object.assign({ q: '', group: 'all', payer: 'all', status: 'active', sort: 'group' }, getUiPref('tplFilter', {}));
  const save = () => { setUiPref('tplFilter', f); draw(); };
  const search = el('input', { type: 'search', class: 'tpl-search', placeholder: '🔍 ძებნა სახელით…', value: f.q });
  search.addEventListener('input', () => { f.q = search.value; save(); });
  const sel = (key, options) => {
    const s1 = el('select', { class: 'tpl-select' }, options.map(([v, label]) => el('option', { value: v, text: label })));
    s1.value = f[key];
    s1.addEventListener('change', () => { f[key] = s1.value; save(); });
    return s1;
  };
  const groupSel = sel('group', [['all', 'ყველა ჯგუფი'], ...TEMPLATE_GROUPS.map(([k, title]) => [k, title])]);
  const payerSel = sel('payer', [['all', '👥 ყველა'], ['shared', personTag('shared')], ['giorgi', personTag('giorgi')], ['nino', personTag('nino')]]);
  const statusSel = sel('status', [['active', 'აქტიური'], ['inactive', 'გამორთული'], ['all', 'ყველა']]);
  const sortSel = sel('sort', [['group', '↕ ჯგუფებით'], ['name', '↕ სახელით (ა-ჰ)'], ['amountDesc', '↕ თანხით (დიდიდან)'], ['amountAsc', '↕ თანხით (პატარიდან)'], ['next', '↕ შემდეგი გადახდით']]);
  const banksBtn = el('button', { type: 'button', class: 'btn btn--secondary btn--sm tpl-banks', text: '🏦 ბანკები — რომელი საიდან იჭრება' });
  banksBtn.addEventListener('click', () => openBanksDialog({ key: budgetMonthKey(), rerender: () => draw() }));
  // search + "prepare the month" on one line, the four filters as a 2 × 2 block (v26: no sideways scrolling)
  container.appendChild(el('div', { class: 'list-tools' }, [search, nextBtn]));
  container.appendChild(el('div', { class: 'tpl-toolbar' }, [groupSel, payerSel, statusSel, sortSel]));
  container.appendChild(banksBtn);

  const list = el('div', { class: 'list' });
  container.appendChild(list);
  const dragHint = el('div', { class: 'drag-hint', text: '↕ დასალაგებლად დააჭირე ხანგრძლივად და გადაათრიე' });
  container.appendChild(dragHint);
  makeSortable(list, (scope, sids) => {
    updateState(d => { d.settings.templateOrder = reorderWithin(d.templates.map(t => t.id), sids); return d; });
    draw();
  });
  container.appendChild(el('div', { class: 'btn-row tpl-footer' }, [fileBtn, fileInput]));

  function draw() {
    const state = getState();
    list.innerHTML = '';
    dragHint.hidden = f.sort !== 'group' || state.templates.length < 2;
    if (state.templates.length === 0) {
      list.appendChild(el('div', { class: 'empty-state' }, [
        el('div', { class: 'empty-state__icon', text: '🧾' }),
        el('div', { text: 'დაამატე პირველი შაბლონი — მაგალითად ქირა ან დაზღვევა' })
      ]));
      return;
    }

    const previewRate = (state.months[getSelectedMonth()] || state.months[budgetMonthKey()] || {}).exchangeRate || 3;
    const monthlyEur = (t) => (t.currency === 'GEL' ? gelToEur(t.amount, previewRate) : t.amount) / (t.oneTime ? Infinity : (t.cycleMonths || 1));
    const active = state.templates.filter(t => t.active);
    list.appendChild(el('div', { class: 'tpl-summary-bar' }, [
      el('div', { class: 'tpl-summary tabular-nums', text: `${active.length} აქტიური შაბლონი · თვეში საშუალოდ ≈ ${formatMoney(active.reduce((s, t) => s + monthlyEur(t), 0), 'EUR', 0)}` }),
      tplTip.btn
    ]));
    list.appendChild(tplTip.box);

    const q = f.q.trim().toLowerCase();
    const shown = state.templates.filter(tp =>
      (!q || tp.name.toLowerCase().includes(q)) &&
      (f.group === 'all' || groupOfTemplate(state.categories, tp) === f.group) &&
      (f.payer === 'all' || (tp.account || 'shared') === f.payer) &&
      (f.status === 'all' || (f.status === 'active' ? tp.active : !tp.active)));
    if (!shown.length) {
      const reset = el('button', { type: 'button', class: 'btn btn--secondary btn--sm', text: '↺ ფილტრების გასუფთავება' });
      reset.addEventListener('click', () => {
        Object.assign(f, { q: '', group: 'all', payer: 'all', status: 'active' });
        search.value = ''; groupSel.value = 'all'; payerSel.value = 'all'; statusSel.value = 'active';
        save();
      });
      list.appendChild(el('div', { class: 'empty-state' }, [
        el('div', { text: 'ფილტრს არაფერი შეესაბამება' }),
        el('div', { class: 'btn-row', style: 'justify-content:center' }, [reset])
      ]));
    }
    const eurOf = (tp) => (tp.currency === 'GEL' ? gelToEur(tp.amount, previewRate) : tp.amount);
    if (f.sort === 'group') {
      TEMPLATE_GROUPS.forEach(([groupKey, groupTitle]) => {
        const inGroup = shown.filter(tp => groupOfTemplate(state.categories, tp) === groupKey);
        if (!inGroup.length) return;
        const groupTotal = inGroup.filter(tp => tp.active).reduce((acc, tp) => acc + monthlyEur(tp), 0);
        // v20: a group folds away with a tap on its title (remembered on this device)
        const closed = new Set(getUiPref('tplClosed', []));
        const isClosed = closed.has(groupKey) && !q;
        const title = el('button', { type: 'button', class: 'tpl-group-title tpl-group-title--btn', 'aria-expanded': String(!isClosed) }, [
          el('span', { text: `${isClosed ? '▸' : '▾'} ${groupTitle}` }),
          el('span', { class: 'tabular-nums', title: String(inGroup.length), text: `≈ ${formatMoney(groupTotal, 'EUR', 0)} / თვე` })
        ]);
        title.addEventListener('click', () => { if (closed.has(groupKey)) closed.delete(groupKey); else closed.add(groupKey); setUiPref('tplClosed', [...closed]); draw(); });
        list.appendChild(title);
        if (!isClosed) inGroup.forEach(tpl => renderRow(tpl, groupKey));
      });
    } else {
      const sorted = shown.slice().sort((a, b) => {
        if (f.sort === 'name') return a.name.localeCompare(b.name, 'ka');
        if (f.sort === 'amountDesc') return eurOf(b) - eurOf(a);
        if (f.sort === 'amountAsc') return eurOf(a) - eurOf(b);
        return (nextDueMonth(a) || '9999').localeCompare(nextDueMonth(b) || '9999');
      });
      sorted.forEach(tpl => renderRow(tpl, null));
    }

    function renderRow(tpl, groupKey) {
      const cat = state.categories.find(c => c.id === tpl.categoryId);
      const cycleLabel = tpl.oneTime ? 'ერთჯერადი' : (CYCLE_OPTIONS.find(c => c.value === tpl.cycleMonths)?.label || `${tpl.cycleMonths} თვეში ერთხელ`);
      const nextMonth = tpl.active ? nextDueMonth(tpl) : null;

      // the date = the next payment (its month + the template's day); the word "next" is its tooltip
      const day = (tpl.firstDueDate || '').slice(8, 10);
      const date = tpl.type === 'envelope' ? '🛒' : nextMonth && day ? `${day}.${nextMonth.slice(5, 7)}` : '';
      const forecast = forecastNote(state, tpl);
      const note = tpl.active ? [
        tpl.currency === 'GEL' ? `≈ ${formatMoney(gelToEur(tpl.amount, previewRate), 'EUR', 0)}` : '',
        tpl.toGeorgia && groupKey !== 'georgia' ? '📤' : '',
        tpl.cycleMonths > 1 || tpl.oneTime ? cycleLabel : '',
        forecast ? forecast.text : ''
      ].filter(Boolean).join(' · ') : 'გამორთულია';

      const curKey = budgetMonthKey();
      const inCurrent = !!state.months[curKey]?.transactions.some(t => t.templateId === tpl.id);
      const addMonthBtn = el('button', { type: 'button', class: 'icon-btn icon-btn--sm row__add', 'aria-label': `${monthLabel(curKey)}-ში დამატება`, title: inCurrent ? `${monthLabel(curKey)}-ში უკვე არის` : `${monthLabel(curKey)}-ში დამატება ახლავე`, text: inCurrent ? '✓' : '＋' });
      addMonthBtn.disabled = inCurrent;
      addMonthBtn.addEventListener('click', () => {
        let ok = false;
        updateState(draft => { ok = addTemplateToMonth(draft, tpl.id, curKey); return draft; });
        toast(ok ? `„${tpl.name}" დაემატა ${monthLabel(curKey)}-ში ✓` : 'უკვე არის ამ თვეში');
        draw();
      });

      // a tap opens the edit form; "switch off" and "delete" are there
      list.appendChild(listRow({
        name: tpl.name, color: cat?.color, colorTitle: cat?.name,
        amount: formatMoney(tpl.amount, tpl.currency),
        date, dateTitle: nextMonth ? `შემდეგი: ${monthLabel(nextMonth)}` : null,
        payer: tpl.account, bank: isTwoStep(tpl, state.categories) ? bankLabel(tpl, state.settings) : '', note, noteTitle: forecast ? forecast.title : null,
        action: addMonthBtn, open: () => openTemplateForm(tpl, draw), cls: tpl.active ? '' : 'row--off',
        sort: groupKey ? { id: tpl.id, scope: `tpl:${groupKey}` } : null
      }));
    }
  }

  container.appendChild(renderFab(tx('btn.newTemplate'), () => openTemplateForm(null, draw)));

  draw();
}

/** Switches a template on/off (off = it brings no expenses to new months). */
function toggleTemplate(tpl, onDone) {
  updateState(draft => {
    const t = draft.templates.find(x => x.id === tpl.id);
    if (t) t.active = !tpl.active;
    return draft;
  });
  toast(tpl.active ? 'შაბლონი გამორთულია' : 'შაბლონი ჩართულია');
  onDone();
}

/** Deletes a template after a question, with "↩ undo". Resolves true if it was deleted. */
async function deleteTemplate(tpl, onDone) {
  const ok = await confirmDialog(
    'შაბლონის წაშლა შეაჩერებს მომავალ თვეებში ხარჯების ავტომატურ დამატებას. უკვე შექმნილი ჩანაწერები უცვლელი დარჩება. წავშალო?',
    { danger: true, confirmLabel: 'წაშლა' }
  );
  if (!ok) return false;
  const copy = JSON.parse(JSON.stringify(getState().templates.find(x => x.id === tpl.id) || tpl));
  updateState(draft => {
    draft.templates = draft.templates.filter(x => x.id !== tpl.id);
    return draft;
  });
  undoToast('შაბლონი წაიშალა', () => {
    updateState(draft => { if (!draft.templates.some(x => x.id === copy.id)) draft.templates.push({ ...copy, _u: undefined }); return draft; });
    toast('დაბრუნდა ✓');
    onDone();
  });
  onDone();
  return true;
}

function openStarterDialog(fileList, onDone) {
  const form = el('form', {});
  const names = new Set(getState().templates.map(t => t.name));
  const missing = fileList.filter(t => !names.has(t.name));
  const already = fileList.length - missing.length;
  form.appendChild(el('p', { class: 'card__sub', text: `ფაილში ${fileList.length} შაბლონია${already ? `; ${already} უკვე გაქვს (იგივე სახელით) და არ გაორმაგდება` : ''}. ყველაფერი შემდეგ თავისუფლად იცვლება.` }));
  const list = el('ul', { class: 'starter-list' });
  missing.forEach(t => list.appendChild(el('li', { class: 'tabular-nums', text: `${t.name} — ${formatMoney(t.amount, t.currency, 0)}${t.cycleMonths > 1 ? ` · ${t.cycleMonths} თვეში ერთხელ` : ''}${t.firstDueDate ? ` · პირველად ${t.firstDueDate.slice(0, 7)}` : ''}${t.type === 'envelope' ? ' · 🛒 ბიუჯეტი' : ''}${t.toGeorgia ? ' · 📤' : ''} · 👤 ${PAYER_LABELS[t.account]}` })));
  form.appendChild(list);
  const startInput = el('input', { type: 'month', value: budgetMonthKey() });
  form.appendChild(el('div', { class: 'field' }, [el('label', { text: 'რომელი თვიდან დაიწყოს (სადაც ფაილში თარიღი არ წერია)' }), startInput]));
  form.appendChild(el('p', { class: 'card__sub', text: 'გადახდის დღე = 1-ლი რიცხვი, თუ ფაილში სხვა არ წერია. ტრანზაქციები შეიქმნება „📅 თვის მომზადებისას".' }));
  const actions = el('div', { class: 'btn-row' });
  actions.appendChild(el('button', { class: 'btn btn--primary', type: 'submit', text: `დამატება (${missing.length})`, ...(missing.length ? {} : { disabled: 'true' }) }));
  form.appendChild(actions);
  const { close } = openModal(form, { title: '📂 შაბლონები ფაილიდან' });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const start = /^\d{4}-\d{2}$/.test(startInput.value) ? startInput.value : budgetMonthKey();
    let added = 0;
    updateState(draft => { added = addStarterTemplates(draft, start, missing); return draft; });
    toast(`დაემატა ${added} შაბლონი ✓`);
    close();
    onDone();
  });
}

function openTemplateForm(existing, onSaved) {
  const state = getState();
  const isEdit = !!existing;
  const form = el('form', { class: 'template-form' });

  const nameField = fieldInput('სახელი', 'text', existing?.name || '');
  const categorySelect = categoryOptions(state.categories, existing?.categoryId);
  const georgiaBox = el('input', { type: 'checkbox' });
  georgiaBox.checked = !!existing?.toGeorgia;
  const georgiaField = el('label', { class: 'field checkbox-field' }, [
    georgiaBox,
    el('span', { text: '📤 საქართველოში გადასარიცხია — დეშბორდზე ცალკეც გამოჩნდება. აუცილებელია თუ არა, ზემოთ კატეგორიით ირჩევა.' })
  ]);

  const typeSelect = el('select', {}, Object.entries(TYPE_LABELS).map(([v, t]) => el('option', { value: v, text: t })));
  typeSelect.value = existing?.type || 'fixed';
  const typeHint = el('div', { class: 'card__sub' });
  const syncTypeHint = () => {
    typeHint.textContent = {
      fixed: 'ყოველთვე ერთი და იგივე თანხა — ერთი დაჭერით გადახდილად მოინიშნება.',
      variable: 'თანხა იცვლება (მაგ. დენი) — გადახდისას რეალურ თანხას ჩაწერ.',
      envelope: 'თვის ბიუჯეტი, რომელიც ნელ-ნელა იხარჯება (კვება, საწვავი). ჩაწერ ცალკეულ ხარჯს ან უბრალოდ ანგარიშზე დარჩენილ თანხას.'
    }[typeSelect.value];
  };
  typeSelect.addEventListener('change', syncTypeHint);
  syncTypeHint();

  const accountSelect = el('select', {}, Object.entries(PAYER_LABELS).map(([v, t]) => el('option', { value: v, text: v === 'shared' ? 'საერთო ანგარიში' : t })));
  accountSelect.value = existing?.account || 'shared';
  const bank = bankField(accountSelect, existing);

  const amountInput = fieldInputRaw('text', (existing?.amount ?? 0).toFixed(2).replace('.', ','));
  const currencySelect = el('select', {}, [
    el('option', { value: 'EUR', text: 'EUR' }),
    el('option', { value: 'GEL', text: 'GEL' })
  ]);
  currencySelect.value = existing?.currency || 'EUR';

  const eurPreview = el('div', { class: 'card__sub' });
  const month = state.months[getSelectedMonth()] || Object.values(state.months)[0];
  function updatePreview() {
    if (currencySelect.value === 'GEL') {
      const amt = parseAmountInput(amountInput.value);
      const rate = month ? month.exchangeRate : 3;
      eurPreview.textContent = `≈ ${formatMoney(gelToEur(amt, rate), 'EUR')} (მიმდინარე კურსით)`;
      eurPreview.hidden = false;
    } else {
      eurPreview.hidden = true;
    }
  }
  currencySelect.addEventListener('change', updatePreview);
  amountInput.addEventListener('input', updatePreview);

  const cycleSelect = el('select', {}, [
    ...CYCLE_OPTIONS.map(c => el('option', { value: c.value, text: c.label })),
    el('option', { value: 'oneTime', text: 'ერთჯერადი' })
  ]);
  cycleSelect.value = existing ? (existing.oneTime ? 'oneTime' : String(existing.cycleMonths)) : '1';

  // v24: monthly templates pick only the day-of-month (1–31) so editing the day never shifts
  // the template's start year/month forward into next year; periodic/one-time keep the full date picker.
  const baseYm = (existing?.firstDueDate && /^\d{4}-\d{2}/.test(existing.firstDueDate))
    ? existing.firstDueDate.slice(0, 7)
    : budgetMonthKey();
  const initialDay = existing?.firstDueDate ? Math.min(31, Math.max(1, Number(existing.firstDueDate.slice(8, 10)) || 1)) : 1;
  const dayInput = el('input', { type: 'number', inputmode: 'numeric', min: '1', max: '31', value: String(initialDay), class: 'tpl-day-input' });
  const dayRow = el('div', { class: 'field' }, [
    el('label', { text: 'გადახდის დღე (ყოველი თვის რიცხვი)' }),
    dayInput,
    el('div', { class: 'card__sub', text: 'ყოველ თვე ამ რიცხვში ჩამოიჭრება — ძველი გადახდილი თვეების თარიღს არ შეცვლის.' })
  ]);

  const dateInput = fieldInputRaw('date', existing?.firstDueDate || budgetMonthKey() + '-01');
  const dateRow = labeledField('გადახდის თარიღი', dateInput);

  const clampDate = (ym, d) => {
    const [y, m] = ym.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return `${ym}-${String(Math.min(last, Math.max(1, Math.round(Number(d) || 1)))).padStart(2, '0')}`;
  };
  const syncDateMode = () => {
    const isMonthly = cycleSelect.value === '1';
    dayRow.hidden = !isMonthly;
    dateRow.hidden = isMonthly;
  };
  dayInput.addEventListener('change', () => {
    const d = Math.min(31, Math.max(1, Math.round(Number(dayInput.value) || 1)));
    dayInput.value = String(d);
    dateInput.value = clampDate(baseYm, d);
  });
  dateInput.addEventListener('change', () => {
    if (dateInput.value && dateInput.value.length >= 10) dayInput.value = String(Number(dateInput.value.slice(8, 10)) || 1);
  });
  cycleSelect.addEventListener('change', syncDateMode);
  syncDateMode();


  // v20: after saving, the app ASKS whether existing entries (this month / earlier months) change too.
  const applyField = null;

  // "Also add it to this month": a new expense usually starts right now.
  const addNowBox = el('input', { type: 'checkbox' });
  const addNowMonth = el('input', { type: 'month', value: budgetMonthKey(), class: 'inline-month' });
  const alreadyIn = (k) => !!existing && !!getState().months[k]?.transactions.some(t => t.templateId === existing.id);
  addNowBox.checked = !isEdit;
  const addNowLabel = el('span', {});
  const syncAddNow = () => {
    const k = addNowMonth.value;
    addNowLabel.textContent = alreadyIn(k) ? ' — ამ თვეში უკვე არის ✓' : '';
    addNowBox.disabled = alreadyIn(k);
  };
  addNowMonth.addEventListener('change', syncAddNow);
  syncAddNow();
  const addNowField = el('label', { class: 'field checkbox-field add-now' }, [
    addNowBox,
    el('span', {}, [el('strong', { text: '📅 ამ თვეშიც დაემატოს: ' }), addNowMonth, addNowLabel,
      el('div', { class: 'card__sub', text: 'ხარჯი მაშინვე გამოჩნდება ამ თვის ტრანზაქციებში (თუნდაც ციკლით მოგვიანებით იწყებოდეს).' })])
  ]);

  form.append(
    labeledField('სახელი', nameField),
    el('div', { class: 'field-row' }, [labeledField('თანხა', amountInput), labeledField('ვალუტა', currencySelect)]),
    eurPreview,
    labeledField('კატეგორია', categorySelect),
    labeledField('ვინ იხდის (ვისი ანგარიშიდან იჭრება)', accountSelect),
    bank.field,
    labeledField('პერიოდულობა', cycleSelect),
    dayRow,
    dateRow,
    el('div', { class: 'field' }, [el('label', { text: 'ტიპი' }), typeSelect, typeHint]),
    georgiaField,
    addNowField
  );

  const actions = el('div', { class: 'btn-row' });
  if (isEdit) {
    const del = el('button', { class: 'btn btn--danger-ghost', type: 'button', text: 'წაშლა' });
    del.addEventListener('click', async () => { if (await deleteTemplate(existing, onSaved)) whenHistorySettled(() => close()); });
    const toggle = el('button', { class: 'btn btn--secondary', type: 'button', text: existing.active ? 'გამორთვა' : 'ჩართვა' });
    toggle.addEventListener('click', () => { close(); toggleTemplate(existing, onSaved); });
    actions.append(del, toggle);
  }
  const saveBtn = el('button', { class: 'btn btn--primary', type: 'submit', text: isEdit ? 'შენახვა' : 'დამატება' });
  actions.appendChild(saveBtn);
  form.appendChild(actions);

  updatePreview();

  const { close } = openModal(form, { title: isEdit ? 'შაბლონის რედაქტირება' : 'ახალი შაბლონი' });
  if (!isEdit) nameField.focus();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = nameField.value.trim();
    if (!name) { toast('შეავსე სახელი', 'error'); return; }
    const amount = parseAmountInput(amountInput.value);
    if (amount <= 0) { toast('ჩაწერე სწორი თანხა', 'error'); return; }
    const oneTime = cycleSelect.value === 'oneTime';
    const cycleMonths = oneTime ? 1 : Number(cycleSelect.value);
    const isMonthly = !oneTime && cycleMonths === 1;
    let resolvedFirstDue = dateInput.value;
    if (isMonthly) {
      const dNum = Math.round(Number(dayInput.value));
      if (!(dNum >= 1 && dNum <= 31)) { toast('ჩაწერე რიცხვი 1-დან 31-მდე', 'error'); return; }
      resolvedFirstDue = clampDate(baseYm, dNum);
    } else if (!resolvedFirstDue) {
      toast('აირჩიე თარიღი', 'error');
      return;
    }

    let addedTo = null;
    let changedFields = [];
    const addKey = /^\d{4}-\d{2}$/.test(addNowMonth.value) ? addNowMonth.value : budgetMonthKey();
    updateState(draft => {
      let savedId = existing?.id;
      if (isEdit) {
        const t = draft.templates.find(x => x.id === existing.id);
        const was = { ...t };
        Object.assign(t, {
          name, categoryId: categorySelect.value, type: typeSelect.value,
          amount, currency: currencySelect.value, cycleMonths,
          firstDueDate: resolvedFirstDue, owner: accountSelect.value, account: accountSelect.value, toGeorgia: georgiaBox.checked, oneTime
        });
        bank.apply(t, draft);
        changedFields = ['bank', 'name', 'categoryId', 'type', 'amount', 'currency', 'account', 'toGeorgia', 'firstDueDate'].filter(k => was[k] !== t[k]);
      } else {
        savedId = uid('tpl');
        draft.templates.push({
          id: savedId, name, categoryId: categorySelect.value, type: typeSelect.value,
          amount, currency: currencySelect.value, cycleMonths,
          firstDueDate: resolvedFirstDue, owner: accountSelect.value, account: accountSelect.value, toGeorgia: georgiaBox.checked, active: true, oneTime
        });
        bank.apply(draft.templates[draft.templates.length - 1], draft);
      }
      if (addNowBox.checked && !addNowBox.disabled && addTemplateToMonth(draft, savedId, addKey)) addedTo = addKey;
      return draft;
    });
    toast([
      'შენახულია ✓',
      addedTo ? `დაემატა ${monthLabel(addedTo)}-ში` : ''
    ].filter(Boolean).join(' — '));
    close();
    onSaved();
    if (isEdit && changedFields.length) offerApplyToEntries(existing.id, changedFields, onSaved);
  });
}

/**
 * v20: a template was changed — should the entries already made from it change too?
 * "ამ თვიდან" = this budget month and later; "ყველა თვეში" = also earlier months. Paid entries
 * keep what was really paid (only the plan, name, category… change).
 */
function offerApplyToEntries(tplId, fields, onDone) {
  const state = getState();
  const cur = budgetMonthKey();
  const linked = Object.keys(state.months).flatMap(k => state.months[k].transactions.filter(t => t.templateId === tplId).map(t => ({ k, t })));
  if (!linked.length) return;
  const later = linked.filter(x => x.k >= cur).length;
  const body = el('div', {});
  body.appendChild(el('p', { text: `შაბლონი შეიცვალა. უკვე შექმნილ ჩანაწერებშიც შევიტანო? (ამ თვიდან: ${later}, სულ: ${linked.length})` }));
  body.appendChild(el('p', { class: 'card__sub', text: 'გადახდილ ჩანაწერებს გადახდილი თანხა უცვლელი რჩება — იცვლება გეგმა, სახელი, კატეგორია, ვინ იხდის.' }));
  const row = el('div', { class: 'btn-col' });
  body.appendChild(row);
  const { close } = openModal(body, { title: '🔁 შაბლონის ცვლილება' });
  [['none', 'მხოლოდ შემდეგ თვეებში'], ['forward', `ამ თვიდან (${later})`], ['all', `ყველა თვეში, წინებშიც (${linked.length})`]].forEach(([id, label]) => {
    if (id === 'forward' && !later) return;
    const b = el('button', { type: 'button', class: `btn ${id === 'none' ? 'btn--ghost' : 'btn--secondary'}`, 'data-apply': id, text: label });
    b.addEventListener('click', () => {
      close();
      if (id === 'none') return;
      let n = 0;
      updateState(d => {
        const tp = d.templates.find(x => x.id === tplId);
        if (!tp) return d;
        Object.keys(d.months).filter(k => id === 'all' || k >= cur).forEach(k => {
          d.months[k].transactions.filter(t => t.templateId === tplId).forEach(t => {
            if (fields.includes('name')) t.name = tp.name;
            if (fields.includes('categoryId')) t.categoryId = tp.categoryId;
            if (fields.includes('account')) { t.account = tp.account; t.owner = tp.account; }
            if (fields.includes('bank')) { if (tp.bank) t.bank = tp.bank; else delete t.bank; }
            if (fields.includes('toGeorgia')) t.toGeorgia = !!tp.toGeorgia;
            if (fields.includes('currency') && !t.paid) t.currency = tp.currency;
            if (fields.includes('amount')) t.amountPlanned = tp.amount;
            if (fields.includes('firstDueDate') && !t.paid && t.dueDate && tp.firstDueDate) {
              const [yy, mm] = k.split('-').map(Number);
              const lastD = new Date(yy, mm, 0).getDate();
              const newDay = Math.min(lastD, Math.max(1, Number(tp.firstDueDate.slice(8, 10)) || 1));
              t.dueDate = `${k}-${String(newDay).padStart(2, '0')}`;
            }
            if (fields.includes('type') && tp.type === 'envelope' && t.kind !== 'envelope' && !t.paid) { t.kind = 'envelope'; t.spends = t.spends || []; }
            n += 1;
          });
        });
        return d;
      });
      toast(`განახლდა ${n} ჩანაწერი ✓`);
      onDone();
    });
    row.appendChild(b);
  });
}

function fieldInput(label, type, value) {
  return el('input', { type, value });
}
function fieldInputRaw(type, value) {
  return el('input', { type, value });
}
function labeledField(label, inputEl) {
  return el('div', { class: 'field' }, [el('label', { text: label }), inputEl]);
}
