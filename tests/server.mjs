// Server tests: the PHP routes, asked directly. No browser.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { testGlb, SITE, section, check, expect, note, call, asOwner, owner, sweep, randomPassword, removeTestQuotes, TEST_EMAIL, TEST_PRODUCT, QUOTE_EMAIL, QUOTE_EMAIL_REAL } from './lib.mjs';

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
  expect('adding a product needs sign-in', await call('admin/products', { body: { action: 'add', name: 'x', kind: 'third-party', model: 'box:1:steel' } }), 401);
  expect('a made-up pass is refused', await call('admin/team', { token: 'abc.def' }), 401);
  for (const f of ['api/_config.php', 'api/_lib.php', 'api/_mail.php', 'api/admin/_notes.json']) {
    const r = await fetch(SITE + f, { cache: 'no-store' });
    check(`${f} is not served`, r.status === 403, `got ${r.status}`);
  }

  // The product list itself is a plain file that every visitor's browser loads.
  const list = (await (await fetch(SITE + 'packed/catalog.json', { cache: 'no-store' })).json()).products;
  const noModel = list.filter((p) => p.kind === 'rack' && !p.model).map((p) => p.name);
  check('every rack on the product list has a 3D model', list.some((p) => p.kind === 'rack') && !noModel.length, noModel.join(', '));
  check('the public product list holds no internal notes', !/lead time|"description"|"notes"/i.test(JSON.stringify(list)));

  section('Server: products an admin adds');
  const P = (body) => asOwner('admin/products', body);
  let r = await asOwner('admin/products');
  expect('the products admin opens for an admin', r, 200);
  check('it carries products and no prices', Array.isArray(r.data.products) && Array.isArray(r.data.pairs) && !('prices' in r.data));
  check('an admin gets the internal notes', /lead time/i.test(JSON.stringify(r.data.notes ?? '')));
  r = await P({ action: 'add', name: `${TEST_PRODUCT} UPS`, sku: 'T-123', description: 'Test product.', kind: 'third-party', model: 'box:2:steel' });
  expect('add a plain rack box', r, 200);
  const id1 = r.data.id;
  check('its id starts with "added-"', /^added-/.test(id1 ?? ''), id1);
  r = await P({ action: 'add', name: `${TEST_PRODUCT} UPS`, kind: 'third-party', model: 'box:1:graphite' });
  expect('add the same name again', r, 200);
  const id2 = r.data.id;
  check('the second one gets its own id', id2 && id2 !== id1, id2);
  r = await P({ action: 'add', name: `${TEST_PRODUCT} copy`, kind: 'hil-compatible', model: 'epc-power-pd-cab-hil-compatible-device', visible: false, specs: { needs: { 'rack-mount-router': true }, never: { hil101: true }, hils: { hil404: true, 'hil506-plus': false }, rows: 1, units: 8 } });
  expect('add a HIL Compatible device with its own rules', r, 200);
  const id3 = r.data.id;
  expect('no name is refused', await P({ action: 'add', name: '  ', kind: 'third-party', model: 'box:1:steel' }), 400);
  expect('a 99U box is refused', await P({ action: 'add', name: 'x', kind: 'third-party', model: 'box:99:steel' }), 400);
  expect('an unknown colour is refused', await P({ action: 'add', name: 'x', kind: 'third-party', model: 'box:1:pink' }), 400);
  expect('an unknown type is refused', await P({ action: 'add', name: 'x', kind: 'spaceship', model: 'none' }), 400);
  expect('no type is refused', await P({ action: 'add', name: 'x', model: 'none' }), 400);
  expect('no 3D model is refused', await P({ action: 'add', name: 'x', kind: 'third-party' }), 400);
  expect('a new rack is refused: only the ones that are there can be changed', await P({ action: 'add', name: 'x', kind: 'rack', model: 'rack-42u' }), 400);
  expect('a rack of 99 units is refused', await P({ id: id1, specs: { rack: { units: 99, width: 60, depth: 60 } } }), 400);
  expect('side doors that are not on or off are refused', await P({ id: id1, specs: { sides: 'no' } }), 400);
  expect('a rule that is not on or off is refused', await P({ action: 'add', name: 'x', kind: 'hil-compatible', model: 'none', specs: { hils: { hil606: 'yes' } } }), 400);
  expect('three IO rows are refused', await P({ action: 'add', name: 'x', kind: 'hil-compatible', model: 'none', specs: { rows: 3 } }), 400);
  for (const units of [0, 13, '6', 6.5]) expect(`a height of ${JSON.stringify(units)} is refused`, await P({ action: 'add', name: 'x', kind: 'hil-compatible', model: 'none', specs: { units } }), 400);
  for (const chain of [1, 65, '4', 4.5]) expect(`a chain of ${JSON.stringify(chain)} is refused`, await P({ action: 'add', name: 'x', kind: 'hil-device', model: 'HIL606', specs: { chain } }), 400);
  for (const [what, specs] of [['129 channels', { io: { AO: 129 } }], ['half a channel', { io: { AI: 1.5 } }], ['channels as text', { io: { DI: '32' } }], ['three rows', { io: { rows: 3 } }], ['no list', { io: 5 }]]) expect(`a HIL device with ${what} is refused`, await P({ action: 'add', name: 'x', kind: 'hil-device', model: 'HIL606', specs }), 400);
  for (const [what, specs] of [['-1 channels', { channels: { DO: -1 } }], ['a switch for the whole card', { channels: { selectable: true } }], ['a switch for channels that do not exist', { channels: { selectable: ['XX'] } }], ['one code letter', { code: 'A' }], ['small code letters', { code: 'ab' }], ['three code letters', { code: 'ABC' }]]) expect(`a card with ${what} is refused`, await P({ action: 'add', name: 'x', kind: 'hil-connect', model: 'digital-output', specs }), 400);
  expect('"needs" that is not on or off is refused', await P({ action: 'add', name: 'x', kind: 'third-party', model: 'none', specs: { needs: { hil606: 'yes' } } }), 400);
  r = await call('catalog');
  const mine = (r.data?.products ?? []).filter((x) => [id1, id2, id3].includes(x.id));
  check('visitors get all three with their look', mine.length === 3 && mine.every((x) => x.look), JSON.stringify(mine).slice(0, 200));
  check('visitors never get the internal notes', !/"description"|"notes"|Test product\./.test(JSON.stringify(r.data)));
  const own = mine.find((x) => x.id === id3)?.specs;
  check('the rules come back as they were saved', own?.hils?.hil404 === true && own?.hils?.['hil506-plus'] === false && own?.rows === 1 && own?.units === 8, JSON.stringify(own));
  check('what it needs is stored, and a rule the server does not know is left out', own?.needs?.['rack-mount-router'] === true && !('never' in (own ?? {})), JSON.stringify(own));
  check('the hidden one is marked hidden', mine.find((x) => x.id === id3)?.visible === false);
  expect('edit name, part number and text', await P({ id: id1, name: `${TEST_PRODUCT} renamed`, sku: 'T-999', description: 'New text', visible: true }), 200);
  const row = (await call('catalog')).data?.products?.find((x) => x.id === id1);
  check('the edit is stored and the 3D model is kept', row?.name === `${TEST_PRODUCT} renamed` && row?.sku === 'T-999' && row?.model === 'box:2:steel', JSON.stringify(row));
  // "Connects with": only pairs with a test product, so no real rule is touched
  r = await P({ action: 'add', name: `${TEST_PRODUCT} HIL`, kind: 'hil-device', model: 'HIL606', visible: false, specs: { chain: 6, io: { rows: 1, AO: 16 } }, pairs: { hil404: true, self: false } });
  expect('add a HIL device with its pairs', r, 200);
  const id4 = r.data.id, pairOf = async (a, b) => (await call('catalog')).data?.pairs?.find((x) => [x.a, x.b].sort().join() === [a, b].sort().join())?.allowed;
  check('both pairs are stored', (await pairOf(id4, 'hil404')) === true && (await pairOf(id4, id4)) === false);
  const kept = (await call('catalog')).data?.products?.find((x) => x.id === id4)?.specs;
  check('its longest chain is stored', kept?.chain === 6);
  check('its IO rows and channels are stored', kept?.io?.rows === 1 && kept?.io?.AO === 16 && Object.keys(kept.io).length === 2, JSON.stringify(kept));
  expect('a pair can go back to the app\'s own rule', await P({ id: id4, name: `${TEST_PRODUCT} HIL`, visible: false, pairs: { hil404: null } }), 200);
  check('that pair is gone', (await pairOf(id4, 'hil404')) === undefined);
  expect('a catalogue product cannot be deleted', await P({ action: 'delete', id: 'hil606' }), 404);
  for (const id of [id1, id2, id3, id4]) expect(`delete ${id}`, await P({ action: 'delete', id }), 200);
  const after = (await call('catalog')).data;
  check('no test product is after, and none of its pairs', !!after?.products && !after.products.some((x) => (x.look?.name ?? '').startsWith(TEST_PRODUCT)) && !after.pairs.some((x) => [x.a, x.b].includes(id4)));

  section('Server: 3D models an admin uploads');
  const M = (body) => asOwner('admin/models', body), gz = (b) => zlib.gzipSync(b).toString('base64');
  const io = (name, x) => ({ name, face: 'front', x, y: 0, z: 44 }), webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]).toString('base64');
  const info = { size: { width: 482, height: 88, depth: 303 }, triangles: 24, mount: 'ears', units: 2, depth_body: 303, width_body: 440, front: 0, io_rows: 1, ports: [io('Conn_Analog_IO', -60), io('Conn_Digital_IO', 60)] };
  const model = { action: 'add', name: `${TEST_PRODUCT} model`, info, file: gz(testGlb()), picture: webp };
  expect('uploading needs sign-in', await call('admin/models', { body: model }), 401);
  expect('the names of the models need sign-in', await call('admin/models'), 401);
  for (const [what, change] of [['no name', { name: ' ' }], ['a file that is no 3D model', { file: gz(Buffer.from('hello, this is not a 3D model')) }], ['a file that is not squeezed', { file: testGlb().toString('base64') }], ['a file that points elsewhere', { file: gz(testGlb({ uri: 'https://example.org/x.bin' })) }],
    ['a picture that is none', { picture: gz(Buffer.from('x')) }], ['60,001 triangles', { info: { ...info, triangles: 60001 } }], ['13 units', { info: { ...info, units: 13 } }], ['a made-up connector', { info: { ...info, ports: [io('Conn_X', 0), io('Conn_Y', 1)] } }],
    ['a connector too few', { info: { ...info, ports: [io('Conn_Analog_IO', 0)] } }], ['a made-up HIL device', { info: { ...info, device: 'HIL999' } }]]) expect(`${what} is refused`, await M({ ...model, ...change }), 400);
  expect('a model that unpacks to more than 5 MB is refused', await M({ ...model, file: gz(Buffer.alloc(5 * 1024 * 1024 + 1)) }), 413);
  r = await M(model);
  expect('a good one is stored', r, 200);
  const up = r.data.model ?? {}, listed = (await call('catalog')).data.models?.find((m) => m.id === up.id);
  check('visitors get its facts, and not its name', listed?.info?.units === 2 && !JSON.stringify(listed).toLowerCase().includes('test'), JSON.stringify(listed));
  check('an admin gets its name', (await asOwner('admin/models')).data.names?.[up.id] === model.name);
  const file = await fetch(`${SITE}api/models/${up.id}.${up.version}.bin`), got = Buffer.from(await file.arrayBuffer());
  check('its file comes back as it was sent, and browsers may keep it for a year', file.status === 200 && got.toString('base64') === model.file && /max-age=31536000/.test(file.headers.get('cache-control')), `${file.status}, ${file.headers.get('cache-control')}`);
  const wrong = await fetch(`${SITE}api/models/${up.id}.0000000000.bin`);
  check('a wrong version is not there, and that answer is not kept', wrong.status === 404 && /no-store/.test(wrong.headers.get('cache-control')), `${wrong.status}, ${wrong.headers.get('cache-control')}`);
  r = await P({ action: 'add', name: `${TEST_PRODUCT} uploaded`, kind: 'hil-compatible', model: up.id });
  expect('a product can use it', r, 200);
  expect('while a product uses it, it cannot be deleted', await M({ action: 'delete', id: up.id }), 409);
  const changed = (await M({ ...model, action: 'change', id: up.id, file: gz(testGlb({ note: 'other' })) })).data.model;
  check('a changed file keeps the id and gets a new version', changed?.id === up.id && changed.version !== up.version, JSON.stringify([up.version, changed?.version]));
  expect('the product goes', await P({ action: 'delete', id: r.data.id }), 200);
  expect('then the model can go', await M({ action: 'delete', id: up.id }), 200);
  expect('and it is gone', await M({ action: 'delete', id: up.id }), 404);

  section('Server: 3D models of cards, boards and controllers');
  const box = { lo: [-20, -227, 0], hi: [20, 14, 262] }, base = { size: { width: 40, height: 262, depth: 241 }, triangles: 24, box }, two = [{ x: -64.5, y: 0, z: 0 }, { x: 64.5, y: 0, z: 0 }];
  const board = { sort: 'board', ...base, rest: box, face: 'back', plugs: two, seats: [{ x: 40, y: -80, z: 4, turn: 90, accepts: ['f28379d-launchpad'] }], ports: [{ type: 'BNC', face: 'top', x: 0, y: -50, z: 14 }] };
  const beside = { sort: 'controller', ...base, stands: 'beside', ports: [{ type: 'Sub-D 50', face: 'front', x: 0, y: -75, z: 40 }] }, seat = board.seats[0], port = board.ports[0];
  const part = (i) => M({ ...model, info: i });
  for (const [what, i] of [['an unknown sort', { ...base, sort: 'spaceship' }], ['a card without its box', { ...base, sort: 'card', box: undefined }], ['a box that is inside out', { ...base, sort: 'card', box: { lo: box.hi, hi: box.lo } }],
    ['a board with one plug', { ...board, plugs: two.slice(1) }], ['a board with analog on the right', { ...board, plugs: [...two].reverse() }], ['a board with its plugs at the side', { ...board, face: 'left' }], ['five places for controllers', { ...board, seats: Array(5).fill(seat) }],
    ['a place that is turned by 45°', { ...board, seats: [{ ...seat, turn: 45 }] }], ['a place for nothing', { ...board, seats: [{ ...seat, accepts: [] }] }], ['a place with a strange controller id', { ...board, seats: [{ ...seat, accepts: ['<b>'] }] }],
    ['a made-up plug', { ...board, ports: [{ ...port, type: 'HDMI' }] }], ['connectors that look two ways', { ...board, ports: [port, { ...port, face: 'front' }] }], ['65 connectors', { ...board, ports: Array(65).fill(port) }],
    ['a controller that floats', { ...beside, stands: 'air' }], ['a controller that plugs in like code', { ...beside, stands: 'board', like: 'a b' }]]) expect(`${what} is refused`, await part(i), 400);
  const parts = [];
  for (const [what, i] of [['a card', { sort: 'card', ...base }], ['a board', { ...board, note: 'SECRET' }], ['a controller', beside]]) {
    r = await part(i);
    expect(`${what} is stored`, r, 200);
    if (r.data.model) parts.push(r.data.model);
  }
  const mineNow = (await call('catalog')).data.models?.filter((m) => parts.some((p) => p.id === m.id)) ?? [];
  check('visitors get their facts, nothing more', mineNow.length === 3 && mineNow.find((m) => m.info.sort === 'board')?.info.seats[0].turn === 90 && !/SECRET|TEST/.test(JSON.stringify(mineNow)), JSON.stringify(mineNow).slice(0, 300));
  expect('a card cannot turn into a board', await M({ ...model, action: 'change', id: parts[0]?.id, info: board }), 409);
  expect('nor into a rack device', await M({ ...model, action: 'change', id: parts[0]?.id }), 409);
  r = await P({ action: 'add', name: `${TEST_PRODUCT} card`, kind: 'hil-connect', model: parts[0]?.id, visible: false, specs: { channels: { AO: 8, DI: 4, selectable: ['AO'] }, code: 'QQ' } });
  expect('a product with a card and its code letters', r, 200);
  const cardSpecs = (await call('catalog')).data.products?.find((x) => x.id === r.data.id)?.specs;
  check('the letters come back, and which channels have a switch', cardSpecs?.code === 'QQ' && cardSpecs.channels?.selectable?.join() === 'AO', JSON.stringify(cardSpecs));
  await P({ action: 'delete', id: r.data.id });
  for (const p of parts) expect(`delete ${p.id}`, await M({ action: 'delete', id: p.id }), 200);

  section('Server: ready-made racks');
  const K = (body, token = owner.token) => call('admin/racks', { token, body }), setup = { rack: 'rack-42u', version: 2, testbedName: 'x', items: [{ unit: 1, product: 'hil606', id: 'a' }], connections: [] };
  expect('a visitor cannot read the admin list', await call('admin/racks'), 401);
  expect('a visitor cannot add a rack', await K({ action: 'add', name: 'x', config: setup }, null), 401);
  r = await K({ action: 'add', name: `${TEST_PRODUCT} rack S`, config: setup });
  expect('an admin adds one', r, 200);
  const rid = r.data.id, seen = async () => (await call('catalog')).data?.racks?.find((x) => x.id === rid);
  let it = await seen();
  check('visitors get it, letter for letter as it was saved', JSON.stringify(it?.config) === JSON.stringify(setup) && it.visible === true && it.start === false, JSON.stringify(it));
  check('visitors do not get who changed it', !!it && !('updated_by' in it));
  for (const [what, body] of [['no name', { name: ' ', config: setup }], ['no setup', { name: 'x' }], ['an empty rack', { name: 'x', config: { ...setup, items: [] } }], ['a setup without a rack', { name: 'x', config: { items: setup.items } }],
    ['a unit without a place', { name: 'x', config: { ...setup, items: [{ product: 'hil606' }] } }], ['61 units', { name: 'x', config: { ...setup, items: Array(61).fill(setup.items[0]) } }]]) expect(`${what} is refused`, await K({ action: 'add', ...body }), 400);
  expect('a setup that is far too large is refused', await K({ action: 'add', name: 'x', config: { ...setup, testbedName: 'x'.repeat(61000) } }), 413);
  expect('rename it', await K({ id: rid, name: `${TEST_PRODUCT} rack T` }), 200);
  it = await seen();
  check('the name is new and the setup is kept', it?.name === `${TEST_PRODUCT} rack T` && it.config?.items?.length === 1, JSON.stringify(it));
  expect('hide it', await K({ id: rid, visible: false }), 200);
  it = await seen();
  check('visitors get no name and no setup of a hidden rack', it?.visible === false && it.name === null && it.config === null, JSON.stringify(it));
  expect('a hidden rack cannot be the first', await K({ action: 'start', id: rid }), 409);
  expect('an added rack has no original to go back to', await K({ id: rid, config: null }), 400);
  expect('the app\'s own rack cannot be deleted', await K({ action: 'delete', id: 'example-bms' }), 409);
  expect('an unknown rack is not made by accident', await K({ id: 'no-such-rack', name: 'x' }), 404);
  expect('delete it', await K({ action: 'delete', id: rid }), 200);
  check('it is gone', (await seen()) === undefined);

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
  check('the test admin is gone from the list', r.data.people?.length > 0 && !r.data.people.some((p) => p.email === TEST_EMAIL));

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
    parts: [...quote.parts, { group: 'HIL devices', lines: [{ part: '', name: 'Visit http://example.org/now', qty: 1 }] },
      { group: 'Cables and accessories', lines: [{ part: null, name: 'Network switch, ethernet, USB and power cables are not included', qty: 1, own: true }] }] } });
  expect('a request with a real address is stored', r, 200);
  check('the email to the visitor goes out', r.data.emailed === true, 'The server stored the request but sent no email. Is HILCFG_RESEND_KEY in .env, and was the app uploaded after that?');
  r = await asOwner('admin/quotes');
  const asked = (Array.isArray(r.data) ? r.data : []).filter((q) => q.name === 'TEST Delete-me');
  const mail = fs.readFileSync(new URL('../server/api/_mail.php', import.meta.url), 'utf8');
  check('the email has two links, the setup and its PDF, and none to a website', mail.match(/<a href=/g)?.length === 2 && !/www\.typhoon-hil\.com/.test(mail));
  check('the admin list says which email went out', asked.find((q) => q.email === QUOTE_EMAIL)?.email_state === 'skipped' && asked.find((q) => q.email === QUOTE_EMAIL_REAL)?.email_state === 'sent',
    JSON.stringify(asked.map((q) => [q.email, q.email_state])));
  check('the admin list keeps that the switch is the visitor\'s own', asked.find((q) => q.email === QUOTE_EMAIL_REAL)?.parts?.some((g) => g.lines.some((x) => x.own === true)));
  check('the admin list shows no prices and no sender address', asked.length > 0 && asked.every((q) => !('pricing' in q) && !('currency' in q) && !('sender_hash' in q)));
  const left = removeTestQuotes();
  check('the test requests are deleted again', left === 0, left === null ? 'SSH did not answer. The test requests are still in the database.' : `${left} left`);
  note('The form itself is sent by the browser tests.');
}
