// aiTools.js — what the assistant may SEE and DO (v19, v27), the same for every AI provider.
// Reading is free and runs at once; every change is only PROPOSED and runs after the user's ✓.
// A proposal is tried out on a copy first (previewCalls): the user sees the exact old → new
// values, and a call that can not work goes back to the model instead of to the user.
// Token saving: ids are short aliases (t3 = transaction, c2 = category, p7 = template), data is
// sent as compact lines instead of JSON, only the selected month goes up front — later messages
// carry just the changed lines (contextUpdate) — and the model reads the rest with `read`.

import {
  planFor, totalIncome, isEnvelope, isExtra, isFromSavings, isTwoStep, envelopeUsed, txnPaidEur,
  computeSavingsOverview, resolveTopCategory, computeRangeOverview, FREE_BUCKET_ID
} from './calc.js';
import { planInMonth } from './plan.js';
import { ACTIONS, RECORD_FIELDS } from './actions.js';
import { runDiagnostics } from './diagnostics.js';
import { budgetMonthKey, salaryStart, deviceName } from './state.js';
import { initMonth, monthIsPrepared } from './monthEngine.js';
import { categoryTrend, paidLariRate, shiftKey } from './insights.js';
import { diffStates } from './history.js';
import { describeChanges } from './describe.js';

// ---------------- short ids ----------------

/** Real id ⇄ short alias, stable for one conversation (saved with it: dump / Aliases.from). */
export class Aliases {
  constructor(start = 0) { this.toShort = new Map(); this.toReal = new Map(); this.n = { t: start, c: start, p: start }; }
  static from(saved, start = 0) {
    const A = new Aliases(start);
    if (saved && Array.isArray(saved.ids) && saved.n) {
      saved.ids.forEach(([short, real]) => { A.toReal.set(short, real); if (/^[tcp]\d+$/.test(short)) A.toShort.set(real, short); });
      ['t', 'c', 'p'].forEach(k => { A.n[k] = Math.max(start, Number(saved.n[k]) || 0); });
    }
    return A;
  }
  dump() { return { n: { ...this.n }, ids: [...this.toReal] }; }
  clone() { return Aliases.from(this.dump()); }
  /** The model's own name for a record it creates, usable in the next calls of the same answer. */
  name(ref, real) { if (ref) this.toReal.set(String(ref).trim(), real); }
  s(real, kind) {
    if (real === null || real === undefined || real === '' || real === FREE_BUCKET_ID) return real;
    let a = this.toShort.get(real);
    if (!a) { a = `${kind}${++this.n[kind]}`; this.toShort.set(real, a); this.toReal.set(a, real); }
    return a;
  }
  r(alias) {
    if (alias === null || alias === undefined) return alias;
    return this.toReal.get(String(alias).trim()) || alias;
  }
}

const ID_KIND = { categoryId: 'c', parentId: 'c', fromSavings: 'c', templateId: 'p', fromEnvelope: 't', other: 't' };

/** A record as JSON with its ids shortened (for `read record`). */
function aliasRecord(rec, kind, A) {
  const out = JSON.parse(JSON.stringify(rec));
  delete out._u; delete out._uf;
  if (out.id) out.id = A.s(out.id, kind);
  Object.keys(ID_KIND).forEach(k => { if (k in out && out[k]) out[k] = A.s(out[k], ID_KIND[k]); });
  (out.moves || []).forEach(mv => { if (mv.other) mv.other = A.s(mv.other, 't'); });
  return out;
}

/** Turns short ids inside a fields object back into real ids. */
function unaliasFields(fields, A) {
  const out = { ...fields };
  Object.keys(ID_KIND).forEach(k => { if (typeof out[k] === 'string') out[k] = A.r(out[k]); });
  return out;
}

// ---------------- compact text views ----------------

const n2 = (v) => String(Math.round((Number(v) || 0) * 100) / 100);
const ddmm = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '');

function catKind(cats, c) {
  if (c.parentId === FREE_BUCKET_ID) return 'free';
  const top = resolveTopCategory(cats, c.id);
  return top && top.parentId !== FREE_BUCKET_ID && top.goalType === 'min' ? 'savings' : 'spend';
}

function targetText(cfg, resolved) {
  if (!cfg) return '-';
  if (cfg.targetType === 'auto') return `auto=${n2(resolved && resolved.amount)}`;
  if (cfg.targetType === 'amount') return `${n2(cfg.amount)}€`;
  return `${n2(cfg.percent)}%`;
}

