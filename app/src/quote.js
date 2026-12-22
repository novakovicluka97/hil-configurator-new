// "Request a Quote": a short form that sends the current setup (parts without prices) to the server.
// In production the server also forwards it to HubSpot, where Marketing already handles leads.
import { api } from './session.js';

const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) (k in e && k !== 'list') ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
};

/** Parts list without any prices: what the customer asked for. */
function cleanParts(list) {
  if (!list) return null;
  return list.groups.map(g => ({ group: g.name, lines: g.lines.map(l => ({ part: l.part || null, name: l.name, qty: l.qty, ...(l.included ? { included: true } : {}) })) }));
}

/** Application areas: each one has its own Typhoon HIL sales contact. */
export const VERTICALS = ['Power electronics', 'E-mobility and automotive', 'Microgrids and power systems', 'Renewables and storage',
  'Aerospace and defense', 'Motor drives', 'Academia and research', 'Other'];

export class QuoteForm {
  /** onPdf(visitor): saves the setup as a PDF; `sent` keeps the details of the last request for it. */
  constructor({ getRequest, onPdf = null }) {
    this.getRequest = getRequest;
    this.onPdf = onPdf;
    this.sent = null;
    const field = (label, input) => h('label', { className: 'tf' }, h('span', {}, label), input);
    this.form = h('form', { className: 'tdlg-body', method: 'dialog' },
      h('p', { className: 'tdlg-lead', id: 'q-summary' }),
      h('div', { className: 'tgrid' },
        field('Full name *', h('input', { name: 'name', required: true, autocomplete: 'name', maxLength: 120 })),
        field('Work email *', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'email', maxLength: 200 })),
        field('Company or university', h('input', { name: 'company', autocomplete: 'organization', maxLength: 200 })),
        field('Country', h('input', { name: 'country', autocomplete: 'country-name', maxLength: 80 })),
      ),
      field('Application area', h('select', { name: 'vertical' }, h('option', { value: '' }, 'Choose one (optional)'),
        ...VERTICALS.map(v => h('option', { value: v }, v)))),
      field('What will you test? (optional)', h('textarea', { name: 'message', rows: 3, maxLength: 4000 })),
      h('p', { className: 'tdlg-err', id: 'q-err', role: 'alert', hidden: true }),
      h('div', { className: 'tdlg-actions' },
        h('button', { type: 'button', className: 'tbtn ghost', id: 'q-cancel' }, 'Cancel'),
        h('button', { type: 'submit', className: 'tbtn', id: 'q-send' }, 'Send request')),
    );
    this.done = h('div', { className: 'tdlg-body', hidden: true },
      h('p', { className: 'tdlg-lead' }, 'Thank you. Your request is with Typhoon HIL.'),
      h('p', {}, 'A Typhoon HIL engineer will check your setup and reply by email.'),
      h('p', { className: 'tdlg-err', id: 'q-pdf-msg', role: 'status', hidden: true }),
      h('div', { className: 'tdlg-actions' },
        h('button', { type: 'button', className: 'tbtn ghost', id: 'q-pdf', hidden: !onPdf }, 'Download PDF'),
        h('button', { type: 'button', className: 'tbtn', id: 'q-close' }, 'Close')));
    this.dlg = h('dialog', { className: 'tdlg', 'aria-labelledby': 'q-title' },
      h('div', { className: 'tdlg-head' }, h('h2', { id: 'q-title' }, 'Request a Quote'),
        h('button', { type: 'button', className: 'tdlg-x', 'aria-label': 'Close' }, '×')),
      this.form, this.done);
    document.body.append(this.dlg);
    this.dlg.querySelector('.tdlg-x').addEventListener('click', () => this.dlg.close());
    this.form.querySelector('#q-cancel').addEventListener('click', () => this.dlg.close());
    this.done.querySelector('#q-close').addEventListener('click', () => this.dlg.close());
    this.done.querySelector('#q-pdf').addEventListener('click', () => this.pdf());
    this.form.addEventListener('submit', (e) => { e.preventDefault(); this.send(); });
  }

  open() {
    const r = this.getRequest();
    const n = r.parts ? r.parts.groups.reduce((a, g) => a + g.lines.filter(l => !l.included).reduce((s, l) => s + l.qty, 0), 0) : 0;
    this.form.querySelector('#q-summary').textContent =
      `Your setup: ${n} item${n === 1 ? '' : 's'}, ${r.academic ? 'academic' : 'commercial'} use. We send the full parts list with your request.`;
    const F = this.form.elements;
    this.form.hidden = false; this.done.hidden = true;
    this.form.querySelector('#q-err').hidden = true;
    this.done.querySelector('#q-pdf-msg').hidden = true;
    this.dlg.showModal();
    F.namedItem('name').focus();
  }

  async send() {
    const err = this.form.querySelector('#q-err'), btn = this.form.querySelector('#q-send');
    const r = this.getRequest(), form = this.form, f = form.elements;
    btn.disabled = true; btn.textContent = 'Sending…'; err.hidden = true;
    try {
      await api('quote', { method: 'POST', body: {
        name: f.namedItem('name').value, email: f.email.value, company: f.company.value, country: f.country.value, message: f.message.value, vertical: f.vertical.value,
        pricing: r.academic ? 'academic' : 'commercial', currency: r.currency, parts: cleanParts(r.parts), config: r.config,
      } });
      this.sent = { name: f.namedItem('name').value, company: f.company.value, country: f.country.value };
      form.reset();
      form.hidden = true; this.done.hidden = false;
    } catch (e) {
      err.textContent = e.message; err.hidden = false;
    } finally { btn.disabled = false; btn.textContent = 'Send request'; }
  }

  /** The setup as a PDF, with the details just sent. */
  async pdf() {
    const btn = this.done.querySelector('#q-pdf'), msg = this.done.querySelector('#q-pdf-msg');
    btn.disabled = true; btn.textContent = 'Making the PDF…'; msg.hidden = true;
    try { await this.onPdf(this.sent); }
    catch (e) { msg.textContent = `The PDF could not be made (${e?.message ?? e}).`; msg.hidden = false; }
    finally { btn.disabled = false; btn.textContent = 'Download PDF'; }
  }
}
