// The setup as a PDF for the visitor: two 3D pictures, the parts list (never prices), a link that
// opens the same setup again, and a "not an offer" line. Made in the browser; nothing is sent anywhere.
// The PDF library (jsPDF) is loaded only when the first PDF is asked for.

const JSPDF = 'https://cdn.jsdelivr.net/npm/jspdf@4.2.1/dist/jspdf.umd.min.js';
// Arimo: an open font shaped like Helvetica / Arial, with Central European, Cyrillic, Greek and Vietnamese letters.
const FONT_AT = 'https://cdn.jsdelivr.net/npm/@expo-google-fonts/arimo@0.4.3/';
const FONT_FILES = { normal: '400Regular/Arimo_400Regular.ttf', bold: '700Bold/Arimo_700Bold.ttf' };
const RED = [233, 12, 23], INK = [34, 34, 34], GREY = [110, 116, 122], LINE = [214, 218, 222], BAND = [242, 243, 245];
const PAGE = { w: 210, h: 297, m: 15 };   // A4, millimetres
const PT = 0.3528;                        // one point of font size in millimetres

let lib = null;
function jsPDF() {
  lib ??= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = JSPDF;
    s.onload = () => (window.jspdf?.jsPDF ? ok(window.jspdf.jsPDF) : no(new Error('The PDF tool did not start.')));
    s.onerror = () => { lib = null; no(new Error('The PDF tool could not be loaded. Check your connection and try again.')); };
    document.head.append(s);
  });
  return lib;
}

