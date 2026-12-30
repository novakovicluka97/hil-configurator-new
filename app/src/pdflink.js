// The "Download your PDF" button of the quote email: its link opens the setup and then makes the PDF here, in the
// visitor's browser. So no file ever goes through the server (see the top of server/api/_mail.php).
// A browser may refuse a download that nobody clicked for, so the window that opens has a button too.

const h = (tag, attrs = {}, ...kids) => { const e = Object.assign(document.createElement(tag), attrs); e.append(...kids); return e; };

let dlg = null;

/** Make the PDF and say so. `make`: () => Promise, saves the PDF. */
export async function offerPdf(make) {
  dlg?.remove();
  const lead = h('h2', { className: 'tdlg-lead', id: 'pdf-title' }), text = h('p', { id: 'pdf-text' });
  text.setAttribute('role', 'status');
  const again = h('button', { type: 'button', className: 'tbtn ghost', id: 'pdf-again' }, 'Download PDF');
  const close = h('button', { type: 'button', className: 'tbtn', id: 'pdf-close' }, 'See the setup in 3D');
  dlg = h('dialog', { className: 'tdlg pdlg' }, lead, text, h('div', { className: 'tdlg-actions' }, again, close));
  dlg.setAttribute('aria-labelledby', 'pdf-title');
  document.body.append(dlg);
  const run = async () => {
    again.disabled = true;
    lead.textContent = 'Making your PDF…'; text.textContent = 'This takes a few seconds.';
    try {
      await make();
      lead.textContent = 'Your PDF is ready'; text.textContent = 'It is in your downloads. If it is not there, press "Download PDF".';
    } catch (e) {
      lead.textContent = 'The PDF could not be made'; text.textContent = `Please try again. (${e?.message ?? e})`;
    } finally { again.disabled = false; }
  };
  again.addEventListener('click', run);
  close.addEventListener('click', () => dlg.close());
  dlg.showModal();
  close.focus();
  await run();
}
