import { getState } from './state.js';
import { monthLabel } from './monthNav.js';
import { isEnvelope, isSavingsTxn } from './calc.js';
import { addExpense, envelopeSpend, markPaid } from './actions.js';
import { activeProvider } from './ai.js';
import { el, openModal, toast, formatDate } from './ui.js';
import { personName } from './texts.js';
import { cents, decimal, iso, parseBank, reconcile, scanReceipt } from './imports.js';
import { div, txt, note, field, price, input, select, button, primary, euro, commit, line } from './dailyKit.js';
import { period } from './outlook.js';

const accounts = () => select(['shared','giorgi','nino'].map(a=>[a,personName(a)]));
const error = s => toast(s,'error');
function options(key, account) {
  const state=getState(), m=state.months[key];
  const envs=m.transactions.filter(t=> isEnvelope(t) && !t.paid && t.currency==='EUR' && (!account || (t.account || 'shared')===account));
  const cats=state.categories.filter(c=>!isSavingsTxn({categoryId:c.id},state.categories));
  return [...envs.map(t=>['env:'+t.id,'ბიუჯეტი · '+t.name]),...cats.map(c=>['cat:'+c.id,'ხარჯი · '+c.name])];
}
function writePurchase(d,key,row,dest,account) {
  const id=dest.slice(4), m=d.months[key];
  if (!dest || !row.label.trim() || !iso(row.date) || !Number.isFinite(row.amount) || row.amount<=0) throw Error('შეამოწმე სახელი, თარიღი, კატეგორია და თანხა.');
  if (dest.startsWith('env:')) {
    const t=m.transactions.find(x=>x.id===id);
    if (!t || t.paid || t.currency!=='EUR' || (t.account || 'shared')!==account) throw Error('ბიუჯეტი შეიცვალა. გადაამოწმე ანგარიში.');
    envelopeSpend(d,key,{envelopeId:id,amount:row.amount,note:row.label});
    t.spends.at(-1).date=row.date;
  } else addExpense(d,key,{name:row.label,amount:row.amount,date:row.date,categoryId:id,account});
}
const within = (p,date) => date>=p.start && date<p.next;
function assertFresh(key,snapshot) {
  if (JSON.stringify(getState().months[key])!==snapshot) throw Error('მონაცემები შეიცვალა. შედარება ხელახლა გახსენი.');
}

