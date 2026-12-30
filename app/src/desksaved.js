// A desk setup by its name: save it, open it again, rename, delete, copy a link to it. The same as for a rack (rackeditor.js), and
// kept in the same place, the visitor's own browser. The name of a saved setup belongs to it as it was: any change to it makes it a
// custom one. A name the visitor typed for a setup of their own stays.
import { normalizeDesk } from './deskmodel.js';
import { renderSavedList } from './savedlist.js';
import { setupLink } from './quotepdf.js';
import { shortWithHint } from './hint.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
export const CUSTOM_DESK = 'Custom desk setup';

export class DeskSaved {
  constructor(desk) {
    this.desk = desk;
    this.savedAs = null;            // the name under which the setup on screen is saved; saving over any other one asks first
    this.opened = null;             // { name, was: JSON }: the saved setup that was opened, as it was then
    $('#desk-name').addEventListener('change', (e) => { this.note(''); this.setName(e.target.value.trim()); });
    $('#desk-save').addEventListener('submit', (e) => { e.preventDefault(); this.save(); });
    $('#desk-replace-yes').addEventListener('click', () => this.save(true));
    $('#desk-replace-no').addEventListener('click', () => this.note(''));
    $('#desk-link').addEventListener('click', () => this.copyLink());
    $('#desk-open').addEventListener('change', (e) => { const n = e.target.value; if (n) this.open(n); else this.setName(CUSTOM_DESK); });
    this.refresh();
  }

  get cfg() { return this.desk.cfg; }
  /** The name of the opened setup while it is still exactly as it was opened, else ''. */
  openName() { return this.opened?.was === JSON.stringify(this.cfg) ? this.opened.name : ''; }

  /** A changed setup on its way in: a saved one that is no longer the same loses its name. */
  named(cfg) {
    const next = normalizeDesk(this.desk.data, cfg);
    return this.openName() && next.name === this.cfg.name && JSON.stringify(next) !== JSON.stringify(this.cfg) ? { ...next, name: CUSTOM_DESK } : next;
  }

  render() {
    const n = $('#desk-name'), s = $('#desk-open'), name = this.openName();
    if (document.activeElement !== n || n.value.trim() !== this.cfg.name) n.value = this.cfg.name;
    s.value = [...s.options].some((o) => o.value === name) ? name : '';
  }

  /** The line under the name ('' clears it, and closes the "replace it?" question). */
  note(...parts) { $('#desk-replace').hidden = true; $('#desk-save-msg').replaceChildren(...parts); }
  setName(name) { if (name !== this.cfg.name) return this.desk.commit({ ...this.cfg, name }); }

  async refresh() {
    const { adapter } = this.desk, all = await adapter.listDesks(), g = el('optgroup');
    g.label = 'Saved by you';
    g.append(...all.map((d) => new Option(d.name, d.name)));
    $('#desk-open').replaceChildren(new Option(CUSTOM_DESK, ''), ...(all.length ? [g] : []));
    $('#desk-open').hidden = $('#desk-manage').hidden = !all.length;
    renderSavedList($('#desk-saved'), all, { what: 'desk setup', shared: (await adapter.storageKind()) === 'shared', open: (n) => this.open(n), rename: (a, b) => this.rename(a, b), remove: (n) => this.remove(n), done: () => this.refresh() });
    this.render();
  }

  /** Open a saved setup. It replaces the one on the desk; undo starts afresh. */
  async open(name) {
    const d = await this.desk.adapter.loadDesk(name);
    if (!d) return this.desk.panel.render([`The desk setup “${name}” no longer exists.`, 'warn']);
    this.note('');
    await this.desk.load(d);
    this.savedAs = d.name;
    this.opened = { name: d.name, was: JSON.stringify(this.cfg) };
    this.render();
  }

  async save(replace = false) {
    const name = $('#desk-name').value.trim(), { adapter } = this.desk;
    this.note('');
    if (!name) return this.note('Give the desk setup a name first.');
    await this.setName(name);
    const old = replace ? null : await adapter.loadDesk(name);
    if (old && old.name !== this.savedAs) {
      $('#desk-replace-text').textContent = `You already have a saved desk setup called “${old.name}”. Replace it with this one?`;
      $('#desk-replace').hidden = false;
      $('#desk-replace-no').focus();
      return;
    }
    const was = JSON.stringify(this.cfg), r = await adapter.saveDesk(name, this.cfg);
    this.note(r.ok ? `Saved “${name}”.` : r.reason);
    if (r.ok) { this.savedAs = name; this.opened = { name, was }; await this.refresh(); }
  }

  /** Rename a saved setup; when it is the one on the desk, its name follows. */
  async rename(from, to) {
    const r = await this.desk.adapter.renameDesk(from, to), name = to.trim();
    if (!r.ok) return r;
    if (this.savedAs === from) this.savedAs = name;
    if (this.opened?.name === from) {
      const here = this.openName();
      this.opened = { name, was: JSON.stringify({ ...JSON.parse(this.opened.was), name }) };
      if (here) await this.setName(name);
    }
    return r;
  }

  /** Delete a saved setup. When it is the one on the desk it stays there, as the visitor's own. */
  async remove(name) {
    const r = await this.desk.adapter.deleteDesk(name);
    if (r.ok && this.opened?.name === name) this.opened = null;
    return r;
  }

  /** Copy an address that opens this setup anywhere. It travels inside the address; nothing is stored. */
  async copyLink() {
    this.note('');
    const link = await setupLink({ scene: 'desk', ...this.cfg });
    if (!link) return this.note('This setup is too big for a link. Save it here instead.');
    try {
      await navigator.clipboard.writeText(link);
      this.note(shortWithHint('Link copied', 'It opens the desk setup as it is now, on any computer. Anyone with the link can open it.'));
    } catch {   // a browser, or the website around the app, can forbid copying
      const ta = el('textarea', 'copybox'); ta.value = link; ta.readOnly = true; ta.setAttribute('aria-label', 'Link to this desk setup');
      this.note('Copying is blocked here. The link is selected below; copy it from there.', ta);
      ta.select();
    }
  }
}
