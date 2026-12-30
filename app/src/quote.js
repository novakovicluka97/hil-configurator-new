// "Request a Quote": the same form as on typhoon-hil.com/hil-configurator (the HubSpot form there):
// same fields, same choices, same wording. It sends the current setup (parts list and the setup itself) to the server.
// The server stores the request and emails the visitor the parts list and a link that opens the setup again.
// Passing the request on to HubSpot, where Marketing already handles leads, comes later.
import { api } from './session.js';

const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) (k in e && k !== 'list') ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
};

/** The parts list as it is sent: what the customer asked for. */
function cleanParts(list) {
  if (!list) return null;
  return list.groups.map(g => ({ group: g.name, lines: g.lines.map(l => ({ part: l.part || null, name: l.name, qty: l.qty, ...(l.included ? { included: true } : {}), ...(l.own ? { own: true } : {}) })) }));
}

// The choices of the website's form, in its order and spelling.
export const JOBS = ['Director', 'Senior Executive', 'Manager', 'Engineer', 'Full Professor', 'Assistant/Associate Professor', 'Researcher', 'Student', 'PhD Student', 'Other'];
export const VERTICALS = ['Academia', 'e-Mobility', 'Grid Modernization', 'Industrial Applications'];
const COUNTRIES = `Afghanistan|Albania|Algeria|Andorra|Angola|Antigua and Barbuda|Argentina|Armenia|Australia|Austria|Azerbaijan|Bahamas|Bahrain|Bangladesh|Barbados|Belarus|Belgium|Belize|Benin|Bhutan|Bolivia|Bosnia Herzegovina|Botswana|Brazil|Brunei|Bulgaria|Burkina Faso|Burundi|Cambodia|Cameroon|Canada|Cape Verde|Central African Rep|Chad|Chile|China|Colombia|Comoros|Congo|Congo {Democratic Rep}|Costa Rica|Croatia|Cuba|Cyprus|Czech Republic|Denmark|Djibouti|Dominica|Dominican Republic|East Timor|Ecuador|Egypt|El Salvador|Equatorial Guinea|Eritrea|Estonia|Ethiopia|Fiji|Finland|France|Gabon|Gambia|Georgia|Germany|Ghana|Greece|Grenada|Guatemala|Guinea|Guinea-Bissau|Guyana|Haiti|Honduras|Hungary|Hong Kong|Iceland|India|Indonesia|Iran|Iraq|Ireland {Republic}|Israel|Italy|Ivory Coast|Jamaica|Japan|Jordan|Kazakhstan|Kenya|Kiribati|Korea North|Kosovo|Kuwait|Kyrgyzstan|Laos|Latvia|Lebanon|Lesotho|Liberia|Libya|Liechtenstein|Lithuania|Luxembourg|Macedonia|Madagascar|Malawi|Malaysia|Maldives|Mali|Malta|Marshall Islands|Mauritania|Mauritius|Mexico|Micronesia|Moldova|Monaco|Mongolia|Montenegro|Morocco|Mozambique|Myanmar, (Burma)|Namibia|Nauru|Nepal|Netherlands|New Zealand|Nicaragua|Niger|Nigeria|Norway|Oman|Pakistan|Palau|Panama|Papua New Guinea|Paraguay|Peru|Philippines|Poland|Portugal|Qatar|Romania|Russian Federation|Rwanda|St Kitts & Nevis|Saint Lucia|Saint Vincent & the Grenadines|Samoa|San Marino|Sao Tome & Principe|Saudi Arabia|Senegal|Serbia|Seychelles|Sierra Leone|Singapore|Slovakia|Slovenia|Solomon Islands|Somalia|South Africa|South Sudan|Spain|Sri Lanka|Sudan|Suriname|Swaziland|Sweden|Switzerland|Syria|South Korea|Taiwan|Tajikistan|Tanzania|Thailand|Togo|Tonga|Trinidad & Tobago|Tunisia|Turkey|Turkmenistan|Tuvalu|Uganda|Ukraine|United Arab Emirates|United Kingdom|United States|Uruguay|Uzbekistan|Vanuatu|Vatican City|Venezuela|Viet Nam|Yemen|Zambia|Zimbabwe|United States Minor Outlying Islands|Puerto Rico|Macau`.split('|');
const PRIVACY = 'https://www.typhoon-hil.com/typhoon-hil-privacy-policy/';

const star = () => h('span', { className: 'rfq-star', 'aria-hidden': 'true' }, '*');
const field = (label, input, note = null) => h('label', { className: 'rfq-f' },
  h('span', { className: 'rfq-l' }, label, star()), note ? h('span', { className: 'rfq-note' }, note) : null, input);
const text = (name, extra = {}) => h('input', { name, required: true, ...extra });
const select = (name, options) => h('select', { name, required: true },
  h('option', { value: '' }, 'Please Select'), ...options.map(o => h('option', { value: o }, o)));