function txnLine(t, m, cats, A) {
  const cur = t.currency === 'GEL' ? '₾' : '€';
  const id = A.s(t.id, 't');
  const base = [id, t.name, A.s(t.categoryId, 'c'), t.account || 'shared'];
  if (isEnvelope(t)) {
    const used = envelopeUsed(t, m.transactions, m.exchangeRate);
    return [...base, `budget ${n2(t.amountPlanned)}${cur} used ${n2(used)} left ${n2((t.amountPlanned || 0) - used)}${t.paid ? ' closed' : ''}`, '', 'envelope'].join('|');
  }
  let status = 'open';
  if (t.paid) status = `paid ${n2(t.amountActual ?? t.amountPlanned)}${cur} ${ddmm(t.paidAt)}`;
  else if (t.transferredAt) status = `transferred ${ddmm(t.transferredAt)}`;
  const flags = [
    isTwoStep(t, cats) ? 'two-step' : '',
    isExtra(t) ? `extra${t.fromEnvelope ? ` from ${A.s(t.fromEnvelope, 't')}` : ''}` : '',
    isFromSavings(t) ? `fromSavings ${A.s(t.fromSavings, 'c')}` : '',
    t.bank ? `bank ${t.bank}` : '',
    t.transferFee ? 'transfer fee' : '',
    t.toGeorgia ? 'georgia' : '',
    t.templateId ? `tpl ${A.s(t.templateId, 'p')}` : '',
    t.note ? `note: ${t.note.slice(0, 40)}` : ''
  ].filter(Boolean).join(', ');
  return [...base, `${n2(t.amountPlanned)}${cur}`, status, ddmm(t.dueDate), flags].join('|');
}

/** The selected month in compact lines — sent with the user's message whenever it changed. */
export function monthText(state, key, A) {
  const m = state.months[key];
  if (!m) return `month ${key}: not created yet (it will be created when something is recorded).`;
  const cats = state.categories;
  const { categories: rc } = planFor(m, cats, state.settings);
  const L = [];
  L.push(`month ${key}${key === budgetMonthKey() ? ' (current budget month)' : ''}: income giorgi ${n2(m.income.giorgi)} · nino ${n2(m.income.nino)} · total ${n2(totalIncome(m))} EUR · rate ${m.exchangeRate} GEL/EUR · salary arrived ${salaryStart(key, state)}${m.preparedAt ? '' : ' · not prepared yet'}${m.closedAt ? ' · closed' : ''}`);
  L.push('categories (id|name|kind|owner|parent|target this month):');
  rc.forEach(c => {
    const cfg = planInMonth(state, { cat: c.id }, key);
    const parent = c.parentId === FREE_BUCKET_ID ? 'free' : (c.parentId ? A.s(c.parentId, 'c') : '-');
    L.push([A.s(c.id, 'c'), c.name, catKind(cats, c), c.owner || 'shared', parent, targetText(cfg, c)].join('|'));
  });
  const fg = planInMonth(state, { free: 'giorgi' }, key), fn = planInMonth(state, { free: 'nino' }, key);
  L.push(`free money target: giorgi ${targetText(fg)} · nino ${targetText(fn)}`);
  L.push('transactions (id|name|cat|account|plan|status|due|flags):');
  m.transactions.slice().sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '')).forEach(t => L.push(txnLine(t, m, cats, A)));
  const sav = computeSavingsOverview(m, cats, state.months, key).items;
  if (sav.length) {
    L.push('savings (id|name|owner|plan|transferred|spent from it|balance all months):');
    sav.forEach(s => L.push([A.s(s.id, 'c'), s.name, s.owner, n2(s.planned), n2(s.done), n2(s.withdrawn), s.balance === null ? '-' : n2(s.balance)].join('|')));
  }
  const bank = Object.entries(m.bank || {}).filter(([, b]) => b && typeof b.amount === 'number');
  if (bank.length) L.push(`bank balance typed in: ${bank.map(([a, b]) => `${a} ${n2(b.amount)}€ (${ddmm(b.at)})`).join(' · ')}`);
  return L.join('\n');
}

/** Opening context: today, who asks, the selected month, which other months exist, the top data problems. */
export function snapshotText(state, key, A) {
  const findings = runDiagnostics(state, { currentKey: budgetMonthKey() }).filter(f => !f.month || f.month === key).slice(0, 8);
  const others = Object.keys(state.months).filter(k => k !== key).sort()
    .map(k => `${k}${state.months[k].transactions.length ? (state.months[k].closedAt ? ' closed' : '') : ' empty'}`);
  const me = deviceName();
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return [
    `DATA (today ${today}; the user is looking at month ${key}${me ? `; this phone belongs to ${me}` : ''})`,
    monthText(state, key, A),
    others.length ? `other months: ${others.join(', ')}` : '',
    findings.length ? `checks: ${findings.map(f => `${f.month ? `${f.month} ` : ''}${f.title}`).join(' / ')}` : ''
  ].filter(Boolean).join('\n');
}

