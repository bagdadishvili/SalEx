// richtext.js — an assistant's answer as readable text (v27): paragraphs, bold, lists, small
// tables and code. Builds DOM nodes from plain text only — nothing in the answer can become HTML.

const node = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

/** **bold**, __bold__ and `code` inside a line; everything else stays as written. */
function inline(parent, text) {
  const re = /\*\*(\S(?:[^*]*\S)?)\*\*|__(\S(?:[^_]*\S)?)__|`([^`\n]+)`/g;
  let at = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > at) parent.appendChild(document.createTextNode(text.slice(at, m.index)));
    parent.appendChild(m[3] !== undefined ? node('code', '', m[3]) : node('strong', '', m[1] || m[2]));
    at = m.index + m[0].length;
  }
  if (at < text.length) parent.appendChild(document.createTextNode(text.slice(at)));
  return parent;
}

const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
const isRow = (l) => /^\s*\|.*\|\s*$/.test(l || '');
const isRule = (l) => /^\s*\|[\s:|-]+\|\s*$/.test(l || '') && l.includes('-');
const BULLET = /^(\s*)[-*•]\s+(.*)$/;
const NUMBER = /^(\s*)(\d+)[.)]\s+(.*)$/;

function table(rows) {
  const wrap = node('div', 'rich__table');
  const t = node('table');
  rows.forEach((r, i) => {
    const tr = node('tr');
    r.forEach(c => tr.appendChild(inline(node(i === 0 ? 'th' : 'td'), c)));
    t.appendChild(tr);
  });
  wrap.appendChild(t);
  return wrap;
}

/** text → a <div class="rich"> with its blocks. */
export function richText(text) {
  const root = node('div', 'rich');
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  let para = [];
  const flush = () => {
    if (para.length) root.appendChild(inline(node('p'), para.join('\n')));
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*```/.test(l)) {
      flush();
      const code = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      root.appendChild(node('pre', '', code.join('\n')));
    } else if (isRow(l) && isRule(lines[i + 1])) {
      flush();
      const rows = [cells(l)];
      i++;
      while (isRow(lines[i + 1])) rows.push(cells(lines[++i]));
      root.appendChild(table(rows));
    } else if (BULLET.test(l) || NUMBER.test(l)) {
      flush();
      const numbered = NUMBER.test(l);
      const list = node(numbered ? 'ol' : 'ul');
      if (numbered) list.start = Number(NUMBER.exec(l)[2]);
      let last = null;
      for (; i < lines.length; i++) {
        const b = BULLET.exec(lines[i]), n = NUMBER.exec(lines[i]);
        const hit = numbered ? n : b;
        if (hit && (hit[1].length < 2 || !last)) { last = inline(node('li'), hit[hit.length - 1]); list.appendChild(last); }
        else if (last && (b || n)) { // one level deeper
          let sub = last.querySelector('ul');
          if (!sub) { sub = node('ul'); last.appendChild(sub); }
          sub.appendChild(inline(node('li'), (b || n)[(b || n).length - 1]));
        } else if (last && /^\s{2,}\S/.test(lines[i])) { last.appendChild(document.createTextNode(' ')); inline(last, lines[i].trim()); }
        else break;
      }
      i--;
      root.appendChild(list);
    } else if (/^\s*#{1,6}\s+/.test(l)) {
      flush();
      root.appendChild(inline(node('p', 'rich__head'), l.replace(/^\s*#{1,6}\s+/, '').replace(/\*\*/g, '')));
    } else if (/^\s*([-*_])\1{2,}\s*$/.test(l)) flush();
    else if (!l.trim()) flush();
    else para.push(l);
  }
  flush();
  return root;
}