export function bankDialog(key, refresh) {
  const picker=input('',{type:'file',accept:'.csv,.txt,text/csv'}), account=accounts(), review=div('sx-review');
  if (!getState().months[key]) return error('ჯერ მთავარ გვერდზე აირჩიე თვე.');
  const box=div('sx-form',note('მხოლოდ EUR-ის გასული ოპერაციები. ფაილი ამ მოწყობილობაზე მუშავდება. აირჩიე საკუთარი ანგარიში და გადაამოწმე თითოეული ჩანაწერი.'),
    field('ანგარიში',account),field('ბანკის CSV ფაილი',picker),review);
  const {close}=openModal(box,{title:'ამონაწერი · '+monthLabel(key)});
  let parsed=null;
  picker.onchange=async()=>{
    parsed=null;review.replaceChildren();
    const file=picker.files[0]; if (!file) return;
    try {
      if (file.size>4000000) throw Error('აირჩიე ერთი თვის ამონაწერი 4 მბ-მდე.');
      const bytes=await file.arrayBuffer();
      let text;
      try { text=new TextDecoder('utf-8',{fatal:true}).decode(bytes); } catch { text=new TextDecoder('windows-1252').decode(bytes); }
      parsed=parseBank(text);draw();
    } catch(e) { review.replaceChildren(note(e.message)); }
  };
  account.onchange=draw;
  function draw(){
    review.replaceChildren();if (!parsed) return;
    const state=getState(), m=state.months[key], p=period(state,key), snap=JSON.stringify(m);
    const valid=parsed.rows.filter(r=>within(p,r.date));
    const rows=reconcile(valid,m,account.value);
    const labels={match:'ემთხვევა',pending:'დაგეგმილია',different:'თანხა განსხვავდება',new:'ახალია',duplicate:'შესაძლო დუბლიკატი'};
    review.append(note(formatDate(p.start)+' – '+formatDate(p.end)+' · გამოტოვებული '+(parsed.skipped+parsed.rows.length-valid.length)));
    for (const [type,label] of Object.entries(labels)) review.append(line(label,String(rows.filter(r=>r.type===type).length)));
    if (!rows.length) return;
    if (rows.length>600) { review.append(note('აირჩიე უფრო მოკლე პერიოდი, მაქსიმუმ 600 ოპერაცია.'));return; }
    const save=primary('შენახვა',()=>{
      const selected=controls.filter(c=>c.action.value);
      if (!selected.length) return;
      commit(key,(d,m)=>{
        assertFresh(key,snap);
        const ids=new Set();
        for (const {row,action,label} of selected) {
          if (action.value==='settle') {
            const id=row.candidate.id, t=m.transactions.find(t=>t.id===id);
            if (!t || t.paid || t.currency!=='EUR' || ids.has(id)) throw Error('ერთი ხარჯის ორჯერ მონიშვნა არ შეიძლება.');
            ids.add(id);markPaid(d,key,{txnId:id,amount:row.amount});t.paidAt=row.date;
          } else writePurchase(d,key,{...row,label:label.value},action.value,account.value);
        }
      },close,refresh);
    });
    const count=()=>{ const n=controls.filter(x=>x.action.value).length;save.textContent='დადასტურება და შენახვა · '+n;save.disabled=!n; };
    const choices=options(key,account.value);
    const controls=rows.map(row=>{
      const c=row.candidate;
      const item=div('sx-item',line(formatDate(row.date)+' · '+labels[row.type],euro(row.amount)),txt(row.label));
      if(c) item.append(note('SalEx · '+c.label+' · '+euro(c.amount)));
      const settle=c && !c.paid && c.currency==='EUR' ? [['settle','გადახდილია · '+c.label]] : [];
      const action=select([['','გამოტოვება'],...settle,...choices]);
      const label=input(row.label,{maxlength:80,'aria-label':'შესანახი სახელი'});
      label.hidden=true;
      action.onchange=()=>{ label.hidden=!action.value || action.value==='settle';count(); };
      item.append(field('მოქმედება',action),label);
      review.append(item);return {row,action,label};
    });
    review.append(div('btn-row',save));count();
  }
}