let fontFiles = null;
/** The font files as jsPDF wants them: [[style, file name, base64], ...]. */
function wideFont() {
  fontFiles ??= Promise.all(Object.entries(FONT_FILES).map(async ([style, file]) => {
    const r = await fetch(FONT_AT + file);
    if (!r.ok) throw new Error(`font ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return [style, file.split('/').pop(), btoa(bin)];
  })).catch((e) => { fontFiles = null; throw e; });
  return fontFiles;
}

/**
 * The PDF's built-in font knows Western European letters only. A text with other letters
 * (Novaković, Müller is fine, Ђорђе is not) switches the whole PDF to the wide font above.
 * Only when that font cannot be loaded do letters lose their accents (ć -> c) or become "?".
 */
const SWAP = { 'đ': 'dj', 'Đ': 'Dj', 'ł': 'l', 'Ł': 'L', 'ı': 'i', '–': '-', '—': '-', '−': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '‚': "'", '…': '...', '•': '-' };
const MARKS = '–—−‘’“”„‚…•';   // punctuation the built-in font can stand in for
const ARROWS = { '→': '->', '←': '<-' };
const isWide = (text) => [...String(text ?? '')].some(ch => ch.charCodeAt(0) > 0xff && !MARKS.includes(ch) && !ARROWS[ch]);
/** For the wide font: everything stays, except arrows and control characters. */
const whole = (text) => [...String(text ?? '')].map(ch => ARROWS[ch] ?? (ch < ' ' ? ' ' : ch)).join('');
function narrow(text) {
  let out = '';
  for (const ch of String(text ?? '')) {
    if (SWAP[ch]) { out += SWAP[ch]; continue; }
    if (ARROWS[ch]) { out += ARROWS[ch]; continue; }
    if (ch.charCodeAt(0) <= 0xff) { out += ch >= ' ' ? ch : ' '; continue; }
    const base = ch.normalize('NFKD').replace(/[̀-ͯ]/g, '');
    out += base && [...base].every(c => c.charCodeAt(0) <= 0xff) ? base : '?';
  }
  return out;
}

const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * @param o.title     name of the setup (the rack's name)
 * @param o.kind      'Rack setup' | 'Desk setup'
 * @param o.academic  academic or commercial use
 * @param o.parts     parts list (pricing.partsList); prices in it are ignored
 * @param o.pictures  [{label, url (JPEG data URL), w, h}]: wide ones go on the first page, tall ones (the rack) share the last page
 * @param o.visitor   {name, company, country} from the quote form, or null
 * @param o.link      address that opens this setup again, or null
 * -> the file name it was saved under
 */
export async function saveQuotePdf(o) {
  const PDF = await jsPDF();
  const doc = new PDF({ unit: 'mm', format: 'a4', compress: true });
  const { w: W, h: H, m: M } = PAGE, inner = W - 2 * M, bottom = H - 20;
  // every text that goes in; one letter outside Western European switches the PDF to the wide font
  const texts = [o.title, o.visitor?.name, o.visitor?.company, o.visitor?.country,
    ...o.parts.groups.flatMap(g => [g.name, ...g.lines.flatMap(l => [l.part, l.name, l.note, ...(l.made ?? []).flatMap(m => [m.part, m.name])])])];
  let family = 'helvetica', plain = narrow;
  if (texts.some(isWide)) {
    try {
      for (const [style, file, data] of await wideFont()) { doc.addFileToVFS(file, data); doc.addFont(file, 'Arimo', style); }
      family = 'Arimo'; plain = whole;
    } catch (e) { console.warn('PDF: the wide font was not loaded, accents are dropped.', e); }
  }
  const font = (size, style = 'normal', color = INK) => { doc.setFont(family, style); doc.setFontSize(size); doc.setTextColor(...color); };
  let y = M;

  // ---- head ----
  doc.setFillColor(...RED); doc.rect(0, 0, W, 4, 'F');
  y = 18;
  font(20, 'bold'); doc.text('HIL Testbed Configuration', M, y);
  font(10, 'bold', RED); doc.text('Typhoon HIL', W - M, y - 3.2, { align: 'right' });
  font(9, 'normal', GREY); doc.text(today(), W - M, y + 1.2, { align: 'right' });
  y += 7;
  const count = o.parts.groups.reduce((n, g) => n + g.lines.filter(l => !l.included).reduce((a, l) => a + l.qty, 0), 0);
  font(10.5, 'normal', GREY);
  doc.text(plain([o.title, o.kind, `${count} item${count === 1 ? '' : 's'}`, o.academic ? 'Academic use' : 'Commercial use'].filter(Boolean).join('  ·  ')), M, y);
  y += 4;
  doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.line(M, y, W - M, y);
  y += 6;

  // ---- who asked ----
  const who = o.visitor ? [['Prepared for', o.visitor.name], ['Company', o.visitor.company], ['Country', o.visitor.country]].filter(r => r[1]?.trim()) : [];
  if (who.length) {
    const col = inner / who.length;
    who.forEach(([label, value], i) => {
      font(8, 'normal', GREY); doc.text(label.toUpperCase(), M + i * col, y);
      font(10.5, 'bold'); doc.text(doc.splitTextToSize(plain(value), col - 4)[0], M + i * col, y + 5);
    });
    y += 11;
  }

  // ---- wide pictures: under each other, before the parts list ----
  const pics = (o.pictures ?? []).filter(p => p?.url), tall = pics.filter(p => p.w <= p.h * 1.8), wide = pics.filter(p => !tall.includes(p));
  for (const p of wide) {
    const ph = inner * p.h / p.w;
    doc.addImage(p.url, 'JPEG', M, y, inner, ph, undefined, 'FAST');
    doc.setDrawColor(...LINE); doc.rect(M, y, inner, ph);
    font(8, 'normal', GREY); doc.text(p.label.toUpperCase(), M, y + ph + 4);
    y += ph + 8;
  }
  if (wide.length || who.length) y += 5;

  // ---- parts list ----
  const X = { part: M + 2, name: M + 44, qty: W - M - 2 }, nameW = X.qty - X.name - 14;
  const head = () => {
    doc.setFillColor(...INK); doc.rect(M, y, inner, 7, 'F');
    font(8.5, 'bold', [255, 255, 255]);
    doc.text('PART NO.', X.part, y + 4.8); doc.text('NAME', X.name, y + 4.8); doc.text('QTY', X.qty, y + 4.8, { align: 'right' });
    y += 7;
  };
  const room = (need) => { if (y + need > bottom) { doc.addPage(); y = M + 4; head(); } };
  font(12, 'bold'); doc.text('Parts list', M, y); y += 4;
  head();
  for (const g of o.parts.groups) {
    if (!g.lines.length) continue;
    room(6 + 7);
    doc.setFillColor(...BAND); doc.rect(M, y, inner, 6, 'F');
    font(8.5, 'bold'); doc.text(plain(g.name).toUpperCase(), X.part, y + 4.1);
    y += 6;
    for (const l of g.lines) {
      const note = l.included ? 'included' : /price/i.test(l.note ?? '') ? null : l.note;   // notes about prices stay out
      const rows = [{ part: l.part, name: l.name, qty: String(l.qty), note }, ...(l.made ?? []).map(m => ({ part: m.part, name: `made of: ${m.name}`, qty: '', note: null, sub: true }))];
      for (const r of rows) {
        font(r.sub ? 8.5 : 9.5, 'normal', r.sub ? GREY : INK);
        const lines = doc.splitTextToSize(plain(r.name), nameW);
        const noteLines = r.note ? doc.setFontSize(8).splitTextToSize(plain(r.note), nameW) : [];
        const hgt = lines.length * 4.2 + noteLines.length * 3.6 + 2.6;
        room(hgt);
        font(r.sub ? 8.5 : 9.5, 'normal', r.sub ? GREY : INK);
        doc.text(plain(r.part || '-'), X.part, y + 4.4);
        doc.text(lines, X.name, y + 4.4, { lineHeightFactor: 4.2 / (doc.getFontSize() * PT) });
        if (r.qty) doc.text(r.qty, X.qty, y + 4.4, { align: 'right' });
        if (noteLines.length) { font(8, 'normal', GREY); doc.text(noteLines, X.name, y + 4.4 + lines.length * 4.2 - 0.4, { lineHeightFactor: 3.6 / (8 * PT) }); }
        y += hgt;
        doc.setDrawColor(...LINE); doc.setLineWidth(0.15); doc.line(M, y, W - M, y);
      }
    }
  }
  y += 6;

  // ---- link back ----
  if (o.link) {
    if (y > bottom + 3) { doc.addPage(); y = M + 6; }
    font(9.5, 'normal', GREY); doc.text('Want to change something?', M, y);
    font(9.5, 'bold', RED); doc.textWithLink('Open this setup in the configurator', M + 43, y, { url: o.link });
    const tw = doc.getTextWidth('Open this setup in the configurator');
    doc.setDrawColor(...RED); doc.setLineWidth(0.25); doc.line(M + 43, y + 0.9, M + 43 + tw, y + 0.9);
  }

  // ---- tall pictures: a last page of their own, side by side, all at one scale and as large as the page allows ----
  if (tall.length) {
    doc.addPage();
    const gap = 6, top = 15, cell = (inner - gap * (tall.length - 1)) / tall.length;
    const k = Math.min(...tall.map(p => Math.min(cell / p.w, (H - 17 - top) / p.h)));
    tall.forEach((p, i) => {
      const x = M + i * (cell + gap);
      font(8, 'normal', GREY); doc.text(p.label.toUpperCase(), x + cell / 2, top - 4, { align: 'center' });
      doc.addImage(p.url, 'JPEG', x + (cell - p.w * k) / 2, top, p.w * k, p.h * k, undefined, 'FAST');
    });
  }

  // ---- foot, on every page ----
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.line(M, H - 14, W - M, H - 14);
    font(8, 'normal', GREY);
    doc.text('A configuration summary, not a price offer. Typhoon HIL checks the setup and replies with your quote.', M, H - 9.5);
    doc.text(`typhoon-hil.com   ·   Page ${p} of ${pages}`, W - M, H - 9.5, { align: 'right' });
  }

  const name = `typhoon-hil-setup-${new Date().toISOString().slice(0, 10)}.pdf`;
  doc.save(name);
  return name;
}

// ---------- the setup inside a link ----------
// The whole setup travels in the part of the address after "#", packed small. That part never
// goes to a server, so opening a link stores nothing anywhere.

const MARK = '#setup=', MAX_LINK = 60_000, MAX_JSON = 300_000;
const b64 = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** Address that opens `config` in the configurator. "1." = packed (deflate), "0." = plain. */
export async function setupLink(config) {
  const raw = new TextEncoder().encode(JSON.stringify(config));
  let data;
  try { data = '1.' + b64(await pipe(raw, new CompressionStream('deflate-raw'))); } catch { data = '0.' + b64(raw); }
  const link = location.origin + location.pathname + MARK + data;
  return link.length <= MAX_LINK ? link : null;
}

/** The setup an address carries (`hash` = location.hash), or null when it carries none or it cannot be read. */
export async function setupFromHash(hash) {
  if (!hash?.startsWith(MARK) || hash.length > MAX_LINK) return null;
  try {
    const data = hash.slice(MARK.length), kind = data.slice(0, 2);
    let bytes = unb64(data.slice(2));
    if (kind === '1.') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    else if (kind !== '0.') return null;
    if (bytes.length > MAX_JSON) return null;
    const cfg = JSON.parse(new TextDecoder().decode(bytes));
    return cfg && typeof cfg === 'object' && !Array.isArray(cfg) ? cfg : null;
  } catch { return null; }
}

export const isSetupHash = (hash) => !!hash?.startsWith(MARK);
