import { el, toast, openModal, whenHistorySettled, formatDate } from './ui.js';
import { getState, updateState } from './state.js';
import { getUiPref, monthLabel } from './monthNav.js';
import { formatMoney } from './calc.js';
export const daily = () => getUiPref('edition', 'classic') === 'daily';
export const euro = n => formatMoney(n, 'EUR', Number.isInteger(n) ? 0 : 2);
export const div = (cls,...kids) => el('div',{class:cls}, kids);
export const txt = (text,cls='') => el('span',{class:cls,text});
export const note = t => el('p',{class:'sx-note',text:t});
export const field = (label,control) => el('label',{class:'field'},[txt(label),control]);
export const input = (v='',attrs={}) => el('input',{ type:'text',value:String(v),...attrs });
export const price = (value='') => input(value,{inputmode:'decimal',placeholder:'0,00'});
export const select = options => el('select',{},options.map(([value,text])=>el('option',{value,text})));
export const line = (label,value,cls='') => div('sx-line '+cls,txt(label),txt(value,'sx-number'));
export const card = (title, ...kids) => div('card sx-card',el('h2',{text:title}),...kids);
export const fold = (label,...kids) => el('details',{class:'sx-fold'},[el('summary',{text:label}),...kids]);
export const button = (label,onclick,cls='btn btn--secondary') => el('button',{class:cls,type:'button',text:label,onclick});
export const primary = (label,onclick) => button(label,onclick,'btn btn--primary');
export const stamp = at => at ? formatDate(at.slice(0,10))+' · '+new Date(at).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'}) : '—';
export function guard(key) {
  return !getState().months[key]?.closedAt || window.confirm(monthLabel(key)+' უკვე დახურულია. ამ თვეში ჩანაწერის დამატება ნამდვილად გინდა?');
}
export function commit(key, change, close, refresh, guardClosed=true) {
  try {
    if (guardClosed && !guard(key)) return;
    updateState(d => { if (!d.months[key]) throw Error('თვე აღარ არის.'); change(d,d.months[key]); return d; });
    close(); refresh(); toast('შენახულია ✓');
  } catch(e) { toast(e.message,'error'); }
}
export function menu(title, items) {
  const box=div('sx-menu');
  const { close }=openModal(box,{title});
  for (const [label,action,symbol] of items) {
    const b=button(label,()=>{close();whenHistorySettled(action);},'sx-choice');
    b.prepend(icon(symbol || 'dot')); b.append(icon('arrow')); box.append(b);
  }
}
const paths = {
  home:'M3 10 12 3 21 10V21H15V14H9V21H3Z',
  card:'M3 5H21V19H3Z M3 10H21 M7 15H11',
  plus:'M12 5V19M5 12H19',
  chart:'M4 20V12M12 20V4M20 20V8',
  more:'M3 6H21M3 12H21M3 18H21',
  eye:'M2 12Q12 -3 22 12Q12 27 2 12Z M15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12',
  arrow:'M9 5 16 12 9 19', dot:'M19 12A7 7 0 1 1 5 12A7 7 0 1 1 19 12',
  chat:'M3 4H21V17H10L5 21V17H3Z M7 9H17M7 12H13',
  history:'M3 10A9 9 0 1 1 5 18 M3 4V10H9M12 7V12L16 14',
  swap:'M3 7H21L17 3M21 17H3L7 21', check:'M4 12 10 18 20 6',
  receipt:'M5 2H19V22L15 19L12 22L9 19L5 22Z M9 7H15M9 11H15M9 15H12',
  bank:'M2 9 12 3 22 9ZM5 12V18M12 12V18M19 12V18M3 21H21',
  savings:'M3 7H19V20H3ZM3 7V5L16 2V7M21 11H14V16H21Z',
  cart:'M2 4H5L8 16H19L22 8H6M10 20H10.2M18 20H18.2',
  fuel:'M3 21H15M5 21V3H14V21M5 10H14M14 13Q18 12 18 16V17A2 2 0 0 0 22 17V9L18 5',
  list:'M4 4H20V20H4Z M8 9H16 M8 14H16'
};
export function icon(name) {
  const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg'), path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('class','sx-icon'); svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',paths[name] || paths.dot);svg.appendChild(path);return svg;
}