const SECTION = /^([a-z]+) \(.*\):$/;

/** Rows of a snapshot with the section they stand in: "transactions" + "t5" names a row. */
function snapshotRows(text) {
  let section = '';
  return text.split('\n').map(line => {
    const m = SECTION.exec(line);
    if (m) { section = m[1]; return { line, head: true, section }; }
    const row = /^([tcp]\d+)\|/.exec(line);
    if (!row) section = '';
    return { line, section, id: row ? `${section} ${row[1]}` : null };
  });
}

/**
 * What the model still has to be told, when it already saw `before`: '' = nothing, the changed
 * lines only, or everything (another month, or too much is different).
 */
export function contextUpdate(before, now) {
  if (before === now) return '';
  const monthOf = (s) => (/\nmonth (\S+?)[: ]/.exec(s) || [])[1];
  if (!before || monthOf(before) !== monthOf(now)) return now;
  const old = snapshotRows(before), cur = snapshotRows(now);
  const seen = new Set(old.map(r => `${r.section}|${r.line}`));
  const L = [];
  let head = null;
  cur.forEach((r, i) => {
    if (r.head) { head = r; return; }
    if (i === 0 || seen.has(`${r.section}|${r.line}`)) return;
    if (r.id && head && head.section === r.section) { L.push(head.line); head = null; }
    L.push(r.line);
  });
  const left = new Set(cur.map(r => r.id).filter(Boolean));
  const gone = old.filter(r => r.id && !left.has(r.id)).map(r => r.id);
  if (gone.length) L.push(`no longer there: ${gone.join(', ')}`);
  const text = `${cur[0].line.replace(/^DATA/, 'DATA CHANGES')}${L.length ? `: only the new or changed lines\n${L.join('\n')}` : ''}`;
  return text.length < now.length * 0.6 ? text : now;
}

function overviewText(state) {
  const keys = Object.keys(state.months).sort();
  const L = ['months (key|income|planned bills|paid|saved|entries|prepared|budget rate|lari rate really paid):'];
  const range = computeRangeOverview(state.months, state.categories, keys[0] || '0000-00', keys[keys.length - 1] || '9999-99', null, budgetMonthKey());
  keys.forEach(k => {
    const m = state.months[k];
    const row = range.rows.find(r => r.key === k);
    const planned = m.transactions.reduce((s, t) => s + (isEnvelope(t) || isExtra(t) || isFromSavings(t) ? 0 : (t.currency === 'GEL' ? (t.amountPlanned || 0) / (m.exchangeRate || 1) : (t.amountPlanned || 0))), 0);
    const paid = m.transactions.reduce((s, t) => s + txnPaidEur(t, m.exchangeRate), 0);
    L.push([k, n2(totalIncome(m)), n2(planned), n2(paid), row ? n2(row.saved) : '0', m.transactions.length, monthIsPrepared(state, k) ? 'yes' : 'no', m.exchangeRate, paidLariRate(m) ? paidLariRate(m).toFixed(3) : '-'].join('|'));
  });
  L.push(`templates: ${state.templates.length} · categories: ${state.categories.length} · salary day: ${state.settings.salaryDay} · budget month now: ${budgetMonthKey()}`);
  return L.join('\n');
}

/** Paid € per month: one line per dashboard category, plus the totals — for questions about the past. */
function spendingText(state, key, count, A) {
  const n = Math.min(24, Math.max(1, Math.round(Number(count)) || 12));
  const last = Object.keys(state.months).filter(k => state.months[k].transactions.length).sort().pop();
  const to = last && last > key ? last : key;
  const all = categoryTrend(state, 'spend', to, n);
  const show = all.map((r, i) => (r.empty ? -1 : i)).filter(i => i >= 0);
  if (!show.length) return 'nothing was paid in these months';
  const line = (id, name, rows, f) => [id, name, ...show.map(i => n2(f(rows[i])))].join('|');
  const L = [`paid EUR per month (id|name|${show.map(i => all[i].key).join('|')}):`];
  L.push(line('', 'all spending (with money taken from savings)', all, r => r.paid));
  L.push(line('', 'of it taken from savings', all, r => r.saved));
  ['giorgi', 'nino', 'shared'].forEach(p => { if (show.some(i => all[i].savedBy[p])) L.push(line('', `… from savings of ${p}`, all, r => r.savedBy[p] || 0)); });
  state.categories.filter(c => !c.parentId).forEach(c => {
    const rows = categoryTrend(state, c.id, to, n);
    if (show.some(i => rows[i].paid > 0.004)) L.push(line(A.s(c.id, 'c'), `${c.name}${c.goalType === 'min' ? ' (moved to savings, not spending)' : ''}`, rows, r => r.paid));
  });
  const free = categoryTrend(state, FREE_BUCKET_ID, to, n);
  if (show.some(i => free[i].paid > 0.004)) L.push(line('free', 'free money', free, r => r.paid));
  L.push(line('', 'income', all, r => totalIncome(state.months[r.key])));
  return L.join('\n');
}

