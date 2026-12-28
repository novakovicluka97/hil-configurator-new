// Server tests: the PHP routes, asked directly. No browser.
import { SITE, section, check, expect, note, call, asOwner, owner, sweep, randomPassword, removeTestQuotes, TEST_EMAIL, TEST_PRODUCT, QUOTE_EMAIL, QUOTE_EMAIL_REAL } from './lib.mjs';

export async function serverTests() {
  await sweep();

  section('Server: who may ask what');
  expect('the catalogue edits are public', await call('catalog'), 200);
  // The configurator has no prices. The two routes that were kept ready for them are gone from the server.
  expect('there is no price route', await call('prices'), 404);
  expect('there is no price route for an admin either', await asOwner('prices'), 404);
  expect('there is no site-settings route', await call('site'), 404);
  expect('quote requests need sign-in', await call('admin/quotes'), 401);
  expect('the products admin needs sign-in', await call('admin/products'), 401);
  expect('the team list needs sign-in', await call('admin/team'), 401);
  expect('adding a product needs sign-in', await call('admin/products', { body: { action: 'add', name: 'x', look: { box: { units: 1, colour: 'steel' } } } }), 401);
  expect('a made-up pass is refused', await call('admin/team', { token: 'abc.def' }), 401);
  for (const f of ['api/_config.php', 'api/_lib.php', 'api/_mail.php']) {
    const r = await fetch(SITE + f, { cache: 'no-store' });
    check(`${f} is not served`, r.status === 403, `got ${r.status}`);
  }

  section('Server: products an admin adds');
  const P = (body) => asOwner('admin/products', body);
  let r = await asOwner('admin/products');
  expect('the products admin opens for an admin', r, 200);
  check('it carries products and no prices', Array.isArray(r.data.products) && !('prices' in r.data));
  r = await P({ action: 'add', name: `${TEST_PRODUCT} UPS`, sku: 'T-123', description: 'Test product.', look: { box: { units: 2, colour: 'steel' } } });
  expect('add a plain rack box', r, 200);
  const id1 = r.data.id;
  check('its id starts with "added-"', /^added-/.test(id1 ?? ''), id1);
  r = await P({ action: 'add', name: `${TEST_PRODUCT} UPS`, look: { box: { units: 1, colour: 'graphite' } } });
  expect('add the same name again', r, 200);
  const id2 = r.data.id;
  check('the second one gets its own id', id2 && id2 !== id1, id2);
  r = await P({ action: 'add', name: `${TEST_PRODUCT} copy`, look: { base: 'epc-power-pd-cab-hil-compatible-device' }, visible: false });
  expect('add a copy of a HIL Compatible device', r, 200);
  const id3 = r.data.id;
  expect('no name is refused', await P({ action: 'add', name: '  ', look: { box: { units: 1, colour: 'steel' } } }), 400);
  expect('a 99U box is refused', await P({ action: 'add', name: 'x', look: { box: { units: 99, colour: 'steel' } } }), 400);
  expect('an unknown colour is refused', await P({ action: 'add', name: 'x', look: { box: { units: 1, colour: 'pink' } } }), 400);
  expect('a copy of a HIL device is refused', await P({ action: 'add', name: 'x', look: { base: 'hil606' } }), 400);
  expect('a copy of a product without a 3D model is refused', await P({ action: 'add', name: 'x', look: { base: 'epc-m-hil-compatible-system' } }), 400);
  expect('no look is refused', await P({ action: 'add', name: 'x' }), 400);
  r = await call('catalog');
  const mine = (Array.isArray(r.data) ? r.data : []).filter((x) => [id1, id2, id3].includes(x.id));
  check('visitors get all three with their look', mine.length === 3 && mine.every((x) => x.look), JSON.stringify(mine).slice(0, 200));
  check('the hidden one is marked hidden', mine.find((x) => x.id === id3)?.visible === false);
  expect('edit name, part number and text', await P({ id: id1, name: `${TEST_PRODUCT} renamed`, sku: 'T-999', description: 'New text', visible: true }), 200);
  const row = ((await call('catalog')).data ?? []).find?.((x) => x.id === id1);
  check('the edit is stored and the look is kept', row?.name === `${TEST_PRODUCT} renamed` && row?.sku === 'T-999' && !!row?.look?.box, JSON.stringify(row));
  expect('a catalogue product cannot be deleted', await P({ action: 'delete', id: 'hil606' }), 404);
  for (const id of [id1, id2, id3]) expect(`delete ${id}`, await P({ action: 'delete', id }), 200);
  check('no test product is left', !((await call('catalog')).data ?? []).some?.((x) => (x.look?.name ?? '').startsWith(TEST_PRODUCT)));

  section('Server: sign-in and the team');
  const T = (body, token = owner.token) => call('admin/team', { token, body });
  const login = (email, password) => call('login', { body: { email, password } });
  expect('unknown person, wrong password', await login('nobody@example.com', randomPassword()), 401);
  expect('owner, wrong password', await login(owner.email, randomPassword()), 401);
  r = await login('nobody@example.com', '12345');
  check('the firewall itself refuses a very common password', r.status === 403 && !r.data.error, `got ${r.status}`);
  r = await asOwner('admin/team');
  expect('the team list opens for an admin', r, 200);
  check('the owner is on the list', r.data.people?.some((p) => p.email === r.data.me && p.source === 'setup'));
  const p1 = randomPassword(), p2 = randomPassword();
  expect('an outside address is refused', await T({ action: 'add', email: 'someone@example.com', password: randomPassword() }), 400);
  expect('a short password is refused', await T({ action: 'add', email: TEST_EMAIL, password: 'Zq7-x1' }), 400);
  expect('add a test admin', await T({ action: 'add', email: TEST_EMAIL, password: p1 }), 200);
  expect('the same person twice is refused', await T({ action: 'add', email: TEST_EMAIL, password: randomPassword() }), 409);
  expect('test admin, wrong password', await login(TEST_EMAIL, randomPassword()), 401);
  r = await login(TEST_EMAIL, p1);
  expect('test admin signs in', r, 200);
  const t1 = r.data.token;
  r = await call('admin/team', { token: t1 });
  expect('their pass opens the admin routes', r, 200);
  check('their last sign-in is noted', !!r.data.people?.find((p) => p.email === TEST_EMAIL)?.last_seen);
  r = await T({ action: 'password', password: p2 }, t1);
  expect('they change their own password', r, 200);
  const t2 = r.data.token;
  expect('the old pass stops working', await call('admin/team', { token: t1 }), 401);
  expect('the fresh pass works', await call('admin/team', { token: t2 }), 200);
  expect('the old password is refused', await login(TEST_EMAIL, p1), 401);
  expect('the new password is accepted', await login(TEST_EMAIL, p2), 200);
  expect('they cannot remove the owner', await T({ action: 'remove', email: owner.email }, t2), 400);
  expect('nobody removes themselves', await T({ action: 'remove', email: TEST_EMAIL }, t2), 400);
  expect('the owner account cannot be changed from the panel', await T({ action: 'password', password: randomPassword() }), 400);
  expect('an unknown person cannot be removed', await T({ action: 'remove', email: 'nobody@typhoon-hil.com' }), 404);
  expect('the owner removes the test admin', await T({ action: 'remove', email: TEST_EMAIL }), 200);
  expect('their pass stops working', await call('admin/team', { token: t2 }), 401);
  expect('their sign-in is refused', await login(TEST_EMAIL, p2), 401);
  r = await asOwner('admin/team');
  check('only the set-up accounts are left', r.data.people?.every((p) => p.source === 'setup'));

  section('Server: quote requests');
  const quote = { firstname: 'TEST', lastname: 'Delete-me', email: QUOTE_EMAIL, company: 'TEST', country: 'Serbia', job: 'Engineer', vertical: 'e-Mobility',
    parts: [{ group: 'HIL devices', lines: [{ part: '21446', name: 'HIL606', qty: 1 }] }], config: {} };
  r = await call('quote', { body: { ...quote, consent: false } });
  expect('a request without the consent tick is refused', r, 400);
  expect('a request without an email is refused', await call('quote', { body: { ...quote, email: '', consent: true } }), 400);
  r = await call('quote', { body: { ...quote, consent: true } });
  expect('a full request is stored', r, 200);
  check('an example.com address gets no email', r.data.emailed === false, JSON.stringify(r.data));
  // The email itself: sent to the email service's test inbox. The request tries to smuggle in a link, twice.
  r = await call('quote', { body: { ...quote, email: QUOTE_EMAIL_REAL, consent: true, link: 'https://example.org/#setup=1.AAAA',
    parts: [...quote.parts, { group: 'HIL devices', lines: [{ part: '', name: 'Visit http://example.org/now', qty: 1 }] }] } });
  expect('a request with a real address is stored', r, 200);
  check('the email to the visitor goes out', r.data.emailed === true, 'The server stored the request but sent no email. Is HILCFG_RESEND_KEY in .env, and was the app uploaded after that?');
  r = await asOwner('admin/quotes');
  const asked = (Array.isArray(r.data) ? r.data : []).filter((q) => q.name === 'TEST Delete-me');
  check('the admin list says which email went out', asked.find((q) => q.email === QUOTE_EMAIL)?.email_state === 'skipped' && asked.find((q) => q.email === QUOTE_EMAIL_REAL)?.email_state === 'sent',
    JSON.stringify(asked.map((q) => [q.email, q.email_state])));
  check('the admin list shows no prices and no sender address', asked.length > 0 && asked.every((q) => !('pricing' in q) && !('currency' in q) && !('sender_hash' in q)));
  const left = removeTestQuotes();
  check('the test requests are deleted again', left === 0, left === null ? 'SSH did not answer. The test requests are still in the database.' : `${left} left`);
  note('The form itself is sent by the browser tests.');
}
