// The HIL channels a card uses, as a small element for the lists: "32 AO", or the empty sign when it uses none.
import { cardUse, TYPES } from './channels.js';

// "circle-slash-2" from the Lucide icon library (ISC licence)
const NONE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2 2 22"/><circle cx="12" cy="12" r="10"/></svg>';

export function cardUseMark(cardId, data, cls = 'use') {
  const e = document.createElement('span'), c = data.cards[cardId] ?? {};
  e.className = cls;
  if (TYPES.some((t) => c[t])) { e.textContent = cardUse(cardId, data); return e; }
  e.classList.add('no-use');
  e.title = 'No HIL channels';
  e.setAttribute('role', 'img'); e.setAttribute('aria-label', e.title);
  e.innerHTML = NONE;
  return e;
}
