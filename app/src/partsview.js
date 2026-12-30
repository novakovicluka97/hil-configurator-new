// The parts list under the rack or desk (#parts-section), its "Download PDF" button and the
// "Request a Quote" button on the 3D view. It lists parts and quantities, never what they cost.

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const COLS = ['Part no.', 'Name', 'Qty'];

export class PartsView {
  constructor({ onQuote = null, onPdf = null }) {
    this.list = null;
    this.onQuote = onQuote;
    this.onPdf = onPdf;
    $('#rfq').addEventListener('click', () => onQuote?.());
    $('#parts-pdf').hidden = !onPdf;
    $('#parts-pdf').addEventListener('click', () => this.savePdf());
  }

  render(list) {
    this.list = list;
    // "Request a Quote" only when the setup holds something besides an empty rack
    const filled = list.groups.some(g => g.lines.some(l => !l.included && !l.own && !String(l.key).startsWith('rack:')));
    $('#rfq').hidden = !(this.onQuote && filled);

    const t = el('table', 'parts');
    const head = el('tr');
    for (const h of COLS) head.append(el('th', '', h));
    t.append(el('thead')); t.tHead.append(head);
    const body = el('tbody');
    for (const g of list.groups) {
      const gr = el('tr', 'group'); const td = el('td', '', g.name); td.colSpan = COLS.length; gr.append(td); body.append(gr);
      for (const l of g.lines) {
        const tr = el('tr');
        const name = el('td', 'nm', l.name);
        if (l.note) name.append(el('span', 'note', l.note));
        if (l.included) name.append(el('span', 'note', 'included'));
        tr.append(el('td', 'pn', l.part || '–'), name, el('td', 'num', l.own ? '–' : String(l.qty)));
        body.append(tr);
        for (const m of l.made ?? []) {
          const mr = el('tr', 'made');
          mr.append(el('td', 'pn', m.part || '–'), el('td', 'nm', `made of: ${m.name}`), el('td'));
          body.append(mr);
        }
      }
    }
    t.append(body);
    $('#parts').replaceChildren(t);
    $('#parts-note').textContent = list.note ?? '';
    $('#parts-note').hidden = !list.note;
  }

  /** The setup as a PDF: pictures and this parts list. */
  async savePdf() {
    const msg = $('#parts-msg'), btn = $('#parts-pdf');
    if (!this.onPdf || !this.list) return;
    btn.disabled = true; msg.textContent = 'Making the PDF…';
    try { await this.onPdf(); msg.textContent = 'PDF saved. Look in your downloads.'; }
    catch (e) { msg.textContent = `The PDF could not be made (${e?.message ?? e}).`; }
    finally { btn.disabled = false; }
  }
}
