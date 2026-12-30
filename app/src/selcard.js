// The top of the card of the selected thing, the same in the rack and on the desk: its name, where it is, and its details under an arrow.
// The details are closed at first. When the visitor opens them they stay open for what is selected next, until the page is loaded again.
let open = false;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** `top`: the .sel-top box of the page, with a .sel-name and a .sel-details in it. `details`: an element, or null when there is nothing more to say. */
export function fillTop(top, name, where, details = null) {
  const box = top.querySelector('.sel-details'), head = el(details ? 'button' : 'div', 'sel-head'), text = el('div');
  text.append(el('strong', '', name), el('span', '', where));
  head.append(text);
  const show = () => { box.hidden = !details || !open; if (details) head.setAttribute('aria-expanded', String(open)); };
  if (details) {
    head.type = 'button';
    head.title = 'Show or hide the details';
    head.setAttribute('aria-controls', box.id);
    head.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8l8 8 8-8"/></svg>');
    head.addEventListener('click', () => { open = !open; show(); });
  }
  top.querySelector('.sel-name').replaceChildren(head);
  box.replaceChildren(...(details ? [details] : []));
  show();
}
