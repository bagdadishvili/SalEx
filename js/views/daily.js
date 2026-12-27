// The Daily layout is a presentation layer. All dialogs write to the same month as Classic.
import { el, openModal, formatDate, toast, whenHistorySettled } from '../ui.js';
import { getState, todayISO, budgetMonthKey, updateState } from '../state.js';
import { monthLabel, getUiPref, setUiPref, getSelectedMonth } from '../monthNav.js';
import { personName, t } from '../texts.js';
import { openEnvelopeDialog } from '../envelope.js';
import { computeRemaining, formatMoney, isEnvelope, isSavingsTxn, isFromSavings, computeMonthOverview, FREE_BUCKET_ID, topIdOf, txnPaidEur } from '../calc.js';
import { addExpense, setBankBalance } from '../actions.js';
import { initMonth, monthIsPrepared } from '../monthEngine.js';
import { entryRow, openTransactionForm, setTransactionsFilter } from './transactions.js';
import { openMoveBudgetDialog } from './dash/budgets.js';
import { openSpendFromSavingsDialog } from './dash/savings.js';
import { calendarItems } from '../insights.js';
import { daily, icon, div, note, field, price, input, select, button, primary, menu, fold, guard, txt, euro, stamp, commit, card, line } from '../dailyKit.js';
import { period, pace, funds, savingsLedger, projection, transferTotals } from '../outlook.js';
import { bankDialog, receiptDialog } from '../importViews.js';
import { decimal } from '../imports.js';
import { navigate, rerender } from '../app.js';