export class QuoteForm {
  /**
   * getRequest() -> {parts, config, academic}. getLink() -> the address that opens this setup again (it goes into the email).
   * onPdf(visitor): saves the setup as a PDF; `sent` keeps the details of the last request for it.
   */
  constructor({ getRequest, getLink = null, onPdf = null, onAcademic = null }) {
    this.onAcademic = onAcademic;
    this.getRequest = getRequest;
    this.getLink = getLink;
    this.onPdf = onPdf;
    this.sent = null;
    const title = h('h2', { className: 'ruled', id: 'q-title' }, 'Request a Quote');
    this.form = h('form', { className: 'rfq-form', method: 'dialog' },
      h('div', { className: 'rfq-grid' },
        field('First Name', text('firstname', { autocomplete: 'given-name', maxLength: 60 })),
        field('Last Name', text('lastname', { autocomplete: 'family-name', maxLength: 60 })),
        field('Work Email', text('email', { type: 'email', autocomplete: 'email', maxLength: 200 })),
        field('Company Name', text('company', { autocomplete: 'organization', maxLength: 200 })),
        field('Country', select('country', COUNTRIES)),
        field('Primary Job Function', select('job', JOBS)),
      ),
      field('Company Market Vertical', select('vertical', VERTICALS), '* For academic customers, please select “Academia”.'),
      h('p', { className: 'rfq-legal' },
        'Typhoon HIL is committed to protecting and respecting your privacy. You can unsubscribe from these communications at any time. For more information please review our ',
        h('a', { href: PRIVACY, target: '_blank', rel: 'noopener' }, 'Privacy Policy'), '.'),
      h('label', { className: 'rfq-consent' }, h('input', { type: 'checkbox', name: 'consent', required: true }),
        h('span', {}, 'I agree to receive other communications from Typhoon HIL.', star())),
      h('p', { className: 'tdlg-err', id: 'q-err', role: 'alert', hidden: true }),
      h('div', {}, h('button', { type: 'submit', className: 'rfq-submit', id: 'q-send' }, 'Submit')),
    );
    this.done = h('div', { className: 'rfq-done', hidden: true },
      h('p', { className: 'tdlg-lead' }, 'Thank you. Your request is with Typhoon HIL.'),
      h('p', { id: 'q-mailed', hidden: true }),
      h('p', {}, 'A Typhoon HIL engineer will check your setup and reply by email.'),
      h('p', { className: 'tdlg-err', id: 'q-pdf-msg', role: 'status', hidden: true }),
      h('div', { className: 'tdlg-actions' },
        h('button', { type: 'button', className: 'tbtn ghost', id: 'q-pdf', hidden: !onPdf }, 'Download PDF'),
        h('button', { type: 'button', className: 'tbtn', id: 'q-close' }, 'Close')));
    this.dlg = h('dialog', { className: 'tdlg qdlg', 'aria-labelledby': 'q-title' },
      h('button', { type: 'button', className: 'rfq-x', 'aria-label': 'Close' }, '×'),
      title, this.form, this.done);
    document.body.append(this.dlg);
    this.dlg.querySelector('.rfq-x').addEventListener('click', () => this.dlg.close());
    this.done.querySelector('#q-close').addEventListener('click', () => this.dlg.close());
    this.done.querySelector('#q-pdf').addEventListener('click', () => this.pdf());
    this.form.addEventListener('submit', (e) => { e.preventDefault(); this.send(); });
  }

  open() {
    const r = this.getRequest(), F = this.form.elements;
    // the page's "Academic use" switch and the form's vertical say the same thing
    if (r.academic && !F.vertical.value) F.vertical.value = 'Academia';
    this.form.hidden = false; this.done.hidden = true;
    this.form.querySelector('#q-err').hidden = true;
    this.done.querySelector('#q-pdf-msg').hidden = true;
    this.dlg.showModal();
    this.dlg.scrollTop = 0;
    F.firstname.focus();
  }

  async send() {
    const err = this.form.querySelector('#q-err'), btn = this.form.querySelector('#q-send');
    const form = this.form, f = form.elements;
    this.onAcademic?.(f.vertical.value === 'Academia');   // the parts list follows the chosen vertical
    const r = this.getRequest();
    btn.disabled = true; btn.textContent = 'Sending…'; err.hidden = true;
    try {
      const link = await Promise.resolve(this.getLink?.()).catch(() => null);
      const email = f.email.value.trim();
      const res = await api('quote', { method: 'POST', body: {
        firstname: f.firstname.value, lastname: f.lastname.value, email, company: f.company.value,
        country: f.country.value, job: f.job.value, vertical: f.vertical.value, consent: f.consent.checked,
        parts: cleanParts(r.parts), config: r.config, link,
      } });
      // the server says whether its email to the visitor went out
      const mailed = this.done.querySelector('#q-mailed');
      mailed.hidden = res.emailed !== true;
      mailed.textContent = res.emailed === true ? `We sent the parts list and a link to this setup to ${email}.` : '';
      this.sent = { name: `${f.firstname.value} ${f.lastname.value}`.trim(), company: f.company.value, country: f.country.value };
      form.reset();
      form.hidden = true; this.done.hidden = false;
    } catch (e) {
      err.textContent = e.message; err.hidden = false;
    } finally { btn.disabled = false; btn.textContent = 'Submit'; }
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
