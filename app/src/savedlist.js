// List of saved racks or HIL Connect configurations with Open, Rename and
// Delete. Rename edits the name in place; Delete asks first, in the page
// (artifacts can't show browser dialogs), and says that it removes the entry
// for everyone who can open the page.

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (text, onClick, cls = 'btn small') => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', onClick); return b; };
const when = (iso) => { try { return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; } };

/**
 * @param ul       list element to fill
 * @param items    [{name, savedAt}]
 * @param o.note   (item) => element | null   shown under the name instead of the date (null: the date)
 * @param o.what   'rack' | 'HIL Connect' (for the texts)
 * @param o.open   (name) => void
 * @param o.openLabel  button text, default 'Open'
 * @param o.rename (from, to) => Promise<{ok, reason?}>
 * @param o.remove (name) => Promise<{ok, reason?}>
 * @param o.shared true when the storage is shared with everyone who can open the page
 * @param o.done   () => void   refresh after a change
 */
export function renderSavedList(ul, items, o) {
  ul.replaceChildren();
  if (!items.length) { ul.append(el('li', 'empty', `No saved ${o.what === 'rack' ? 'racks' : 'configurations'} yet.`)); return; }
  for (const it of items) {
    const li = el('li', 'saved-row');
    const show = () => {
      li.replaceChildren();
      const nm = el('span', 'nm', it.name);
      const note = o.note?.(it);
      if (note) nm.append(note);
      else if (it.savedAt) nm.append(el('span', 'when', when(it.savedAt)));
      const row = el('div', 'row');
      row.append(btn(o.openLabel ?? 'Open', () => o.open(it.name)), btn('Rename', renameForm), btn('Delete', confirmDelete));
      li.append(nm, row);
    };
    const renameForm = () => {
      li.replaceChildren();
      const f = el('form', 'row rename');
      const inp = el('input'); inp.value = it.name; inp.maxLength = 60; inp.setAttribute('aria-label', `New name for ${it.name}`);
      const msg = el('p', 'hint');
      f.append(inp, btn('Save', () => f.requestSubmit(), 'btn small primary'), btn('Cancel', show));
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (inp.value.trim() === it.name) { show(); return; }
        const r = await o.rename(it.name, inp.value);
        if (r.ok) o.done(); else msg.textContent = r.reason;
      });
      li.append(f, msg);
      inp.focus(); inp.select();
    };
    const confirmDelete = () => {
      li.replaceChildren();
      const box = el('div', 'confirm');
      box.append(el('p', '', `Delete “${it.name}”${o.shared ? ' for everyone who can open this page' : ''}? This can't be undone.`));
      const msg = el('p', 'hint');
      const row = el('div', 'row');
      row.append(btn('Yes, delete', async () => {
        const r = await o.remove(it.name);
        if (r.ok) o.done(); else msg.textContent = r.reason;
      }, 'btn small primary'), btn('Cancel', show));
      box.append(row, msg);
      li.append(box);
      row.lastChild.focus();
    };
    show();
    ul.append(li);
  }
}