const page = () => getUiPref('dailyPage','main');
export const currentSection = () => daily() ? page() : getUiPref('dashSection','main');
function section(id) {
  setUiPref('dailyPage',id);
  if (location.hash==='#dashboard' || !location.hash) { window.scrollTo(0,0);rerender(); }
  else navigate('dashboard');
}
function unpaid(){
  setTransactionsFilter('unpaid');navigate('transactions');
}
function goExpenses(){
  setTransactionsFilter();navigate('transactions');
}
function ownEvents() {
  try {return new Set(JSON.parse(localStorage.getItem('familyBudget.ownEvents') || '[]'));} catch {return new Set();}
}
function unseen(){
  const mine=ownEvents(), read=new Set(getUiPref('readActivity',[]));
  return (getState().activity || []).filter(r=>!mine.has(r.id) && !read.has(r.id));
}
function historyDialog(){
  const events=getState().activity || [], ids=new Set(unseen().map(x=>x.id));
  const box=div('sx-review',note('ბოლო 120 ცვლილება · ავტორი მითითებულია მოწყობილობის სახელით. ისტორია იწყება v28-იდან.'));
  if(!events.length) box.append(note('ცვლილებები ჯერ არ არის.'));
  for(const item of events) box.append(div('sx-item',line(item.who+(ids.has(item.id)?' · ახალი':''),stamp(item.at)),txt(item.label)));
  setUiPref('readActivity',events.map(e=>e.id));
  openModal(box,{title:t('daily.trail'),onClose:rerender});
}
function quickExtra(key){
  const m=getState().months[key], envs=m.transactions.filter(t=>isEnvelope(t)&&!t.paid && t.currency==='EUR');
  const name=input('',{maxlength:80}), amount=price();
  const source=select([...envs.map(t=>[t.id,t.name]),['','ცალკე · საერთო']]);
  const box=div('sx-form',field('რა იყიდე',name),field('თანხა €',amount),field('საიდან',source));
  const { close }=openModal(box,{title:'დამატებითი ხარჯი'});
  box.append(div('btn-row',primary('შენახვა',()=>{
    commit(key,(d,m)=>{
      const env=m.transactions.find(t=>t.id===source.value);
      if(source.value && (!env || env.paid))throw Error('ბიუჯეტი აღარ არის ღია.');
      const cat=env?.categoryId || d.categories.find(c=>c.parentId===FREE_BUCKET_ID)?.id || d.categories.find(c=>c.goalType!=='min')?.id;
      addExpense(d,key,{name:name.value,amount:decimal(amount.value),account:env?.account,categoryId:cat,fromEnvelope:source.value||null});
      m.transactions.at(-1).kind='extra';
    },close,rerender);
  })));
  name.focus();
}
const envIcon = t => /საწვ|ბენზ|fuel/i.test(t.name)?'fuel':'cart';
function quickAdd(){
  const key=getSelectedMonth();
  if (!getState().months[key]) updateState(d=>{initMonth(d,key);return d;},{auto:true});
  const state=getState(),month=state.months[key];
  const ctx={state,key,month,categories:state.categories,rerender};
  const nativeAdd=document.querySelector('#view-root[data-route="templates"] .fab, #view-root[data-route="categories"] .fab');
  menu('დამატება · '+monthLabel(key),[
    ...(nativeAdd?[[nativeAdd.getAttribute('aria-label'),()=>nativeAdd.click(),'plus']]:[]),
    ...month.transactions.filter(t=>isEnvelope(t)&&!t.paid).map(t=>[t.name,()=>openEnvelopeDialog(t.id,rerender),envIcon(t)]),
    ['დამატებითი ხარჯი',()=>quickExtra(key),'cart'],
    ['დანაზოგიდან',()=>openSpendFromSavingsDialog(ctx),'savings'],
    ['სხვა ხარჯი',()=>openTransactionForm(null,key,rerender),'list'],
    ['ქვითრის ფოტო',()=>receiptDialog(key,rerender),'receipt'],
    ['ბანკის CSV',()=>bankDialog(key,rerender),'bank']
  ]);
}
function more(){
  const key=getSelectedMonth();
  menu('მეტი',[
    ['ფული და ანგარიშები',()=>section('money'),'savings'],
    ['შაბლონები',()=>navigate('templates'),'list'],['გეგმა',()=>navigate('categories'),'chart'],
    ['ყველა ბარათი',()=>section('all'),'card'],['ცვლილებების ისტორია',historyDialog,'history'],
    ['ბანკის ამონაწერი',()=>bankDialog(key,rerender),'bank'],['ქვითრის ფოტო',()=>receiptDialog(key,rerender),'receipt'],
    ['ასისტენტი',()=>navigate('assistant'),'chat'],['პარამეტრები',()=>navigate('settings'),'more']
  ]);
}

export function installSwitch(){
  const head=document.querySelector('.app-header__row');
  if (!head || document.getElementById('sx-switch')) return;
  const toggle=button('',()=>{
    const mode=daily()?'classic':'daily';
    setUiPref('edition',mode);
    if(mode==='daily')setUiPref('dailyPage','main');
    window.scrollTo(0,0);rerender();
  },'sx-switch');
  toggle.id='sx-switch';
  const chat=button('',()=>navigate('assistant'),'sx-tool sx-chat');
  chat.setAttribute('aria-label','ასისტენტი');chat.append(icon('chat'));
  const veil=button('',()=>mask(!document.body.classList.contains('sx-private')),'sx-tool');
  veil.append(icon('eye'));veil.setAttribute('aria-label','თანხების დამალვა');
  const cover=div('sx-cover',icon('savings'),txt('•••• €','sx-veil-amount'),txt('თანხები დამალულია'),button('ჩვენება',()=>mask(false)));
  document.body.append(cover);
  function mask(on){
    document.body.classList.toggle('sx-private',on);
    setUiPref('privacy',on);
    for(const id of ['app','toast-root','modal-root']){const node=document.getElementById(id);if(node)node.inert=on;}
    if(on)cover.querySelector('button').focus();
  }
  head.append(toggle,veil,chat);mask(getUiPref('privacy',false));
  const bar=el('nav',{class:'sx-nav','aria-label':'სწრაფი მენიუ',id:'sx-nav'});
  for(const [name,label,fn] of [['home','მთავარი',()=>section('main')],['card','ხარჯები',goExpenses],['plus','დამატება',quickAdd],['chart','ანალიზი',()=>section('analysis')],['more','მეტი',more]]){
    const b=button(label,fn,'sx-nav-btn');b.dataset.sx=name;b.prepend(icon(name));bar.append(b);
  }
  document.getElementById('app').append(bar);
}