function categoriesText(state, A) {
  const cats = state.categories;
  return ['categories (id|name|kind|owner|parent|goalType|term|global target|color|savings goal):', ...cats.map(c => [
    A.s(c.id, 'c'), c.name, catKind(cats, c), c.owner || 'shared', c.parentId === FREE_BUCKET_ID ? 'free' : (c.parentId ? A.s(c.parentId, 'c') : '-'),
    c.goalType, c.term || '', targetText(c), c.color, c.goalAmount ? `${n2(c.goalAmount)}€${c.goalBy ? ` by ${c.goalBy}` : ''}` : ''
  ].join('|'))].join('\n');
}

function templatesText(state, A) {
  return ['templates (id|name|cat|type|amount|cycle months|first due|account|active|flags):', ...state.templates.map(t => [
    A.s(t.id, 'p'), t.name, A.s(t.categoryId, 'c'), t.type || 'fixed', `${n2(t.amount)}${t.currency === 'GEL' ? '₾' : '€'}`,
    t.oneTime ? 'once' : (t.cycleMonths || 1), t.firstDueDate, t.account || 'shared', t.active ? 'yes' : 'no',
    [t.toGeorgia ? 'georgia' : '', t.bank ? `bank ${t.bank}` : '', t.dailyHint === false ? 'no daily hint' : ''].filter(Boolean).join(',')
  ].join('|'))].join('\n');
}

function settingsText(state) {
  const s = { ...state.settings };
  ['texts', 'aiNotes', '_u', '_uf', 'lastBackupAt', 'categoryOrder', 'templateOrder', 'groupOrder'].forEach(k => delete s[k]);
  return `settings: ${JSON.stringify(s)}\nrenamed texts: ${Object.keys(state.settings.texts || {}).length}`;
}

function searchText(state, query, A) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return 'empty query';
  const L = [];
  Object.keys(state.months).sort().forEach(k => {
    const m = state.months[k];
    m.transactions.filter(t => (t.name || '').toLowerCase().includes(q) || (t.note || '').toLowerCase().includes(q))
      .forEach(t => L.push(`${k} ${txnLine(t, m, state.categories, A)}`));
  });
  state.templates.filter(t => t.name.toLowerCase().includes(q)).forEach(t => L.push(`template ${A.s(t.id, 'p')}|${t.name}|${n2(t.amount)}|${t.active ? 'active' : 'off'}`));
  state.categories.filter(c => c.name.toLowerCase().includes(q)).forEach(c => L.push(`category ${A.s(c.id, 'c')}|${c.name}`));
  return L.length ? L.slice(0, 80).join('\n') + (L.length > 80 ? `\n…${L.length - 80} more — search narrower` : '') : 'nothing found';
}

function recordText(state, key, input, A) {
  const type = input.type || 'transaction';
  const id = A.r(input.id);
  if (type === 'settings') return settingsText(state);
  if (type === 'month') {
    const m = state.months[input.month || key];
    if (!m) return 'month not found';
    const head = { ...m };
    ['transactions', '_u', '_uf', 'order', 'plan'].forEach(k => delete head[k]); // targets are in the month's own lines
    if (Array.isArray(head.skipTemplates)) head.skipTemplates = head.skipTemplates.map(x => A.s(x, 'p'));
    return JSON.stringify(head);
  }
  if (type === 'template') { const t = state.templates.find(x => x.id === id); return t ? JSON.stringify(aliasRecord(t, 'p', A)) : 'template not found'; }
  if (type === 'category') { const c = state.categories.find(x => x.id === id); return c ? JSON.stringify(aliasRecord(c, 'c', A)) : 'category not found'; }
  const months = input.month ? [input.month] : Object.keys(state.months);
  for (const k of months) {
    const t = (state.months[k]?.transactions || []).find(x => x.id === id);
    if (t) return `month ${k}: ${JSON.stringify(aliasRecord(t, 't', A))}`;
  }
  return 'transaction not found';
}

