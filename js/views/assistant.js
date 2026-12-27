// views/assistant.js — the assistant (v23, v27): a full chat that fills the screen.
// Conversations stay on this device (localStorage, never synced/exported). Nothing is sent and
// nothing is suggested until the user writes. Reads run at once; changes come as a proposal with
// the exact old → new values (aiTools.previewCalls) and are written only after ✓ (or "კი") — one
// step for "↩". Below the chat: the model and key, and the foldable "🩺 შემოწმება" diagnostics.

import { getState, updateState, budgetMonthKey } from '../state.js';
import { getSelectedMonth, monthLabelFull } from '../monthNav.js';
import { renderMonthNav } from '../components.js';
import { el, toast, undoToast, confirmDialog, infoTip, openModal } from '../ui.js';
import { runDiagnostics, diagnosticsText } from '../diagnostics.js';
import { lastStep } from '../history.js';
import { undo } from '../undo.js';
import { richText } from '../richtext.js';
import { PROVIDERS, GEMINI_QUICK_MODELS, getAiConfig, setAiConfig, activeProvider, adapterFor, callModel, listModels, SYSTEM_PROMPT } from '../ai.js';
import { Aliases, TOOL_DEFS, READ_TOOLS, NOTE_TOOL, isWriteTool, runRead, readLabel, snapshotText, contextUpdate, applyCall, previewCalls, describeApplied } from '../aiTools.js';

const MAX_ROUNDS = 8;            // model turns per message (reading data in between)
const TRIM_AT = 110000;          // characters of conversation before old turns are folded away
const KEEP_AFTER_TRIM = 45000;

const THREADS_STORE = 'familyBudget.aiThreads.v1';
const LEGACY_SESSION_STORE = 'familyBudget.aiChat.v1';
const MAX_THREADS = 25;
const MAX_STORE_BYTES = 600000;

/** Typed instead of a tap on ✓ / ✕ — answered on the phone, without asking the model. */
const YES = /^(კი|ჰო|ხო|დიახ|კარგი|კაი|ოკ|ოკეი|ok|okay|yes|ადასტურებ|ვადასტურებ|დადასტურება|შეასრულე|გააკეთე|შეინახე|ჩაწერე)([ ,]+(კი|შეასრულე|გააკეთე|შეინახე|ჩაწერე|ვადასტურებ|მადლობა))?[.! ✓👍]*$|^[✓✅👍]+$/iu;
const NO = /^(არა|არ მინდა|გააუქმე|no|cancel)[.! ]*$|^[✕❌👎]+$/iu;