export function showSwitch(route){
  const on=daily(), b=document.getElementById('sx-switch');
  if(!b)return;
  document.body.classList.toggle('sx-daily',on);
  b.replaceChildren(icon('swap'),txt(t(on?'edition.classic':'edition.daily')));
  const navKeys={home:'tab.dashboard',card:'tab.transactions',plus:'daily.add',chart:'daily.analysis',more:'daily.more'};
  document.querySelectorAll('.sx-nav-btn').forEach(n=>n.replaceChildren(icon(n.dataset.sx),txt(t(navKeys[n.dataset.sx]))));
  b.title=on?'კლასიკურ ხედზე გადასვლა':'ახალ ხედზე გადასვლა';
  const active=route==='dashboard'?(page()==='analysis'?'chart':page()==='main'?'home':'more'):route==='transactions'?'card':'more';
  document.querySelectorAll('.sx-nav-btn').forEach(n=>{if(n.dataset.sx===active)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');});
}
function bankPanel(ctx) {
  const { month,categories,key,rerender:refresh }=ctx, f=funds(month,categories);
  const fields=f.banks.map(b=>[b,price(b.amount??'')]);
  const body=div('sx-form',note('შეიყვანე სამივე მიმდინარე ნაშთი დანაზოგის ანგარიშების გარეშე. თუ ანგარიშს არ იყენებ, ჩაწერე 0. გადატანილი და ჯერ ჩამოუჭრელი თანხა მხოლოდ ერთხელ აკლდება.'));
  for(const [b,i] of fields)body.append(field(personName(b.account)+' · '+stamp(b.at),i));
  body.append(line('გადასახადები',euro(f.rem.bills)),line('ყოველდღიური ბიუჯეტი',euro(f.rem.envelopes)),line('დარჩენილი დანაზოგი',euro(f.rem.savings)));
  const out=div('sx-sum');body.append(out);
  const values=()=>fields.map(([,i])=>decimal(i.value,true));
  const draw=()=>{const v=values();out.replaceChildren(line('დარჩება',v.every(Number.isFinite)?euro(v.reduce((a,x)=>a+x,0)-f.rem.total):'—'));};
  body.oninput=draw;draw();
  const {close}=openModal(body,{title:'ნაშთის შემოწმება'});
  body.append(div('btn-row',primary('ნაშთების განახლება',()=>{
    const val=values();
    if(!val.every(Number.isFinite))return toast('ჩაწერე სამივე ნაშთი','error');
    commit(key,(d,m)=>{
      if(JSON.stringify(m.bank)!==JSON.stringify(month.bank))throw Error('ნაშთი შეიცვალა, ხელახლა გახსენი.');
      fields.forEach(([b],i)=>setBankBalance(d,key,{account:b.account,amount:val[i]}));
    },close,refresh,false);
  })));
}
function holdings(ctx){
  const {month,categories,key,state}=ctx, f=funds(month,categories), p=period(state,key);
  const pending=state.templates.length && !monthIsPrepared(state,key) && state.settings.newMonthMode!=='auto';
  const hero=button('',()=>bankPanel(ctx),'sx-hero');
  const unknown=pending || f.available===null;
  hero.append(div('sx-flex',txt(t(unknown?'daily.due':'daily.cash')),icon('arrow')),
    txt(pending?'თვე მოსამზადებელია':euro(unknown?f.rem.total:f.available),'sx-total'),
    txt(pending?'შეამოწმე ანგარიშების ნაშთები':f.available===null?'ხელმისაწვდომი თანხა · ჩაწერე ნაშთები':(f.stale?'განაახლე ნაშთები · ':'სავარაუდო · ')+stamp(f.banks.map(b=>b.at).filter(Boolean).sort()[0]),'sx-small'),
    div('sx-hero-bottom',txt(formatDate(p.start).slice(0,5)+' – '+formatDate(p.end).slice(0,5)),txt(month.closedAt?'დახურულია':key===budgetMonthKey()?'დარჩა '+p.left+' დღე':monthLabel(key))));
  return hero;
}
function dailyBudgets(ctx){
  const {month,key,state,rerender:refresh,categories}=ctx;
  const envs=month.transactions.filter(isEnvelope);
  const panel=card('ყოველდღიური ბიუჯეტი');
  for(const t of envs){
    const x=pace(state,key,t), money=n=>formatMoney(n,t.currency,Number.isInteger(n)?0:2);
    const b=button('',()=>openEnvelopeDialog(t.id,refresh),'sx-env sx-'+x.risk);
    const pct=x.plan>0?Math.round(x.used/x.plan*100):0;
    const bar=div('sx-track',div('sx-fill'));bar.firstChild.style.width=Math.max(0,Math.min(100,pct))+'%';
    const track=div('sx-env-main',div('sx-flex',txt(t.name,'sx-bold'),txt(t.paid?'დახურულია':money(x.left),'sx-number')),bar,
      div('sx-flex sx-small',txt('დაიხარჯა '+pct+'%'),txt('სულ '+money(x.plan))));
    if (!t.paid && key===budgetMonthKey() && t.dailyHint!==false && x.left>=0) track.append(txt('დღეში ≈ '+money(Math.floor(100*x.left/Math.max(1,x.leftDays || x.length-x.elapsed+1))/100),'sx-small'));
    if(!t.paid && x.risk!=='ok') track.append(txt(x.risk==='over'?'გადაჭარბება '+money(-x.left):'ამ ტემპით დაგაკლდება ≈ '+money(Math.round(x.estimate-x.plan)),'sx-alert'));
    b.append(icon(envIcon(t)),track,icon('plus'));panel.append(b);
  }
  if(!envs.length)panel.append(note('ყოველდღიური ბიუჯეტი დაამატე შაბლონებიდან.'),button('შაბლონები',()=>navigate('templates')));
  const sp=computeMonthOverview(month,categories,ctx.settings);
  const people=div('sx-people');
  for(const person of ['giorgi','nino']){
    const paid=month.transactions.filter(t=>!isFromSavings(t)&&t.owner===person&&topIdOf(categories,t.categoryId)===FREE_BUCKET_ID)
      .reduce((v,t)=>v+txnPaidEur(t,month.exchangeRate),0);
    const value=sp[person].free-paid;
    const b=button('',()=>openModal(div('sx-form',line('ხელფასის განაწილებით',euro(sp[person].free)),line('პირადი ხარჯი',euro(paid)),line('დარჩა',euro(value)),
      note('ითვლება მხოლოდ ამ ადამიანზე ჩაწერილი თავისუფალი ფულის ხარჯები.')), {title:personName(person)}),'sx-person');
    b.append(txt(personName(person),'sx-small'),txt(euro(value),'sx-number'));people.append(b);
  }
  const personal=fold('პირადი ფული',people);
  personal.open=getUiPref('dailyPersonal',true);
  personal.ontoggle=()=>{if(personal.isConnected)setUiPref('dailyPersonal',personal.open);};
  panel.append(personal);
  const open=envs.filter(e=>!e.paid);
  const actions=div('sx-actions');
  if(open.length>1) actions.append(button('გადატანა',()=>openMoveBudgetDialog(key,open,month,refresh)));
  actions.append(button('გადახდა',unpaid));
  panel.append(actions);return panel;
}
function todayPanel(ctx){
  const {state,month,key,categories,rerender:refresh}=ctx;
  const items=calendarItems(month,categories,todayISO(),7);
  const panel=card('უახლოესი გადახდები');
  const list=div('card-list');
  if(items.length) for(const x of items.slice(0,3)){
    const label=x.daysTo<0?'ვადაგასული':x.daysTo===0?'დღეს':x.daysTo===1?'ხვალ':x.daysTo+' დღეში';
    list.append(entryRow(x.t,month,key,categories,refresh,{amountSub:label,cls:x.daysTo<=1?'row--warn':''}));
  } else panel.append(note('უახლოეს 7 დღეში ღია გადახდა არ ჩანს.'));
  if(items.length) panel.append(list);
  const rem=computeRemaining(month,categories);
  const sav=savingsLedger(state,key);
  panel.append(line('გადასახდელია',euro(rem.bills)),line('ამ თვეში გადადებულია',euro(sav.deposits)),line('სულ დანაზოგი',euro(sav.closing)));
  const n=unseen().length;
  panel.append(button(n?n+' ახალი ცვლილება':'ცვლილებების ისტორია',historyDialog,'btn btn--secondary sx-history'));
  return panel;
}
export function dailyHome(ctx){
  const n=unseen().length;
  const top=div('sx-stack',holdings(ctx));
  if(n)top.append(button(n+' ახალი ცვლილება',historyDialog,'sx-ping'));
  top.append(dailyBudgets(ctx));
  return [top,div('sx-stack',todayPanel(ctx),button('ფული და ანგარიშები',()=>section('money')),button('ყველა ბარათი',()=>section('all')))];
}
function ledgerCard(ctx){
  const {month,key,state,categories,rerender:refresh}=ctx, s=savingsLedger(state,key);
  const items=div('card-list');
  for(const t of s.entries)items.append(entryRow(t,month,key,categories,refresh));
  return card(t('daily.ledger'),line('თვის დასაწყისში',euro(s.opening)),line('გადავდეთ',euro(s.deposits)),
    line('გამოვიტანეთ',euro(s.withdrawals)),line('ცვლილება',euro(s.net),s.net<0?'text-danger':'text-success'),
    line('თვის ბოლოს',euro(s.closing),'sx-sum'),s.entries.length?fold('გადარიცხვები და ხარჯები',items):null);
}
function forecastCard(ctx){
  const rows=projection(ctx.state,ctx.key), max=Math.max(...rows.map(r=>r.costs)), top=rows.find(r=>r.costs===max);
  const chart=card(t('daily.outlook'),note('არჩეული თვიდან · არსებული გეგმით, შაბლონებითა და ჩაწერილი კურსით. ცვლად ხარჯზე გამოიყენება ბოლო გადახდების საშუალო.'),
    line('ყველაზე დიდი ხარჯი · '+monthLabel(top.key),euro(top.costs)),
    line('სავარაუდო დანაზოგი · '+monthLabel(rows.at(-1).key),euro(rows.at(-1).balance)));
  const deficits=rows.filter(r=>r.left<-.004);
  if(deficits.length) chart.append(note('დეფიციტი · '+deficits.map(r=>monthLabel(r.key)).join(', ')));
  const detail=div('sx-chart');
  for(const r of rows){
    const fill=div('sx-fill');fill.style.width=(max ? r.costs/max*100 : 0)+'%';
    const bar=div('sx-track',fill);
    const item=fold(monthLabel(r.key),line('შემოსავალი',euro(r.income)),line('ხარჯები',euro(r.costs)),
      line('გადასადები',euro(r.savings)),line('დარჩება',euro(r.left),r.left<0?'text-danger':''),
      r.rare.length?note('იშვიათი ხარჯები · '+r.rare.join(', ')):null);
    item.firstChild.append(bar,txt(euro(r.costs),r.left<0?'text-danger':'sx-number'));detail.append(item);
  }
  chart.append(detail,note('დანაზოგის შეფასება გულისხმობს ყველა დაგეგმილი შენატანის შესრულებას. დეფიციტი ცალკეა ნაჩვენები.'));
  return chart;
}
function paceCard(ctx){
  const c=card(t('daily.pace')), envs=ctx.month.transactions.filter(isEnvelope);
  const p=period(ctx.state,ctx.key);
  c.append(note('პერიოდის '+Math.round(p.fraction*100)+'% გავიდა. პროგნოზი მესამე დღიდან ითვალისწინებს ბოლო ექვსი თვის ხარჯვის ტემპსაც, თუ მონაცემები არის.'));
  if(!envs.length) c.append(note('ამ თვეში ყოველდღიური ბიუჯეტი ჯერ არ არის.'));
  for(const t of envs) {
    const x=pace(ctx.state,ctx.key,t), money=n=>formatMoney(n,t.currency);
    c.append(line(t.name,money(x.used)+' / '+money(x.plan)),
      note(t.paid?'დახურულია':x.estimate===null?'პროგნოზისთვის ჯერ ადრეა': 'სავარაუდო ხარჯი '+money(x.estimate)+' · წინა თვეები '+x.samples),
      txt(x.risk==='over'?'გადაჭარბებულია':x.risk==='warn'?'მოსალოდნელი გადაჭარბება '+money(x.estimate-x.plan):'გეგმის ფარგლებში','sx-'+x.risk));
  }
  return c;
}
function georgiaCard(ctx){
  const {month,key,categories,rerender:refresh}=ctx, totals=transferTotals(month,categories);
  const gel=price(totals.due || ''), rate=price(month.exchangeRate), fee=price(0), result=div('sx-sum');
  const account=select(['shared','giorgi','nino'].map(a=>[a,personName(a)]));
  const cats=select(categories.filter(c=>!isSavingsTxn({categoryId:c.id},categories)).map(c=>[c.id,c.name]));
  const save=button('გადახდილი საკომისიოს ჩაწერა',()=>{
    const cost=decimal(fee.value);
    if(!(cost>0)) return toast('ჩაწერე საკომისიო ევროში','error');
    if(!window.confirm('მხოლოდ '+euro(cost)+' საკომისიო დაემატება. გადარიცხვა ცალკე მონიშნე. გაგრძელება?'))return;
    commit(key,(d,m)=>{
      addExpense(d,key,{name:'გადარიცხვის საკომისიო',amount:cost,account:account.value,categoryId:cats.value,toGeorgia:true});
      m.transactions.at(-1).transferFee=true;
    },()=>{},refresh);
  });
  const draw=()=>{
    const g=decimal(gel.value), r=Number(rate.value.replace(',','.')), f=decimal(fee.value,true);
    result.replaceChildren();
    if(!(g>0 && r>0 && Number.isFinite(r) && f>=0)) { result.append(note('ჩაწერე ლარის თანხა და კურსი.'));return; }
    result.append(line('გადასარიცხი',euro(g/r)),line('სულ საკომისიოთი',euro(g/r+f)));
  };
  [gel,rate,fee].forEach(i=>i.oninput=draw);draw();
  return card(t('daily.transfer'),field('საჭირო თანხა ₾',gel),div('field-row',field('კურსი · ₾',rate),field('საკომისიო €',fee)),result,
    note('გამოთვლა თვის კურსს არ ცვლის.'),line('₾-ში გადახდების ფასი',euro(totals.paid)),
    line('თვის საკომისიო',euro(totals.fees)),line('სხვაობა თვის კურსთან',euro(totals.delta)),
    fold('საკომისიოს დამატება',field('ანგარიში',account),field('კატეგორია',cats),save));
}
export function dailyTools(ctx,section){
  if(section==='analysis')return [ledgerCard(ctx),paceCard(ctx),forecastCard(ctx),georgiaCard(ctx)];
  if(section==='money')return [holdings(ctx),georgiaCard(ctx)];
  return [];
}