async function photoData(file) {
  if (!file || file.size>18000000 || !file.type.startsWith('image/')) throw Error('აირჩიე ქვითრის ფოტო 18 მბ-მდე.');
  const img=await createImageBitmap(file);
  const scale=Math.min(1,2000/Math.max(img.width,img.height)), c=document.createElement('canvas');
  c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);
  const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);img.close();
  return c.toDataURL('image/jpeg',0.87).split(',')[1];
}
export function receiptDialog(key,refresh) {
  if (!getState().months[key]) return error('ჯერ მთავარ გვერდზე აირჩიე თვე.');
  const provider=activeProvider(), chosen=provider.base+'|'+provider.model;
  const file=input('',{type:'file',accept:'image/*'}), preview=el('img',{class:'sx-preview',alt:'ქვითარი',hidden:''});
  const result=div('sx-review'), abort=new AbortController();
  const send=primary('ფოტოს გაგზავნა და ამოცნობა',async()=>{
    send.disabled=file.disabled=manual.disabled=true; result.replaceChildren(note('ქვითარს ვკითხულობ…'));
    const timer=setTimeout(()=>abort.abort(),60000);
    try {
      const data=await scanReceipt(await photoData(file.files[0]),abort.signal,chosen);
      if (!abort.signal.aborted) draw(data);
    } catch(e) { result.replaceChildren(note(abort.signal.aborted?'დრო ამოიწურა. გახსენი თავიდან.':e.message)); }
    finally {clearTimeout(timer);send.disabled=file.disabled=manual.disabled=false;}
  });
  const manual=button('ხელით განაწილება',()=>draw({shop:'',date:'',total:'',groups:[{name:'',amount:''}]}));
  const box=div('sx-form',note('გაგზავნისას ფოტოს მიიღებს '+provider.model+' ('+provider.base+'). შესაძლოა ჩამოგეჭრას API-ის საფასური. დაფარე პირადი დეტალები. SalEx ფოტოს არ ინახავს.'),
    field('ფოტო ან კამერა',file),preview,send,manual,result);
  let url;
  const {close}=openModal(box,{title:'ქვითარი · '+monthLabel(key),onClose:()=>{abort.abort();if(url)URL.revokeObjectURL(url);}});
  if (!provider.key) send.before(note('ფოტოსთვის ასისტენტში დააყენე მოდელი, რომელსაც სურათის წაკითხვა შეუძლია.'));
  send.disabled=true;
  file.onchange=()=>{
    if(url)URL.revokeObjectURL(url);
    const f=file.files[0];preview.hidden=!f;send.disabled=!f||!provider.key;result.replaceChildren();
    if(f)preview.src=url=URL.createObjectURL(f);
  };
  function draw(data) {
    const shop=input(data.shop,{maxlength:60}), date=input(data.date,{type:'date'}), total=price(data.total || ''), account=accounts();
    const groups=div('sx-review'), summary=note(''), p=period(getState(),key);
    const snap=JSON.stringify(getState().months[key]);
    const save=primary('დადასტურება და შენახვა',()=>{
      commit(key,d=>{
        assertFresh(key,snap);
        if (!check() || !shop.value.trim() || !within(p,iso(date.value))) throw Error('შეამოწმე მაღაზია, თვე და ჯამი.');
        for(const x of items) writePurchase(d,key,{label:shop.value.trim()+' · '+x.name.value.trim(),date:date.value,amount:decimal(x.amount.value)},x.dest.value,account.value);
      },close,refresh);
    });
    const items=[];
    function check(){
      const sum=items.reduce((a,x)=>a+cents(decimal(x.amount.value)),0);
      const ok=items.length>0 && items.every(x=>x.name.value.trim() && x.dest.value) && sum===cents(decimal(total.value));
      summary.textContent='განაწილდა '+(Number.isFinite(sum)?euro(sum/100):'—')+(ok?' ✓':' · შეამოწმე ჯამი და კატეგორიები');
      save.disabled=!ok;return ok;
    }
    function add(x){
      const name=input(x.name,{placeholder:'რა იყიდე'}), amount=price(x.amount || '');
      const dest=select([['','აირჩიე ბიუჯეტი ან კატეგორია'],...options(key,account.value)]);
      const item={name,amount,dest};items.push(item);
      const row=div('sx-item',field('ჯგუფი',name),field('თანხა €',amount),dest,button('ჯგუფის ამოღება',()=>{items.splice(items.indexOf(item),1);row.remove();check();},'btn btn--ghost'));
      groups.append(row);check();
    }
    account.onchange=()=>{ for(const x of items) x.dest.replaceChildren(...select([['','აირჩიე'],...options(key,account.value)]).children);check(); };
    result.oninput=check;result.onchange=check;
    result.replaceChildren(note('შეადარე ქვითარს. თითოეული ჯგუფისთვის აირჩიე ერთი ბიუჯეტი ან კატეგორია. '+formatDate(p.start)+' – '+formatDate(p.end)),
      field('მაღაზია',shop),field('თარიღი',date),field('ქვითრის ჯამი €',total),field('ანგარიში',account),groups,
      button('＋ ჯგუფი',()=>add({name:'',amount:''})),summary,div('btn-row',save));
    data.groups.forEach(add);
  }
}