function newThread(monthKey = '') {
  const now = new Date().toISOString();
  return {
    id: `th_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: '',
    createdAt: now,
    updatedAt: now,
    monthKey: monthKey || '',
    model: '',
    who: '',
    conv: { messages: [] },
    view: [],
    pending: [],
    lastCtx: '',
    aliases: null,
    usage: { input: 0, cached: 0, output: 0 }
  };
}

function hydrateThread(raw) {
  const base = newThread(raw && raw.monthKey);
  if (!raw || typeof raw !== 'object') return base;
  base.id = String(raw.id || base.id);
  base.title = String(raw.title || '');
  base.createdAt = String(raw.createdAt || base.createdAt);
  base.updatedAt = String(raw.updatedAt || base.updatedAt);
  base.monthKey = String(raw.monthKey || '');
  base.model = String(raw.model || '');
  base.who = String(raw.who || '');
  base.conv = raw.conv && Array.isArray(raw.conv.messages) ? raw.conv : { messages: [] };
  base.view = Array.isArray(raw.view) ? raw.view : [];
  base.pending = Array.isArray(raw.pending) ? raw.pending : [];
  base.lastCtx = String(raw.lastCtx || '');
  base.aliases = raw.aliases || null;
  if (raw.usage) base.usage = { input: raw.usage.input || 0, cached: raw.usage.cached || 0, output: raw.usage.output || 0 };
  return base;
}

function hasMessages(t) {
  return !!(t && Array.isArray(t.view) && t.view.some(v => v.who === 'user' || v.who === 'ai' || v.type === 'proposal'));
}

function loadThreadStore() {
  const fresh = () => {
    const t = newThread();
    return { activeId: t.id, threads: [t] };
  };
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(THREADS_STORE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.threads) && parsed.threads.length) {
          const threads = parsed.threads.map(hydrateThread);
          const activeId = threads.some(t => t.id === parsed.activeId) ? parsed.activeId : threads[0].id;
          return { activeId, threads };
        }
      }
    }
  } catch { /* ignore */ }
  // One-time import from v21/v22 sessionStorage if present
  try {
    if (typeof sessionStorage !== 'undefined') {
      const legacy = sessionStorage.getItem(LEGACY_SESSION_STORE);
      if (legacy) {
        const t = hydrateThread(JSON.parse(legacy));
        const firstUser = t.view.find(v => v.who === 'user');
        if (firstUser) t.title = String(firstUser.text || '').replace(/\s+/g, ' ').trim().slice(0, 48);
        return { activeId: t.id, threads: [t] };
      }
    }
  } catch { /* ignore */ }
  return fresh();
}

const store = loadThreadStore();
let busy = false;
let stopper = null;          // AbortController of the answer being written
let draftText = '';          // what is typed but not sent, kept while the page is redrawn
let refresh = () => {};      // draws the page that is open now (an answer may arrive after leaving and coming back)
const aliasMap = new Map();  // threadId -> Aliases

/** Short ids of a conversation; saved with it, so "t5" means the same entry after a restart. */
function aliasesFor(t) {
  if (!aliasMap.has(t.id)) {
    // conversations from before v27 have no saved ids: new numbers, so an old one can not hit the wrong entry
    aliasMap.set(t.id, Aliases.from(t.aliases, t.aliases || !t.conv.messages.length ? 0 : 500));
    if (!t.aliases) t.lastCtx = '';
  }
  return aliasMap.get(t.id);
}

function activeThread() {
  let t = store.threads.find(x => x.id === store.activeId);
  if (!t) {
    t = newThread();
    store.threads.unshift(t);
    store.activeId = t.id;
  }
  return t;
}

function savedThreads() {
  return store.threads
    .filter(hasMessages)
    .slice()
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function saveThreadStore() {
  try {
    if (typeof localStorage === 'undefined') return;
    store.threads.forEach(t => { if (aliasMap.has(t.id)) t.aliases = aliasMap.get(t.id).dump(); });
    // Keep active thread + up to MAX_THREADS non-empty threads (newest first)
    const active = activeThread();
    const others = store.threads.filter(t => t.id !== active.id && hasMessages(t))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .slice(0, MAX_THREADS - 1);
    store.threads = [active, ...others];
    let list = store.threads.slice();
    let payload = JSON.stringify({ activeId: store.activeId, threads: list });
    while (payload.length > MAX_STORE_BYTES && list.length > 1) {
      list.pop();
      payload = JSON.stringify({ activeId: store.activeId, threads: list });
    }
    store.threads = list;
    localStorage.setItem(THREADS_STORE, payload);
  } catch { /* storage quota / private mode */ }
}

function startNewThread(monthKey, note = '') {
  const cur = activeThread();
  if (!hasMessages(cur) && !note) {
    cur.monthKey = monthKey || cur.monthKey;
    return { created: false, thread: cur };
  }
  const t = newThread(monthKey);
  if (note) t.view.push({ who: 'sys', text: note });
  store.threads.unshift(t);
  store.activeId = t.id;
  saveThreadStore();
  return { created: true, thread: t };
}

function shortModelName(id) {
  const q = GEMINI_QUICK_MODELS.find(m => m.id === id);
  if (q) return q.label;
  return id || '';
}

function fmtThreadTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('ka-GE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch { return ''; }
}

function addNote(title, detail) {
  updateState(d => {
    const list = Array.isArray(d.settings.aiNotes) ? d.settings.aiNotes.slice() : [];
    list.push({ id: `n_${Date.now().toString(36)}`, at: new Date().toISOString(), title: String(title).slice(0, 120), detail: String(detail).slice(0, 2000) });
    d.settings.aiNotes = list.slice(-50);
    return d;
  });
}

/** Conversation and check texts are data, not app wording: no renaming, not in the text list. */
function plain(tag, cls, text) {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}

const fmtK = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')}k` : String(n));

export function renderAssistant(root) {
  const container = el('div', { class: 'ai-view' });
  root.appendChild(container);
  container.appendChild(renderMonthNav(() => { drawThreadBar(); drawChecks(); }));

  // ---- model, speed and key: one folded line below the chat; above it and open while there is no key ----
  const keyCard = el('details', { class: 'card ai-setup' });
  keyCard.open = !activeProvider().key;
  let modelList = [];
  function placeKeyCard() {
    const above = !activeProvider().key;
    if (above) { if (chatCard.previousSibling !== keyCard) container.insertBefore(keyCard, chatCard); }
    else if (chatCard.nextSibling !== keyCard) container.insertBefore(keyCard, chatCard.nextSibling);
  }

  function drawKey() {
    keyCard.innerHTML = '';
    const cfg = getAiConfig();
    const p = activeProvider();
    const tip = infoTip('მიწერე ჩვეულებრივად, მაგ.: „კვებაში 35 € დავხარჯე“, „დანაზოგიდან 100 € დავხარჯე მანქანაზე“ ან „ამ თვეში რაზე დავხარჯეთ ყველაზე მეტი?“. AI გთავაზობს ცვლილებებს — შენ მონიშნავ და დაადასტურებ. თავისით არაფერს ცვლის.');

    keyCard.appendChild(el('summary', {}, [
      el('span', { class: 'card__title', text: '🤖 AI ასისტენტი' }),
      plain('span', 'ai-setup__model', p.key ? (shortModelName(p.model) || p.label) : '')
    ]));
    const body = el('div', { class: 'ai-setup__body' });
    keyCard.appendChild(body);
    const headChildren = [];
    if (cfg.provider === 'gemini') {
      const effortPills = el('div', { class: 'segmented ai-effort-pills', role: 'group', 'aria-label': 'სიჩქარე' }, [
        ['low', '⚡ სწრაფი'],
        ['medium', '🧠 ღრმა']
      ].map(([val, lbl]) => {
        const b = el('button', { type: 'button', class: 'segmented__btn', 'aria-pressed': String(cfg.effort === val), 'data-effort': val, text: lbl });
        b.addEventListener('click', () => {
          if (cfg.effort === val) return;
          setAiConfig({ effort: val });
          toast(val === 'low' ? 'რეჟიმი: ⚡ სწრაფი ✓' : 'რეჟიმი: 🧠 ღრმა ფიქრი ✓');
          drawKey();
        });
        return b;
      }));
      headChildren.push(effortPills);
    }
    headChildren.push(tip.btn);
    body.appendChild(el('div', { class: 'ai-card__head' }, headChildren));
    body.appendChild(tip.box);

    // v22/v23: 1-tap Gemini model grid
    if (cfg.provider === 'gemini') {
      const grid = el('div', { class: 'ai-model-grid', 'data-noedit': '' }, GEMINI_QUICK_MODELS.map(m => {
        const active = p.model === m.id;
        const btn = el('button', {
          type: 'button',
          class: 'ai-model-chip',
          'aria-pressed': String(active),
          'data-model': m.id
        }, [
          plain('span', 'ai-model-chip__name', m.label),
          plain('span', 'ai-model-chip__sub', m.sub)
        ]);
        btn.addEventListener('click', () => {
          if (p.model === m.id) return;
          setAiConfig({ models: { gemini: m.id } });
          toast(`მოდელი: ${m.label} ✓`);
          drawKey();
          drawThreadBar();
        });
        return btn;
      }));
      body.appendChild(el('div', { class: 'ai-quick' }, [grid]));
    }

    const providerSel = el('select', { 'aria-label': 'AI სერვისი' }, Object.entries(PROVIDERS).map(([id, pr]) => el('option', { value: id, text: pr.label })));
    providerSel.value = cfg.provider;
    providerSel.addEventListener('change', () => { setAiConfig({ provider: providerSel.value }); modelList = []; drawKey(); placeKeyCard(); drawThreadBar(); });

    const keyIn = el('input', { type: 'password', autocomplete: 'off', placeholder: p.key ? '•••••••• (ჩაწერილია — ახალი ჩაანაცვლებს)' : p.keyHint, 'aria-label': 'API გასაღები' });
    const saveKey = el('button', { type: 'button', class: 'btn btn--primary btn--sm', text: 'შენახვა' });
    saveKey.addEventListener('click', () => {
      if (!keyIn.value.trim()) return;
      setAiConfig({ keys: { [cfg.provider]: keyIn.value.trim() } });
      toast('გასაღები შენახულია ამ მოწყობილობაზე ✓');
      drawKey();
      placeKeyCard();
      drawThreadBar();
    });
    const removeKey = el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: 'გასაღების წაშლა' });
    removeKey.addEventListener('click', async () => {
      if (await confirmDialog('წავშალო ამ სერვისის API გასაღები ამ მოწყობილობიდან?')) { setAiConfig({ keys: { [cfg.provider]: '' } }); drawKey(); placeKeyCard(); }
    });

    const listId = 'ai-model-list';
    const modelIn = el('input', { type: 'text', value: p.model, list: listId, placeholder: 'მოდელის სახელი', 'aria-label': 'მოდელი', autocomplete: 'off' });
    modelIn.addEventListener('change', () => { setAiConfig({ models: { [cfg.provider]: modelIn.value.trim() } }); toast('მოდელი შენახულია ✓'); drawKey(); });
    const datalist = el('datalist', { id: listId }, modelList.map(m => el('option', { value: m })));
    const listBtn = el('button', { type: 'button', class: 'btn btn--secondary btn--sm', text: '📋 მოდელების სია (კავშირის შემოწმება)' });
    const status = el('div', { class: 'card__sub ai-status' });
    listBtn.addEventListener('click', async () => {
      listBtn.disabled = true;
      status.textContent = '⏳ ვამოწმებ…';
      try {
        modelList = await listModels();
        status.textContent = `✓ კავშირი მუშაობს — ${modelList.length} მოდელი. აირჩიე ველში „მოდელი".`;
        datalist.innerHTML = '';
        modelList.forEach(m => datalist.appendChild(el('option', { value: m })));
      } catch (e) { status.textContent = `⚠️ ${e.message}`; }
      listBtn.disabled = false;
    });

    const baseIn = cfg.provider === 'custom' ? el('input', { type: 'url', value: p.base, placeholder: 'https://…/v1', 'aria-label': 'სერვისის მისამართი' }) : null;
    if (baseIn) baseIn.addEventListener('change', () => { setAiConfig({ bases: { custom: baseIn.value.trim() } }); toast('მისამართი შენახულია ✓'); });

    const effortSel = el('select', { 'aria-label': 'ფიქრის სიღრმე' }, [
      el('option', { value: 'low', text: '⚡ ეკონომიური — ნაკლები ტოკენი (საკმარისია ჩვეულებრივ)' }),
      el('option', { value: 'medium', text: '🧠 უფრო ღრმა ფიქრი — რთული კითხვებისთვის' })
    ]);
    effortSel.value = cfg.effort;
    effortSel.addEventListener('change', () => { setAiConfig({ effort: effortSel.value }); toast('შენახულია ✓'); drawKey(); });

    const details = el('details', { class: 'help-details ai-connect', ...(p.key ? {} : { open: '' }) }, [
      el('summary', { text: p.key ? `🔌 ${PROVIDERS[cfg.provider].label} · ${p.model || 'მოდელი არ არის არჩეული'} (გასაღები / შეცვლა)` : '🔌 აირჩიე AI და ჩაწერე მისი გასაღები' }),
      el('div', { class: 'field' }, [el('label', { text: 'AI სერვისი' }), providerSel]),
      el('div', { class: 'field' }, [
        el('label', { text: 'API გასაღები' }),
        el('div', { class: 'ai-key-row' }, [keyIn, saveKey, p.key ? removeKey : null]),
        p.keyUrl ? el('div', { class: 'card__sub' }, ['გასაღების შექმნა: ', el('a', { href: p.keyUrl, target: '_blank', rel: 'noopener', text: p.keyUrl.replace(/^https:\/\//, '') }), ' (ფასიანია მოხმარების მიხედვით; Gemini-ს აქვს უფასო ლიმიტიც)']) : null
      ]),
      baseIn ? el('div', { class: 'field' }, [el('label', { text: 'სერვისის მისამართი (OpenAI-თავსებადი, …/v1)' }), baseIn]) : null,
      el('div', { class: 'field' }, [el('label', { text: 'მოდელი' }), modelIn, datalist]),
      el('div', { class: 'btn-row' }, [listBtn]),
      status,
      el('div', { class: 'field' }, [el('label', { text: 'ფიქრის სიღრმე' }), effortSel]),
      el('p', { class: 'card__sub', text: 'გასაღებები და ჩათის ისტორია ინახება მხოლოდ ამ მოწყობილობაზე — ბექაფებში და სინქრონიზაციაში არ გადადის.' })
    ]);
    body.appendChild(details);
  }

  // ---- full-height chat card with thread bar, history modal & comfortable composer ----
  const chatCard = el('div', { class: 'card ai-chat-card' });
  const threadBar = el('div', { class: 'ai-thread-bar' });
  const log = el('div', { class: 'ai-chat', 'aria-live': 'polite' });
  const box = el('textarea', {
    class: 'ai-composer__input',
    placeholder: 'მიწერე AI-ს… მაგ.: კვებაში 35 € დავხარჯე',
    'aria-label': 'შეტყობინება AI-ს',
    rows: '3'
  });
  box.value = draftText;
  const send = el('button', { type: 'button', class: 'btn btn--primary btn--sm ai-composer__send', text: 'გაგზავნა' });
  // which model answers, for which month — a tap opens the model settings
  const composerMeta = plain('button', 'ai-composer__meta', '');
  composerMeta.type = 'button';
  composerMeta.addEventListener('click', () => { keyCard.open = !keyCard.open; if (keyCard.open) keyCard.scrollIntoView({ block: 'start', behavior: 'smooth' }); });

  function autoSizeBox() {
    box.style.height = 'auto';
    // grows with the text, up to a third of the free screen — the rest stays for the conversation
    const most = Math.max(120, Math.round((window.innerHeight || 700) * 0.32));
    box.style.height = `${Math.min(most, Math.max(84, box.scrollHeight || 84))}px`;
  }
  box.addEventListener('input', () => { draftText = box.value; autoSizeBox(); });

  chatCard.append(
    threadBar,
    log,
    el('div', { class: 'ai-input ai-composer' }, [
      box,
      el('div', { class: 'ai-composer__bar' }, [composerMeta, send])
    ])
  );
  container.appendChild(chatCard);
  placeKeyCard();

  function openHistoryModal() {
    const wrap = el('div', { class: 'ai-history-modal' });
    let closeModal = () => {};

    function renderList() {
      wrap.innerHTML = '';
      const cur = activeThread();
      const saved = savedThreads();
      if (!saved.length) {
        wrap.appendChild(el('p', { class: 'card__sub', text: 'შენახული ძველი საუბრები ჯერ არ არის — პირველი შეტყობინების გაგზავნისთანავე საუბარი აქ გამოჩნდება.' }));
      } else {
        const list = el('div', { class: 'ai-thread-list' });
        saved.forEach(item => {
          const isActive = item.id === cur.id;
          const msgCount = item.view.filter(v => v.who === 'user' || v.who === 'ai').length;
          const metaParts = [fmtThreadTime(item.updatedAt)];
          if (item.monthKey) metaParts.push(monthLabelFull(item.monthKey));
          metaParts.push(`${msgCount} შეტყ.`);
          if (item.model) metaParts.push(shortModelName(item.model));

          const rowMain = el('button', { type: 'button', class: 'ai-thread-item__main' }, [
            el('div', { class: 'ai-thread-item__top' }, [
              plain('span', 'ai-thread-item__title', item.title || 'საუბარი'),
              isActive ? el('span', { class: 'chip chip--ok ai-thread-item__badge', text: 'აქტიური' }) : null
            ]),
            plain('div', 'ai-thread-item__meta', metaParts.filter(Boolean).join(' · '))
          ]);
          rowMain.addEventListener('click', () => {
            if (busy) { toast('⏳ AI ფიქრობს…'); return; }
            store.activeId = item.id;
            saveThreadStore();
            closeModal();
            drawThreadBar();
            drawLog();
            toast(`გაიხსნა: ${(item.title || 'საუბარი').slice(0, 28)}`);
          });

          const delBtn = el('button', { type: 'button', class: 'icon-btn icon-btn--sm', 'aria-label': 'საუბრის წაშლა', title: 'წაშლა', text: '🗑' });
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (busy) { toast('⏳ AI ფიქრობს…'); return; }
            store.threads = store.threads.filter(x => x.id !== item.id);
            aliasMap.delete(item.id);
            if (store.activeId === item.id) {
              const next = savedThreads()[0] || newThread(getSelectedMonth());
              if (!store.threads.includes(next)) store.threads.unshift(next);
              store.activeId = next.id;
            }
            saveThreadStore();
            drawThreadBar();
            drawLog();
            renderList();
            toast('საუბარი წაიშალა');
          });

          list.appendChild(el('div', { class: `ai-thread-item${isActive ? ' ai-thread-item--active' : ''}` }, [rowMain, delBtn]));
        });
        wrap.appendChild(list);
      }

      const newBtn = el('button', { type: 'button', class: 'btn btn--primary btn--sm', text: '＋ ახალი საუბარი' });
      newBtn.addEventListener('click', () => {
        if (busy) { toast('⏳ AI ფიქრობს…'); return; }
        const res = startNewThread(getSelectedMonth());
        closeModal();
        drawThreadBar();
        drawLog();
        toast(res.created ? 'დაიწყო ახალი საუბარი ✓' : 'უკვე ახალ საუბარში ხარ ✓');
        box.focus();
      });
      const actions = [newBtn];
      if (saved.length > 1) {
        const clearAll = el('button', { type: 'button', class: 'btn btn--ghost btn--sm text-danger', text: '🧹 ყველას წაშლა' });
        clearAll.addEventListener('click', async () => {
          if (busy) { toast('⏳ AI ფიქრობს…'); return; }
          if (!await confirmDialog('წავშალო ყველა შენახული საუბარი ამ მოწყობილობიდან?', { danger: true, confirmLabel: 'წაშლა' })) return;
          const t = newThread(getSelectedMonth());
          store.threads = [t];
          store.activeId = t.id;
          aliasMap.clear();
          saveThreadStore();
          closeModal();
          drawThreadBar();
          drawLog();
          toast('ისტორია გასუფთავდა ✓');
        });
        actions.push(clearAll);
      }
      wrap.appendChild(el('div', { class: 'btn-row', style: 'margin-top:12px' }, actions));
    }

    renderList();
    const modal = openModal(wrap, { title: '💬 ძველი საუბრები' });
    closeModal = modal.close;
  }

  function drawThreadBar() {
    threadBar.innerHTML = '';
    const t = activeThread();
    const isFresh = !hasMessages(t);
    const savedCount = savedThreads().length;
    const msgCount = t.view.filter(v => v.who === 'user' || v.who === 'ai').length;
    const monthText = monthLabelFull(getSelectedMonth()); // the month sent along with the next message

    const info = el('div', { class: 'ai-thread-bar__info' }, [
      el('div', { class: 'ai-thread-bar__title-row' }, [
        el('span', { class: `ai-thread-dot ${isFresh ? 'ai-thread-dot--new' : 'ai-thread-dot--active'}`, 'aria-hidden': 'true' }),
        plain('span', 'ai-thread-bar__title', isFresh ? 'ახალი საუბარი' : (t.title || 'მიმდინარე საუბარი'))
      ]),
      plain('div', 'ai-thread-bar__sub', isFresh
        ? `${monthText} · ცარიელი სრედი`
        : `${monthText} · ${msgCount} შეტყ. · ${fmtThreadTime(t.updatedAt)}`)
    ]);

    const historyBtn = el('button', {
      type: 'button',
      class: 'btn btn--secondary btn--sm ai-thread-bar__btn',
      'data-ai-action': 'history',
      text: savedCount ? `☰ ისტორია (${savedCount})` : '☰ ისტორია'
    });
    historyBtn.addEventListener('click', openHistoryModal);

    const newBtn = el('button', {
      type: 'button',
      class: 'btn btn--secondary btn--sm ai-thread-bar__btn',
      'data-ai-action': 'new',
      text: '＋ ახალი'
    });
    newBtn.addEventListener('click', () => {
      if (busy) return;
      const res = startNewThread(getSelectedMonth());
      drawThreadBar();
      drawLog();
      toast(res.created ? 'დაიწყო ახალი საუბარი ✓' : 'უკვე ახალ საუბარში ხარ ✓');
      box.focus();
    });

    threadBar.append(info, el('div', { class: 'ai-thread-bar__actions' }, [historyBtn, newBtn]));
    const ap = activeProvider();
    composerMeta.textContent = `${shortModelName(ap.model) || ap.label} · ${monthText}`;
  }

  function drawLog() {
    const t = activeThread();
    log.innerHTML = '';
    let answer = null; // the newest answer and what belongs to it
    t.view.forEach(item => {
      if (item.type === 'proposal') { log.appendChild(proposalNode(t, item)); return; }
      const box1 = plain('div', `ai-msg ai-msg--${item.who}`, item.who === 'ai' ? '' : item.text);
      if (item.who === 'ai') { box1.appendChild(richText(item.text)); if (!answer) answer = box1; }
      if (item.who === 'user') answer = null;
      if (item.retry) box1.appendChild(retryButton(t, item));
      log.appendChild(box1);
    });
    if (busy) log.appendChild(el('div', { class: 'ai-msg ai-msg--sys ai-msg--busy', text: '⏳ AI ფიქრობს…' }));
    const u = t.usage;
    if (u.input || u.output) log.appendChild(el('div', { class: 'card__sub ai-usage', text: `ამ საუბარში ≈ ${fmtK(u.input)} შემავალი ტოკენი (${fmtK(u.cached)} ქეშიდან) · ${fmtK(u.output)} გამავალი` }));
    send.textContent = busy ? '⏹' : 'გაგზავნა';
    send.setAttribute('aria-label', busy ? 'შეჩერება' : 'გაგზავნა');
    // the end of the conversation — but a long answer is shown from its beginning
    log.scrollTop = log.scrollHeight;
    if (answer && !busy) {
      const top = answer.offsetTop - log.offsetTop - 8;
      if (top < log.scrollTop) log.scrollTop = top;
    }
  }

  function retryButton(t, item) {
    const b = el('button', { type: 'button', class: 'btn btn--secondary btn--sm ai-retry', text: '↻ ხელახლა' });
    b.addEventListener('click', () => {
      if (busy) return;
      const i = t.view.indexOf(item);
      const mine = i > 0 && t.view[i - 1].who === 'user' ? 2 : 1; // the question is asked again, not written twice
      t.view.splice(i - mine + 1, mine);
      sendMessage(item.retry);
    });
    return b;
  }

  /** One change in plain words: what, and "old → new" under it. */
  function changeNode(it) {
    return el('div', { class: 'ai-change' }, [
      plain('div', 'ai-change__title', `${it.icon} ${it.title}`),
      ...(it.lines || []).map(l => plain('div', 'ai-change__line', l))
    ]);
  }

  function proposalNode(t, item) {
    const wrap = el('div', { class: `ai-proposal${item.done ? ' ai-proposal--done' : ''}` });
    wrap.appendChild(el('div', { class: 'ai-proposal__head', text: item.done ? item.done : `შემოთავაზებული ცვლილებები (${monthLabelFull(item.key)}):` }));
    const single = item.calls.length === 1;
    item.calls.forEach(c => {
      const items = c.items && c.items.length ? c.items : [{ icon: '', title: c.label + (c.result && !c.items ? `\n→ ${c.result}` : ''), lines: [] }];
      const list = el('div', { class: 'ai-proposal__items' }, items.slice(0, 6).map(changeNode));
      if (items.length > 6) {
        list.appendChild(el('details', { class: 'ai-proposal__more' }, [
          el('summary', { text: `▼ კიდევ ${items.length - 6}` }), ...items.slice(6).map(changeNode)
        ]));
      }
      if (c.failed) list.appendChild(plain('div', 'ai-change__line text-danger', `⚠️ ${c.failed}`));
      const skipped = item.done && (c.checked === false || !c.ok);
      const cls = `ai-proposal__row${skipped ? ' ai-proposal__row--off' : ''}`;
      if (single || item.done) { wrap.appendChild(el('div', { class: cls }, [list])); return; }
      const cb = el('input', { type: 'checkbox', 'aria-label': items[0].title });
      cb.checked = c.checked !== false && c.ok;
      cb.disabled = !c.ok;
      cb.addEventListener('change', () => { c.checked = cb.checked; });
      wrap.appendChild(el('label', { class: cls }, [cb, list]));
    });
    if (!item.done) {
      const ok = el('button', { type: 'button', class: 'btn btn--primary btn--sm', text: '✓ შესრულება' });
      const no = el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: '✕ არა' });
      ok.addEventListener('click', () => applyProposal(t, item, true));
      no.addEventListener('click', () => applyProposal(t, item, false));
      wrap.appendChild(el('div', { class: 'btn-row' }, [ok, no]));
    }
    return wrap;
  }

  const resultOf = (c, content, error = false) => ({ id: c.id, gid: c.gid || null, name: c.name, content, ...(error ? { error: true } : {}) });

  function applyProposal(t, item, yes) {
    if (item.done) return;
    const A = aliasesFor(t);
    const results = [];
    const chosen = yes ? item.calls.filter(c => c.checked !== false && c.ok) : [];
    if (chosen.length) {
      let done = 0;
      const stepBefore = lastStep();
      let cancelled = false;
      updateState(d => {
        item.calls.forEach(c => {
          if (!chosen.includes(c)) { results.push(resultOf(c, c.ok ? 'not done: the user did not tick it' : `not done: ${c.label}`, !c.ok)); return; }
          // each change on its own copy: one that fails half-way leaves nothing behind
          const next = JSON.parse(JSON.stringify(d));
          try {
            const label = applyCall(next, item.key, c, A);
            c.items = describeApplied(d, next, item.key); // what really happened
            Object.keys(d).forEach(k => { delete d[k]; });
            Object.assign(d, next);
            done += 1;
            results.push(resultOf(c, `done: ${label}`));
          } catch (e) { c.failed = e.message; results.push(resultOf(c, `error: ${e.message}`, true)); }
        });
        const closed = Object.entries(getState().months).filter(([key, prev]) => {
          if (!prev.closedAt || !d.months[key]) return false;
          const was = new Map(prev.transactions.map(x=>[x.id,x]));
          return d.months[key].transactions.some(x=>!was.has(x.id) || (x.spends?.length || 0) > (was.get(x.id).spends?.length || 0));
        });
        if (closed.length && !window.confirm('დახურულ თვეში ემატება ხარჯი · '+closed.map(([k])=>monthLabelFull(k)).join(', ')+'. გაგრძელება?')) {
          cancelled = true;
          return JSON.parse(JSON.stringify(getState()));
        }
        return d;
      });
      if (cancelled) return;
      item.done = `✓ შესრულდა ${done} ცვლილება`;
      const step = lastStep();
      if (step && step !== stepBefore) {
        undoToast('AI-ს ცვლილებები შესრულდა', () => {
          if (lastStep() === step) undo(); else toast('მას შემდეგ სხვა რამეც შეიცვალა — გამოიყენე ღილაკი ↩');
        });
      }
    } else {
      item.calls.forEach(c => results.push(resultOf(c, 'not done: the user declined')));
      item.done = '✕ უარყოფილია';
    }
    t.pending = t.pending.filter(p => !results.some(r => r.id === p.id)).concat(results);
    t.updatedAt = new Date().toISOString();
    saveThreadStore();
    drawThreadBar();
    drawLog();
    drawChecks();
  }

  /** Folds old turns away once the conversation gets long (fewer tokens per request). */
  function trimIfLong(t, A) {
    const msgs = t.conv.messages;
    if (JSON.stringify(msgs).length < TRIM_AT) return;
    for (let i = 1; i < msgs.length; i++) {
      if (A.isTurnStart(msgs[i]) && JSON.stringify(msgs.slice(i)).length < KEEP_AFTER_TRIM) {
        t.conv.messages = A.stripThinking ? A.stripThinking(msgs.slice(i)) : msgs.slice(i);
        t.lastCtx = '';
        t.view.push({ who: 'sys', text: 'საუბრის ძველი ნაწილი დაიკეცა (ტოკენების დასაზოგად).' });
        return;
      }
    }
  }

  async function sendMessage(again = null) {
    const text = (typeof again === 'string' ? again : box.value).trim();
    if (!text || busy) return;
    const clearBox = () => { if (typeof again !== 'string') { box.value = ''; draftText = ''; autoSizeBox(); } };
    const open = activeThread().view.find(v => v.type === 'proposal' && !v.done);
    if (open && (YES.test(text) || NO.test(text))) { // the answer to ✓ / ✕, typed
      const cur = activeThread();
      cur.view.push({ who: 'user', text });
      clearBox();
      applyProposal(cur, open, YES.test(text));
      return;
    }
    const p = activeProvider();
    if (!p.key) { toast('ჯერ აირჩიე AI და ჩაწერე გასაღები (ზემოთ)', 'error'); return; }
    const key = getSelectedMonth();
    const who = `${p.id}|${p.model}|${p.base}`;
    let t = activeThread();
    // Different provider or model on an existing conversation -> save old thread in history, start a clean new one!
    if (t.who && t.who !== who && hasMessages(t)) {
      t = startNewThread(key, `ახალი საუბარი (${shortModelName(p.model)}) — წინა შენახულია ისტორიაში.`).thread;
    }
    t.who = who;
    t.model = p.model;
    if (!t.monthKey) t.monthKey = key;
    if (!t.title) t.title = text.replace(/\s+/g, ' ').trim().slice(0, 48);
    t.updatedAt = new Date().toISOString();

    const A = adapterFor(p);
    const aliases = aliasesFor(t);
    t.view.forEach(v => {
      if (v.type === 'proposal' && !v.done) {
        v.done = '— გამოტოვებულია';
        v.calls.forEach(c => t.pending.push(resultOf(c, 'not done: the user did not confirm')));
      }
    });
    trimIfLong(t, A);
    const snap = snapshotText(getState(), key, aliases);
    const texts = [];
    const news = contextUpdate(t.lastCtx, snap); // only what the model does not know yet
    if (news) texts.push(news);
    const ctxBefore = t.lastCtx;
    t.lastCtx = snap;
    texts.push(text);
    const startLen = t.conv.messages.length;
    const owed = t.pending;
    t.conv.messages.push(...A.userTurn(owed, texts));
    t.pending = [];
    t.view.push({ who: 'user', text });
    clearBox();
    busy = true;
    stopper = typeof AbortController === 'function' ? new AbortController() : null;
    saveThreadStore();
    drawThreadBar();
    drawLog();
    try {
      await converse(t, key, A, aliases, stopper && stopper.signal);
    } catch (e) {
      // the unfinished turn is taken out again, as if it had not been sent
      const stopped = e.name === 'AbortError';
      t.view.push({ who: 'sys', text: stopped ? '⏹ შეჩერებულია' : `⚠️ ${e.message}`, retry: text });
      t.conv.messages.length = Math.min(t.conv.messages.length, startLen);
      t.pending = owed;
      t.lastCtx = ctxBefore;
    } finally {
      busy = false;
      stopper = null;
      t.updatedAt = new Date().toISOString();
      saveThreadStore();
      refresh();
    }
  }

  /**
   * Model turns: reads run at once and the model goes on; changes are tried out on a copy. What
   * can not work goes straight back to the model — the user only sees proposals that will work.
   */
  async function converse(t, key, A, aliases, signal) {
    let emptyBefore = false;
    let corrections = 0;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const last = round === MAX_ROUNDS - 1;
      const res = await callModel(t.conv, SYSTEM_PROMPT, TOOL_DEFS, signal);
      ['input', 'cached', 'output'].forEach(k => { t.usage[k] += res.usage[k] || 0; });
      if (!res.text && !res.calls.length && res.stop === 'end' && !emptyBefore && !last) { emptyBefore = true; continue; } // an empty answer: once more
      t.conv.messages.push(res.message);
      const said = res.text ? { who: 'ai', text: res.text } : null;
      if (said) t.view.push(said);
      if (res.stop === 'refusal') { t.view.push({ who: 'sys', text: 'AI-მ ამ მოთხოვნაზე პასუხი არ გასცა. სცადე სხვაგვარად ჩამოყალიბება.' }); return; }
      if (res.stop === 'max') t.view.push({ who: 'sys', text: 'პასუხი შუაზე გაწყდა — სცადე უფრო მოკლე კითხვა.' });
      if (!res.calls.length) {
        if (!said) t.view.push({ who: 'sys', text: 'AI-მ ცარიელი პასუხი დააბრუნა — სცადე ხელახლა.' });
        return;
      }
      const results = [];
      const writes = [];
      res.calls.forEach(c => {
        if (READ_TOOLS.has(c.name)) {
          t.view.push({ who: 'sys', text: `🔎 AI კითხულობს: ${readLabel(c.input || {})}` });
          results.push(resultOf(c, runRead(getState(), key, c.input || {}, aliases)));
        } else if (c.name === NOTE_TOOL) {
          addNote((c.input && c.input.title) || 'შენიშვნა', (c.input && c.input.detail) || '');
          t.view.push({ who: 'sys', text: `📝 ჩაინიშნა გასასწორებლად: ${(c.input && c.input.title) || ''}` });
          results.push(resultOf(c, 'saved'));
        } else if (isWriteTool(c.name)) {
          writes.push(c);
        } else {
          results.push(resultOf(c, `unknown tool ${c.name}`, true));
        }
      });
      if (writes.length) {
        const tried = previewCalls(getState(), key, writes, aliases);
        const good = tried.filter(x => x.ok).length;
        if (good < tried.length && !last && corrections < 2) {
          corrections += 1;
          if (said) t.view.splice(t.view.indexOf(said), 1); // it announced changes that are not ready yet
          writes.forEach((c, i) => results.push(resultOf(c, tried[i].ok
            ? 'not shown to the user yet: another call of this answer failed — correct that one and send all calls again'
            : tried[i].same ? 'no change: the data already has these values — leave this call out' : `error: ${tried[i].label}`, !tried[i].ok)));
        } else if (good) {
          if (!res.text) t.view.push({ who: 'ai', text: 'გავამზადე შემდეგი ცვლილებები — გადახედე ქვემოთ და დაადასტურე ✓-ით, ან მომწერე თუ რამე შევცვალო:' });
          t.view.push({ type: 'proposal', key, calls: writes.map((c, i) => ({ ...c, checked: true, ...tried[i] })) });
          t.pending.push(...results);
          return;
        } else { // it did not manage: say why instead of trying on and on
          t.view.push({ who: 'sys', text: tried[0].label });
          t.pending.push(...results, ...writes.map((c, i) => resultOf(c, `error: ${tried[i].label}`, true)));
          return;
        }
      }
      if (last) { t.pending.push(...results); break; }
      t.conv.messages.push(...A.userTurn(results, []));
      saveThreadStore();
      refresh();
    }
    t.view.push({ who: 'sys', text: 'AI-მ ბევრი ნაბიჯი გადადგა — სცადე უფრო კონკრეტული კითხვა.' });
  }

  send.addEventListener('click', () => { if (busy) { if (stopper) stopper.abort(); } else sendMessage(); });
  // with a real keyboard Enter sends and Shift+Enter starts a new line; on the phone Enter is a new line
  const hasMouse = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey || !(e.ctrlKey || e.metaKey || hasMouse)) return;
    e.preventDefault();
    if (!busy) sendMessage();
  });

  // ---- foldable diagnostics & notes below chat ----
  const checksAcc = el('details', { class: 'card settings-acc ai-checks-acc' });
  container.appendChild(checksAcc);
  function drawChecks() {
    const wasOpen = checksAcc.open;
    const state = getState();
    const findings = runDiagnostics(state, { currentKey: budgetMonthKey() });
    const notes = state.settings.aiNotes || [];
    checksAcc.innerHTML = '';
    const summary = el('summary', { class: 'settings-acc__title' }, [
      el('span', { class: 'card__title', style: 'margin:0', text: `🩺 შემოწმება (${findings.length})` })
    ]);
    const body = el('div', { class: 'settings-acc__body' });
    body.appendChild(el('p', { class: 'card__sub', text: 'აპი თავად ეძებს ციფრებს, რომლებიც ერთმანეთს არ ემთხვევა (ყველა თვეში). არაფერს ცვლის — მხოლოდ გეუბნება, რა შეამოწმო და როგორ გაასწორო.' }));
    if (!findings.length) body.appendChild(el('div', { class: 'card__sub', text: '✓ პრობლემა ვერ ვიპოვე.' }));
    findings.forEach(f => body.appendChild(el('div', { class: `diag-item diag-item--${f.level}` }, [
      plain('div', 'diag-item__title', `${f.month ? `${monthLabelFull(f.month)}: ` : ''}${f.title}`),
      plain('div', 'diag-item__fix', f.fix)
    ])));
    body.appendChild(el('div', { class: 'card__title', style: 'margin-top:12px', text: `📝 პროგრამულად გასასწორებელი (${notes.length})` }));
    body.appendChild(el('p', { class: 'card__sub', text: 'AI აქ ინიშნავს, რაც აპის კოდში უნდა შეიცვალოს. „📋 კოპირება“ — ტექსტი, რომელსაც AI-ს ან დეველოპერს გადასცემ.' }));
    notes.slice().reverse().forEach(n => {
      const del = el('button', { type: 'button', class: 'icon-btn icon-btn--sm', 'aria-label': 'წაშლა', text: '✕' });
      del.addEventListener('click', () => { updateState(d => { d.settings.aiNotes = (d.settings.aiNotes || []).filter(x => x.id !== n.id); return d; }); drawChecks(); });
      body.appendChild(el('div', { class: 'diag-item diag-item--bug ai-note' }, [
        el('div', { class: 'ai-note__main' }, [
          plain('div', 'diag-item__title', `${n.at.slice(0, 10)} · ${n.title}`),
          plain('div', 'diag-item__fix', n.detail)
        ]),
        del
      ]));
    });
    const copy = el('button', { type: 'button', class: 'btn btn--secondary btn--sm', text: '📋 კოპირება' });
    copy.addEventListener('click', async () => {
      const txt = diagnosticsText(findings, notes);
      try { await navigator.clipboard.writeText(txt); toast('დაკოპირდა ✓'); } catch { toast('კოპირება ვერ მოხერხდა', 'error'); }
    });
    body.appendChild(el('div', { class: 'btn-row' }, [copy]));
    checksAcc.append(summary, body);
    checksAcc.open = wasOpen;
  }

  refresh = () => { drawThreadBar(); drawLog(); drawChecks(); };
  drawKey();
  refresh();
  autoSizeBox();
}
