// Running total and parts list (configurator only). Renders into #price-box and
// #parts-section. Two views:
//   showPrices (internal, admin): list prices, totals, copy for Excel, CSV download
//   customer (external):          the same parts list without any prices, and "Request a Quote"
import { money, totalText, toTSV, toCSV } from './pricing.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const DATE = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export class PriceView {
  /** sitePrices false: the site has no prices at all, so nothing on screen talks about them. */
  constructor({ onCurrency, onAcademic, showPrices = true, sitePrices = true, saveFile = null, onQuote = null, onPdf = null }) {
    this.list = null;
    this.showPrices = showPrices;
    this.sitePrices = sitePrices;
    document.querySelector('.academic-toggle span').textContent = sitePrices ? 'Academic pricing' : 'Academic use';
    $('#price-academic').addEventListener('change', (e) => onAcademic(e.target.checked));
    for (const b of document.querySelectorAll('#currency button')) b.addEventListener('click', () => onCurrency(b.dataset.cur));
    $('#parts-copy').addEventListener('click', () => this.copy());
    $('#parts-csv').addEventListener('click', () => this.saveCSV());
    $('#price-quote').addEventListener('click', () => onQuote?.());
    $('#rfq').addEventListener('click', () => onQuote?.());
    $('#parts-pdf').hidden = !onPdf;
    $('#parts-pdf').addEventListener('click', () => this.savePdf());
    this.onPdf = onPdf;
    this.onQuote = onQuote;
    this.saveFile = saveFile;
    $('#parts-copy').hidden = !showPrices;
    $('#parts-csv').hidden = !(showPrices && saveFile);
    $('#currency').hidden = !showPrices;
    $('#price-label').textContent = showPrices ? 'Total, list prices' : 'Your configuration';
  }

  render(list) {
    this.list = list;
    const show = this.showPrices;
    for (const b of document.querySelectorAll('#currency button')) b.setAttribute('aria-pressed', String(b.dataset.cur === list.currency));
    const count = list.groups.reduce((n, g) => n + g.lines.filter(l => !l.included).reduce((a, l) => a + l.qty, 0), 0);
    $('#price-total').textContent = show ? totalText(list) : `${count} item${count === 1 ? '' : 's'}${this.sitePrices ? ' · price on request' : ''}`;
    $('#price-note').textContent = show
      ? `${list.academic ? 'Academic list prices' : 'List prices'} of ${DATE(list.date)}. Internal. Not an offer.`
      : 'Send this setup to Typhoon HIL. An engineer checks it and replies with your quote.';
    $('#price-academic').checked = list.academic;
    // "Request a Quote" only when the setup holds something besides an empty rack
    const filled = list.groups.some(g => g.lines.some(l => !l.included && !String(l.key).startsWith('rack:')));
    $('#price-quote').hidden = $('#rfq').hidden = !(this.onQuote && filled);

    const cols = show ? ['Part no.', 'Name', 'Qty', `Unit (${list.currency})`, `Total (${list.currency})`] : ['Part no.', 'Name', 'Qty'];
    const t = el('table', 'parts');
    const head = el('tr');
    for (const h of cols) head.append(el('th', '', h));
    t.append(el('thead')); t.tHead.append(head);
    const body = el('tbody');
    for (const g of list.groups) {
      const gr = el('tr', 'group'); const td = el('td', '', g.name); td.colSpan = cols.length; gr.append(td); body.append(gr);
      for (const l of g.lines) {
        const tr = el('tr');
        const name = el('td', 'nm', l.name);
        const note = show ? l.note : (l.note === 'academic price' ? null : l.note);
        if (note) name.append(el('span', 'note', note));
        if (!show && l.included) name.append(el('span', 'note', 'included'));
        tr.append(el('td', 'pn', l.part || '–'), name, el('td', 'num', String(l.qty)));
        if (show) {
          const cell = (v) => [l.included ? ' inc' : v == null ? ' req' : '', l.included ? 'included' : l.unlisted ? 'not listed' : v == null ? 'on request' : v.toLocaleString('en-US')];
          const [uc, ut] = cell(l.unit), [tc, tt] = cell(l.total);
          tr.append(el('td', 'num' + uc, ut), el('td', 'num' + tc, tt));
        }
        body.append(tr);
        for (const m of l.made ?? []) {
          const mr = el('tr', 'made');
          mr.append(el('td', 'pn', m.part || '–'), el('td', 'nm', `made of: ${m.name}`), el('td'));
          if (show) mr.append(el('td'), el('td'));
          body.append(mr);
        }
      }
    }
    if (show) {
      const foot = el('tr', 'sum');
      const lbl = el('td', '', list.onRequest ? `Total, plus ${list.onRequest} item${list.onRequest > 1 ? 's' : ''} on request` : 'Total');
      lbl.colSpan = 4;
      foot.append(lbl, el('td', 'num', list.total.toLocaleString('en-US')));
      body.append(foot);
    }
    t.append(body);
    $('#parts').replaceChildren(t);
  }

  async copy() {
    const msg = $('#parts-msg');
    if (!this.list || !this.showPrices) return;
    const text = toTSV(this.list);
    try { await navigator.clipboard.writeText(text); msg.textContent = 'Copied. Paste it into Excel: the columns land in place.'; }
    catch {
      // fallback: put the text in a box and select it, for Ctrl+C
      const ta = el('textarea', 'copybox'); ta.value = text; ta.readOnly = true;
      msg.replaceChildren('Copying is blocked here; the list is selected below, press Ctrl+C.', ta);
      ta.select();
    }
  }

  /** The setup as a PDF: pictures and this parts list, never prices. */
  async savePdf() {
    const msg = $('#parts-msg'), btn = $('#parts-pdf');
    if (!this.onPdf || !this.list) return;
    btn.disabled = true; msg.textContent = 'Making the PDF…';
    try { await this.onPdf(); msg.textContent = 'PDF saved. Look in your downloads.'; }
    catch (e) { msg.textContent = `The PDF could not be made (${e?.message ?? e}).`; }
    finally { btn.disabled = false; }
  }

  async saveCSV() {
    const msg = $('#parts-msg');
    if (!this.saveFile || !this.list || !this.showPrices) return;
    try { await this.saveFile(`hil-rack-parts-${this.list.currency}.csv`, toCSV(this.list), 'text/csv'); msg.textContent = 'CSV file saved.'; }
    catch (e) { msg.textContent = `Saving failed (${e?.message ?? e}).`; }
  }
}

export { money };