/** Runs a `read` call. Output is capped so one call never floods the conversation. */
export function runRead(state, key, input, A) {
  const month = /^\d{4}-\d{2}$/.test(input.month || '') ? input.month : key;
  let out;
  switch (input.what) {
    case 'overview': out = overviewText(state); break;
    case 'month': out = monthText(state, month, A); break;
    case 'spending': out = spendingText(state, month, input.count, A); break;
    case 'categories': out = categoriesText(state, A); break;
    case 'templates': out = templatesText(state, A); break;
    case 'settings': out = settingsText(state); break;
    case 'record': out = recordText(state, key, input, A); break;
    case 'search': out = searchText(state, input.query, A); break;
    case 'checks': out = runDiagnostics(state, { currentKey: budgetMonthKey() }).map(f => `[${f.level}] ${f.month || ''} ${f.title} → ${f.fix}`).join('\n') || 'no problems found'; break;
    default: out = 'what: overview, month, spending, categories, templates, settings, record, search, checks';
  }
  return out.length > 12000 ? `${out.slice(0, 12000)}\n…(cut — ask narrower)` : out;
}

/** Short Georgian label of a read, for the chat ("🔎 AI კითხულობს: …"). */
export function readLabel(input) {
  return {
    overview: 'ყველა თვის მოკლე მიმოხილვა', month: `თვე ${input.month || ''}`, spending: 'ხარჯები თვეების მიხედვით', categories: 'კატეგორიები', templates: 'შაბლონები',
    settings: 'პარამეტრები', record: 'ერთი ჩანაწერი', search: `ძებნა „${input.query || ''}"`, checks: 'შემოწმების შედეგები'
  }[input.what] || 'მონაცემები';
}

// ---------------- tool list (neutral JSON schema; ai.js converts it per provider) ----------------

const P = (props, required = []) => ({ type: 'object', properties: props, required });
const S = (description, values) => (values ? { type: 'string', enum: values, description } : { type: 'string', description });
const N = (description) => ({ type: 'number', description });
const B = (description) => ({ type: 'boolean', description });
const MONTH = S('YYYY-MM; omit = the month the user is looking at');
const MONTHS = S('YYYY-MM, or a range YYYY-MM..YYYY-MM = the same in each of these months; omit = the month the user is looking at');
const REF = S('optional: your own name for the new record (e.g. n1), usable as its id in later calls of the same answer');
const ACC = S('whose account pays', ['shared', 'giorgi', 'nino']);
const fieldList = Object.entries(RECORD_FIELDS).map(([k, v]) => `${k}: ${v.join(', ')}`).join('; ');

