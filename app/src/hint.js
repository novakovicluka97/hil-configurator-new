// The small blue "i" next to a label. It holds an explanation that would otherwise stand on the page all the time.
//   mouse      shows it while the pointer is on the button or on the text; a click keeps it open
//   touch      a tap opens it, a tap elsewhere closes it
//   keyboard   Tab to the button shows it, Esc closes it
// Only explanations go in here. A warning, an error or something the person has to do stays on the page.
// Never put the button inside a <label>: a click on the label would then press the button and not the field.
// The styles (.with-hint, .hint-i, .hint-pop) stand twice, in index.html and in admin/admin.css. Keep the two the same.

const GAP = 6, EDGE = 8;                       // pixels: from the button to the text, and from the text to the edge of the screen
// a list that is drawn again takes its buttons with it: the open text then goes too
const gone = new MutationObserver(() => { if (owner && !owner.isConnected) close(); });
let pop = null, owner = null, pinned = false, timer = 0;

const later = (ms, run) => { clearTimeout(timer); timer = setTimeout(run, ms); };
const mouse = (e) => e.pointerType === 'mouse';

function place() {
  if (!owner) return;
  const b = owner.getBoundingClientRect();
  if (!owner.isConnected || !b.width || b.bottom < 0 || b.top > innerHeight) { close(); return; }
  const w = pop.offsetWidth, t = pop.offsetHeight, below = b.bottom + GAP;
  pop.style.left = `${Math.max(EDGE, Math.min(b.left - 12, innerWidth - w - EDGE))}px`;
  pop.style.top = `${below + t > innerHeight - EDGE && b.top - GAP - t >= EDGE ? b.top - GAP - t : below}px`;
}

/** It leaves the timer alone: another hint may be about to open. */
function close() {
  if (!owner) return;
  owner.setAttribute('aria-expanded', 'false');
  owner.removeAttribute('aria-describedby');
  owner = null; pinned = false; pop.hidden = true;
  gone.disconnect();
}

function open(button, text) {
  clearTimeout(timer);
  if (owner !== button) close();
  if (!pop) {
    pop = document.createElement('div');
    pop.className = 'hint-pop'; pop.id = 'hint-pop'; pop.setAttribute('role', 'tooltip');
    pop.addEventListener('pointerenter', () => clearTimeout(timer));
    pop.addEventListener('pointerleave', (e) => { const b = owner; if (mouse(e) && !pinned) later(150, () => { if (owner === b) close(); }); });
    document.addEventListener('pointerdown', (e) => { if (owner && !pop.contains(e.target) && !owner.contains(e.target)) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && owner) { e.stopPropagation(); close(); } }, true);
    addEventListener('scroll', place, true);
    addEventListener('resize', place);
    document.body.append(pop);
  }
  owner = button;
  pop.replaceChildren(...text.split('\n').map((t) => Object.assign(document.createElement('p'), { textContent: t })));
  pop.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  button.setAttribute('aria-describedby', pop.id);
  gone.observe(document.body, { childList: true, subtree: true });
  place();
}

/**
 * The button. about: the label it stands next to, for screen readers. text: the explanation; a new line starts a new paragraph.
 * `button.tell(text)` changes the text later. Without a text the button is not shown.
 */
export function hintButton(about, text = '') {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'hint-i';
  b.setAttribute('aria-label', `Info: ${about}`);
  b.setAttribute('aria-expanded', 'false');
  b.tell = (t) => { text = t; b.hidden = !t; if (owner === b) { if (t) open(b, t); else close(); } };
  b.tell(text);
  b.addEventListener('pointerenter', (e) => { if (mouse(e) && owner !== b) later(100, () => open(b, text)); });
  b.addEventListener('pointerleave', (e) => { if (mouse(e) && !(pinned && owner === b)) later(150, () => { if (owner === b) close(); }); });
  b.addEventListener('focus', () => { if (b.matches(':focus-visible')) open(b, text); });
  b.addEventListener('blur', () => { if (owner === b) close(); });
  b.addEventListener('click', () => { if (owner === b && pinned) close(); else { open(b, text); pinned = true; } });
  return b;
}

/** A few words with the button right after them. */
export function shortWithHint(words, text) {
  const s = document.createElement('span');
  s.className = 'with-hint';
  s.append(words, hintButton(words, text));
  return s;
}
