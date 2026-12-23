// The chat: comic-book balloons next to the stickman, only there when the user opens it. Closed, just one card shows when
// something needs the user (a question, a choice, a long answer) and goes away again. Everything around the balloons is glass.
import type { CardItem, CouchApi, GuyState } from '../electron/preload';

const api = (window as unknown as { couch: CouchApi }).couch;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const log = $<HTMLOListElement>('log');
const form = $<HTMLFormElement>('ask');
const input = $<HTMLInputElement>('askText');
const stop = $<HTMLButtonElement>('stop');
const KEEP = 40;

type Kind = 'him' | 'you' | 'steps' | 'dots';

/** One balloon at the bottom of the strip. */
function balloon(kind: Kind, ...content: (Node | string)[]): HTMLLIElement {
  const li = document.createElement('li');
  li.className = `msg hit ${kind}`;
  li.append(...content);
  log.append(li);
  while (log.childElementCount > KEEP) log.firstElementChild!.remove();
  if (dots) log.append(dots); // "thinking" always stays last
  wake();
  log.scrollTop = log.scrollHeight;
  return li;
}

// ---------- quiet mode: after a while only the last balloon stays, the older ones come back when the mouse is near ----------

let quiet = 0;
function wake() {
  document.body.classList.remove('quiet');
  clearTimeout(quiet);
  quiet = window.setTimeout(() => document.body.classList.add('quiet'), 25_000);
}

// ---------- the one card that shows while the chat is closed ----------

let chatOpen = false;
let card: HTMLLIElement | null = null;
let cardTimer = 0;

/** readMs = goes away by itself after that. 0 = stays until it is answered or closed. */
function present(li: HTMLLIElement, readMs: number) {
  card?.classList.remove('card');
  card = li;
  li.classList.add('card');
  const x = button('✕', dismiss, 'close');
  x.setAttribute('aria-label', 'Close');
  li.append(x);
  clearTimeout(cardTimer);
  if (!readMs) return;
  const later = () => (cardTimer = window.setTimeout(() => (li.matches(':hover') ? later() : dismiss()), readMs));
  later();
}

function dismiss() {
  clearTimeout(cardTimer);
  if (asking) return answer(false); // closing the question is a no, and closes the card
  card?.classList.remove('card');
  card?.querySelector('.close')?.remove();
  card = null;
  api.send({ c: 'cardGone' });
}

// ---------- his steps: one caption box per task, a line per step, a tick when the next one starts ----------

let steps: HTMLUListElement | null = null;
function step(text: string) {
  if (!steps) balloon('steps', (steps = document.createElement('ul')));
  steps!.lastElementChild?.classList.remove('now');
  const li = document.createElement('li');
  li.className = 'now';
  li.textContent = text;
  steps!.append(li);
  wake();
  log.scrollTop = log.scrollHeight;
}
function endSteps() {
  steps?.lastElementChild?.classList.remove('now');
  steps = null;
}

let dots: HTMLLIElement | null = null;
function thinking(on: boolean) {
  if (on === !!dots) return;
  if (!on) return void (dots?.remove(), (dots = null));
  const li = balloon('dots', ...[0, 1, 2].map(() => document.createElement('i')));
  li.setAttribute('aria-label', 'Thinking');
  dots = li;
}

function button(label: string, onClick: () => void, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener('click', onClick);
  return b;
}

/** Paragraphs, and "- " / "1. " lines as real lists. Text only, never innerHTML. */
function answerBody(title: string, body: string) {
  const li = document.createElement('div');
  li.className = 'answer';
  const h = document.createElement('h2');
  h.textContent = title;
  li.append(h);
  let list: HTMLUListElement | HTMLOListElement | null = null;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) {
      list = null;
      continue;
    }
    const m = /^(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (m) {
      if (!list || (m[1] ? list.tagName !== 'OL' : list.tagName !== 'UL')) li.append((list = document.createElement(m[1] ? 'ol' : 'ul')));
      const item = document.createElement('li');
      item.textContent = m[2];
      list.append(item);
    } else {
      list = null;
      const p = document.createElement('p');
      p.textContent = line;
      li.append(p);
    }
  }
  return li;
}

/** A result set. While picking, each card has a Pick button and the set ends with "None of these". */
function resultSet(items: CardItem[], picking: boolean) {
  const li = document.createElement('div');
  li.className = picking ? 'set' : 'set done';
  const ol = document.createElement('ol');
  const pick = (i: number) => {
    if (li.classList.contains('done')) return;
    li.classList.add('done');
    api.send({ c: 'pick', index: i });
    // Only the choice stays: the other options go away.
    const note = document.createElement('p');
    note.className = 'picked';
    note.textContent = i < 0 ? 'None of these.' : 'You picked this one.';
    dismiss();
    const keep = i < 0 ? [] : [ol.children[i]];
    ol.replaceChildren(...keep);
    li.querySelector(':scope > button')?.remove();
    li.prepend(note);
  };
  items.forEach((it, i) => {
    const row = document.createElement('li');
    const h = document.createElement('h2');
    // Real type up front: "pdf", "video", "song", "link". Files show their extension.
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = it.kind === 'file' ? (/\.([a-z0-9]{1,5})$/i.exec(it.title)?.[1] ?? 'file') : it.kind;
    h.append(kind, `${i + 1}. ${it.title}`);
    const d = document.createElement('p');
    d.className = 'muted';
    d.textContent = it.detail;
    if (it.thumb?.startsWith('https://i.ytimg.com/')) {
      const img = document.createElement('img');
      img.className = 'thumb';
      img.src = it.thumb;
      img.alt = '';
      img.loading = 'lazy';
      row.append(img);
    }
    row.append(h, d);
    if (it.snippet) {
      const s = document.createElement('p');
      s.className = 'snippet';
      s.textContent = it.snippet;
      row.append(s);
    }
    const bar = document.createElement('div');
    bar.className = 'bar';
    if (picking) bar.append(button('Pick', () => pick(i), 'yes'));
    if (it.kind === 'file')
      bar.append(
        button('Open', () => api.send({ c: 'cardAction', key: it.key, action: 'open' })),
        button('Show in folder', () => api.send({ c: 'cardAction', key: it.key, action: 'reveal' })),
        button('Copy path', () => api.send({ c: 'cardAction', key: it.key, action: 'copyPath' })),
      );
    if (bar.childElementCount) row.append(bar);
    ol.append(row);
  });
  li.append(ol);
  if (picking) li.append(button('None of these', () => pick(-1)));
  return li;
}