export const TOOL_DEFS = [
  { name: 'read', description: 'Read any data (runs at once). what: overview = all months in short (income, paid, saved, rates); month = one month in full; spending = paid EUR per category and month, up to count months (default 12) — for trends and comparisons; categories; templates; settings; record = one record as JSON (type + id; month for a transaction; shows the purchases of a budget with their ids); search = find by name or note in all months, templates and categories (query); checks = data problems found by the app.',
    params: P({ what: S('what to read', ['overview', 'month', 'spending', 'categories', 'templates', 'settings', 'record', 'search', 'checks']), month: MONTH, count: N('number of months (spending)'), type: S('record type', ['transaction', 'template', 'category', 'month', 'settings']), id: S('record id'), query: S('text to search') }, ['what']) },
  { name: 'add_expense', description: 'Record a new expense in a month (paid by default, because it already happened). Pass from_envelope (envelope id) if bought from a food/fuel budget as an extra.',
    params: P({ month: MONTHS, name: S('what it was, in Georgian'), amount: N('amount'), currency: S('currency', ['EUR', 'GEL']), category_id: S('category id'), account: ACC, paid: B('already paid? default true'), to_georgia: B('sent to Georgia'), date: S('YYYY-MM-DD (optional)'), from_envelope: S('envelope txn id if extra from food/fuel (optional)'), note: S('optional') }, ['name', 'amount', 'category_id']) },
  { name: 'spend_from_savings', description: 'Money taken OUT of a savings category to pay an expense: records it as paid and lowers that saving\'s balance. Never edit the savings transfer instead.',
    params: P({ month: MONTH, savings_category_id: S('savings category id'), amount: N('EUR'), name: S('what it was spent on'), category_id: S('category of the expense itself (not savings)'), account: ACC }, ['savings_category_id', 'amount', 'name']) },
  { name: 'budget', description: 'A spend-as-you-go budget (envelope: food, fuel…). op spend = a purchase; left = how much is LEFT now (spent is worked out); all_spent = count the rest (or amount) as spent; move = move amount of budget to another budget (to_id) in the same month; close / reopen = nothing more comes from it this month / it is open again; edit_spend / delete_spend = correct or remove one purchase already written in (spend_id from read record).',
    params: P({ month: MONTH, envelope_id: S('budget (envelope) id'), op: S('operation', ['spend', 'left', 'all_spent', 'move', 'close', 'reopen', 'edit_spend', 'delete_spend']), amount: N('amount in the budget currency'), to_id: S('target budget id (move)'), spend_id: S('purchase id (edit_spend, delete_spend)'), date: S('YYYY-MM-DD (edit_spend)'), note: S('optional') }, ['envelope_id', 'op']) },
  { name: 'set_status', description: 'Mark a bill unpaid, transferred or paid. transferred = only two-step bills (debited from giorgi\'s or nino\'s own account): the money was moved to that account, the bank has not taken it yet. paid = paid / debited, optionally with the real amount.',
    params: P({ month: MONTH, txn_id: S('transaction id, or several: t1,t2,t3'), status: S('new status', ['unpaid', 'transferred', 'paid']), amount: N('real paid amount (optional)') }, ['txn_id', 'status']) },
  { name: 'set_income', description: 'Set the salary of giorgi and/or nino (EUR) in a month or a range of months.',
    params: P({ month: MONTHS, giorgi: N('EUR'), nino: N('EUR') }) },
  { name: 'set_target', description: 'Change the plan target of a category (or of free money) from a month on (scope forward) or for that month only. Earlier months never change. target_type auto = follows that month\'s planned bills of the category.',
    params: P({ month: MONTH, category_id: S('category id (or use free)'), free: S('free money of', ['giorgi', 'nino']), target_type: S('unit', ['percent', 'amount', 'auto']), value: N('percent or EUR; omit for auto'), scope: S('scope', ['forward', 'only']) }, ['target_type']) },
  { name: 'update_record', description: `Change fields of any record. Changeable fields — ${fieldList}. fields_json = a JSON object as text, e.g. {"amountPlanned":120,"dueDate":"2026-12-05"}. Use short ids inside (categoryId, parentId). The same fields can go to several records at once: id "t1,t2". For plan targets use set_target, for income set_income.`,
    params: P({ type: S('record type', ['transaction', 'template', 'category', 'month', 'settings']), id: S('record id, or several: t1,t2 (not for month/settings)'), month: MONTHS, fields_json: S('JSON object with the new values') }, ['type', 'fields_json']) },
  { name: 'create_record', description: 'Create a transaction (in a month), a template or a category. fields_json = JSON object as text with the same field names as update_record (transaction needs name, categoryId, amountPlanned; template needs name, categoryId, amount; category needs name).',
    params: P({ type: S('record type', ['transaction', 'template', 'category']), month: MONTHS, fields_json: S('JSON object with the values'), ref: REF }, ['type', 'fields_json']) },
  { name: 'delete_record', description: 'Delete transactions, templates (their entries stay), unused categories, or a whole PAST month.',
    params: P({ type: S('record type', ['transaction', 'template', 'category', 'month']), id: S('record id, or several: t1,t2 (not for month)'), month: MONTH }, ['type']) },
  { name: 'month_action', description: 'Other things of a month. prepare = fill it with every bill of the templates due in it (skip_ids = templates to leave out); add_template = put one template\'s bill (template_id, optional amount) into it, also a bill deleted there before; move_entry = move a transaction (txn_id) to another month (to_month); bank_balance = the balance seen in the bank app (account, amount); payday_step = tick a step of the payday list (person, step, done).',
    params: P({ month: MONTHS, op: S('operation', ['prepare', 'add_template', 'move_entry', 'bank_balance', 'payday_step']), template_id: S('template id'), skip_ids: S('template ids: p1,p2'), txn_id: S('transaction id, or several: t1,t2'), to_month: S('YYYY-MM'), account: ACC, amount: N('amount'), person: S('person', ['giorgi', 'nino']), step: S('step', ['toShared', 'savings', 'debits']), done: B('default true') }, ['op']) },
  { name: 'set_order', description: 'Arrange rows the way the user wants: ids in the new sequence (rows left out keep their place). Transactions: one month and the later months follow it.',
    params: P({ type: S('record type', ['transaction', 'template', 'category']), month: MONTH, ids: S('ids in the new sequence: t3,t1,t2') }, ['type', 'ids']) },
  { name: 'report_issue', description: 'Write a note for the app developer about a bug, a confusing screen or a missing feature that needs a CODE change (not a data change). Saved at once to the app\'s "to fix" list.',
    params: P({ title: S('short title, Georgian'), detail: S('what is wrong, where, what the code should do instead') }, ['title', 'detail']) }
];

export const READ_TOOLS = new Set(['read']);
export const NOTE_TOOL = 'report_issue';

function parseFields(v) {
  if (v && typeof v === 'object') return v;
  try { const o = JSON.parse(String(v || '')); if (o && typeof o === 'object' && !Array.isArray(o)) return o; } catch { /* fall through */ }
  throw new Error('fields_json უნდა იყოს JSON ობიექტი, მაგ. {"amountPlanned": 120}');
}

/** "t1, t2" → real ids. */
const idList = (v, A) => String(v ?? '').split(/[\s,;]+/).filter(Boolean).map(x => A.r(x));
const joined = (labels) => (labels.length > 3 ? `${labels.slice(0, 2).join(' · ')} +${labels.length - 2}` : labels.join(' · '));
/** The same step for every id of a list. */
function forIds(v, A, fn) {
  const ids = idList(v, A);
  if (!ids.length) throw new Error('id აკლია');
  return joined(ids.map(fn));
}
/** A transaction is found by its id in any month, so a forgotten `month` is not an error. */
function monthOfTxn(d, k, id) {
  const has = (x) => d.months[x] && d.months[x].transactions.some(t => t.id === id);
  return has(k) ? k : (Object.keys(d.months).find(has) || k);
}
const newest = (d, k, type) => (type === 'transaction' ? d.months[k].transactions : type === 'template' ? d.templates : d.categories).slice(-1)[0];
const KIND = { transaction: 't', template: 'p', category: 'c' };

/** Write tools → app actions (actions.js). Each returns a Georgian one-line description. */
const WRITE = {
  add_expense: (d, k, i, A) => ACTIONS.addExpense(d, k, { name: i.name, amount: i.amount, currency: i.currency === 'GEL' ? 'GEL' : 'EUR', categoryId: A.r(i.category_id), account: i.account, paid: i.paid !== false, toGeorgia: !!i.to_georgia, date: i.date || null, fromEnvelope: i.from_envelope ? A.r(i.from_envelope) : null, note: i.note || '' }),
  spend_from_savings: (d, k, i, A) => ACTIONS.spendFromSavings(d, k, { savingsCategoryId: A.r(i.savings_category_id), amount: i.amount, name: i.name, categoryId: i.category_id ? A.r(i.category_id) : null, account: i.account || null }),
  budget: (d, k, i, A) => {
    const id = A.r(i.envelope_id);
    if (i.op === 'spend') return ACTIONS.envelopeSpend(d, k, { envelopeId: id, amount: i.amount, note: i.note || '' });
    if (i.op === 'left') return ACTIONS.envelopeSetLeft(d, k, { envelopeId: id, left: i.amount });
    if (i.op === 'all_spent') return ACTIONS.envelopeMarkSpent(d, k, { envelopeId: id, amount: i.amount ?? null });
    if (i.op === 'move') return ACTIONS.moveEnvelopeBudget(d, k, { fromId: id, toId: A.r(i.to_id), amount: i.amount });
    if (i.op === 'close' || i.op === 'reopen') return ACTIONS.envelopeClose(d, k, { envelopeId: id, closed: i.op === 'close' });
    if (i.op === 'edit_spend' || i.op === 'delete_spend') return ACTIONS.envelopeEditSpend(d, k, { envelopeId: id, spendId: i.spend_id, amount: i.amount ?? null, note: i.note ?? null, date: i.date || null, remove: i.op === 'delete_spend' });
    throw new Error('op: spend, left, all_spent, move, close, reopen, edit_spend ან delete_spend');
  },
  set_status: (d, k, i, A) => forIds(i.txn_id, A, id => ACTIONS.setStatus(d, monthOfTxn(d, k, id), { txnId: id, status: i.status, amount: i.amount ?? null })),
  set_income: (d, k, i) => ACTIONS.setIncome(d, k, { giorgi: i.giorgi ?? null, nino: i.nino ?? null }),
  set_target: (d, k, i, A) => ACTIONS.setTarget(d, k, { categoryId: i.category_id ? A.r(i.category_id) : null, free: i.free || null, targetType: i.target_type, value: i.value, scope: i.scope || 'forward' }),
  update_record: (d, k, i, A) => {
    const fields = unaliasFields(parseFields(i.fields_json), A);
    if (i.type === 'month' || i.type === 'settings') return ACTIONS.updateRecord(d, k, { type: i.type, fields });
    return forIds(i.id, A, id => ACTIONS.updateRecord(d, i.type === 'transaction' ? monthOfTxn(d, k, id) : k, { type: i.type, id, fields }));
  },
  create_record: (d, k, i, A) => {
    const label = ACTIONS.createRecord(d, k, { type: i.type, fields: unaliasFields(parseFields(i.fields_json), A) });
    const id = newest(d, k, i.type).id;
    A.name(i.ref, id);
    return `${label} [${A.s(id, KIND[i.type])}]`;
  },
  delete_record: (d, k, i, A) => (i.type === 'month' ? ACTIONS.deleteRecord(d, k, { type: 'month' })
    : forIds(i.id, A, id => ACTIONS.deleteRecord(d, i.type === 'transaction' ? monthOfTxn(d, k, id) : k, { type: i.type, id }))),
  month_action: (d, k, i, A) => {
    if (i.op === 'prepare') return ACTIONS.prepareMonth(d, k, { skip: idList(i.skip_ids, A) });
    if (i.op === 'add_template') return ACTIONS.addFromTemplate(d, k, { templateId: A.r(i.template_id), amount: i.amount ?? null });
    if (i.op === 'move_entry') return forIds(i.txn_id, A, id => ACTIONS.moveTransaction(d, monthOfTxn(d, k, id), { txnId: id, toMonth: i.to_month }));
    if (i.op === 'bank_balance') return ACTIONS.setBankBalance(d, k, { account: i.account, amount: i.amount ?? null });
    if (i.op === 'payday_step') return ACTIONS.setPaydayStep(d, k, { person: i.person, step: i.step, done: i.done !== false });
    throw new Error('op: prepare, add_template, move_entry, bank_balance ან payday_step');
  },
  set_order: (d, k, i, A) => {
    const ids = idList(i.ids, A);
    return ACTIONS.setOrder(d, i.type === 'transaction' ? monthOfTxn(d, k, ids[0]) : k, { type: i.type, ids });
  }
};
export const isWriteTool = (name) => !!WRITE[name];