// ---------- the Yes/No question ----------

let asking: { id: string; li: HTMLLIElement } | null = null;

function answer(yes: boolean) {
  if (!asking) return; // already answered: only the first tap counts
  api.send({ c: 'confirm', id: asking.id, yes });
  closeAsk(yes ? 'You said yes.' : 'You said no.');
}

function closeAsk(note = 'Not answered.') {
  if (!asking) return;
  const p = document.createElement('p');
  p.className = 'muted';
  p.textContent = note;
  asking.li.classList.remove('open');
  asking.li.removeAttribute('id');
  asking.li.querySelector('.choice')!.replaceWith(p);
  asking.li.querySelector('.shot')?.remove();
  asking = null;
  dismiss();
}

function ask(ev: { id: string; action: string; source: string; dest: string; size: string; image?: string }) {
  closeAsk();
  const h = document.createElement('h2');
  h.textContent = ev.action;
  const facts = [ev.source !== '-' && ev.source, ev.dest !== '-' && `to ${ev.dest}`, ev.size !== '-' && ev.size].filter((x): x is string => !!x);
  const where = document.createElement('p');
  where.textContent = facts.join('\n');
  const parts: Node[] = [h, where];
  if (ev.image?.startsWith('data:image/')) {
    const img = document.createElement('img');
    img.className = 'shot';
    img.src = ev.image;
    img.alt = 'Your screen right now';
    parts.push(img);
  }
  const row = document.createElement('div');
  row.className = 'choice';
  const no = button('No', () => answer(false));
  row.append(button('Yes', () => answer(true), 'yes'), no);
  const li = balloon('him', ...parts, row);
  li.id = 'confirm';
  li.classList.add('open');
  li.setAttribute('role', 'alertdialog');
  li.setAttribute('aria-label', ev.action);
  asking = { id: ev.id, li };
  present(li, 0);
  no.focus(); // a stray Enter must never approve: Yes is a deliberate click
}
window.addEventListener('keydown', (e) => e.key === 'Escape' && (card ? dismiss() : input.blur()));

// ---------- typing and talking ----------

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value.trim();
  input.value = '';
  if (text) api.send({ c: 'text', text });
});
stop.addEventListener('click', () => api.send({ c: 'stop' }));

// ---------- glass: only the solid parts take the mouse ----------

let hit = false;
let working = false; // he is using the mouse himself: only Stop and the open question may catch a click
function mouseAt(x: number, y: number) {
  const el = x < 0 ? null : document.elementFromPoint(x, y);
  const over = !!el?.closest(working ? '#stop, #confirm' : '.hit');
  if (over && !working) wake();
  if (over === hit) return;
  hit = over;
  api.send({ c: 'hit', over });
}

let undo: HTMLButtonElement | null = null;
const BUSY: GuyState[] = ['thinking'];

api.on((ev) => {
  switch (ev.t) {
    case 'you':
      endSteps();
      return void balloon('you', ev.text);
    case 'say':
      endSteps();
      thinking(false);
      return void balloon('him', ev.text);
    case 'status':
      thinking(false);
      return step(ev.text);
    case 'state':
      return thinking(BUSY.includes(ev.state));
    case 'card':
      return present(balloon('him', answerBody(ev.title, ev.body)), Math.min(60_000, 10_000 + ev.body.length * 60));
    case 'cards': {
      if (!ev.items.length) return;
      const li = balloon('him', resultSet(ev.items, ev.picking));
      present(li, ev.picking ? 0 : 20_000);
      if (ev.picking) li.querySelector<HTMLButtonElement>('.yes')?.focus();
      return;
    }
    case 'undo':
      undo?.closest('li')?.remove();
      undo = null;
      if (ev.on) balloon('him', (undo = button('Undo last file change', () => api.send({ c: 'undo' }))));
      return;
    case 'confirm':
      thinking(false);
      return ask(ev);
    case 'closeConfirm':
      return closeAsk();
    case 'listen':
      input.placeholder = ev.on ? 'Listening...' : 'Tell me what to do';
      return;
    case 'talk':
      chatOpen = ev.open;
      document.body.classList.toggle('peek', !chatOpen);
      return;
    case 'openInput':
      wake();
      return input.focus();
    case 'mouse':
      return mouseAt(ev.x, ev.y);
    case 'working':
      working = ev.on;
      stop.hidden = !ev.on;
      if (hit) (hit = false), api.send({ c: 'hit', over: false });
      return;
    case 'dock':
      document.body.classList.toggle('right', ev.side === 'right');
      document.body.classList.toggle('no-tail', !ev.tail);
      return;
  }
});
api.send({ c: 'talkReady' });