/** The months a call works on: its own `month` or range, or the one the user is looking at. */
export function callMonths(input, key) {
  const v = String((input && input.month) || '').trim();
  if (!v) return [key];
  const m = /^(\d{4}-(?:0[1-9]|1[0-2]))(?:\s*(?:\.\.|…|–|:)\s*(\d{4}-(?:0[1-9]|1[0-2])))?$/.exec(v);
  if (!m) throw new Error(`თვე უნდა იყოს YYYY-MM ან YYYY-MM..YYYY-MM (${v})`);
  const out = [m[1]];
  while (m[2] && out[out.length - 1] < m[2]) {
    if (out.length >= 36) throw new Error('მაქსიმუმ 36 თვე ერთად');
    out.push(shiftKey(out[out.length - 1], 1));
  }
  return out;
}

/** Applies one proposed call to a state draft (inside updateState). Returns its description. */
export function applyCall(draft, key, call, A) {
  const fn = WRITE[call.name];
  if (!fn) throw new Error(`უცნობი მოქმედება: ${call.name}`);
  const input = call.input || {};
  const needsMonth = !['settings', 'template', 'category'].includes(input.type) && call.name !== 'delete_record';
  const months = callMonths(input, key);
  // settings, templates and categories belong to no month: a range must not repeat them
  return joined((needsMonth ? months : months.slice(0, 1)).map(k => {
    if (needsMonth && !draft.months[k]) initMonth(draft, k);
    return fn(draft, k, input, A);
  }));
}

/**
 * What a change really does, in plain words. A month that did not exist yet starts with the values of
 * the month before it (initMonth); it is compared with those, so its own change is told as well.
 */
export function describeApplied(before, after, key) {
  const fresh = Object.keys(after.months).filter(k => !before.months[k]).sort();
  let base = before;
  if (fresh.length) {
    base = JSON.parse(JSON.stringify(before));
    fresh.forEach(k => initMonth(base, k));
  }
  const items = describeChanges(diffStates(base, after), base, key);
  return items.length ? items : describeChanges(diffStates(before, after), before, key);
}

/**
 * Tries the proposed calls one after another on a throw-away copy. Per call: { ok, label, items } —
 * items = what would really change, "old → new" in Georgian (describe.js); ok: false = the call
 * can not work as it is, label says why. The data itself is not touched.
 */
export function previewCalls(state, key, calls, A) {
  const names = A.clone();
  let cur = state;
  return calls.map(call => {
    try {
      const next = JSON.parse(JSON.stringify(cur));
      const label = applyCall(next, key, call, names);
      const changes = diffStates(cur, next);
      if (!changes.length) return { ok: false, same: true, label: `უცვლელია: ${label}`, items: [] };
      const items = describeApplied(cur, next, key);
      cur = next;
      return { ok: true, label, items };
    } catch (e) {
      return { ok: false, label: `⚠️ ${e.message}`, items: [] };
    }
  });
}
