// Tests de api/checkout-tracker.js avec un faux fetch (aucun appel à Airtable).
// Lancer : node --test tests/

const test   = require('node:test');
const assert = require('node:assert');
const handler = require('../api/checkout-tracker.js');

const FAKE_TOKEN = 'fake-token-for-tests';
const RECORD     = 'recABCDEFGHIJ1234';

function fields(statut, overrides) {
  return Object.assign({
    'Nom': 'Awa Diop', 'Téléphone': '+221 77 000 00 00', 'Ville': 'Dakar',
    'Date': '2026-12-07', 'Statut': statut
  }, overrides);
}

function fakeRes() {
  return {
    statusCode: 200, headers: {}, body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(b) { this.body = b || ''; }
  };
}

async function call(method, body, airtableReply) {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, opts });
    const reply = airtableReply || { status: 200, json: { id: RECORD } };
    return { ok: reply.status < 300, status: reply.status, json: async () => reply.json };
  };
  const res = fakeRes();
  await handler({ method, body }, res);
  return { res, calls, json: res.body ? JSON.parse(res.body) : null };
}

test.beforeEach(() => {
  process.env.AIRTABLE_TOKEN = FAKE_TOKEN;
  process.env.AIRTABLE_BASE  = 'appTEST';
  process.env.AIRTABLE_TABLE = 'tblTEST';
});

test('POST crée une ligne À rappeler et renvoie seulement l\'id', async () => {
  const { res, calls, json } = await call('POST', { fields: fields('À rappeler') });
  assert.strictEqual(res.statusCode, 201);
  assert.deepStrictEqual(json, { id: RECORD });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, 'https://api.airtable.com/v0/appTEST/tblTEST');
  assert.strictEqual(calls[0].opts.method, 'POST');
  assert.strictEqual(calls[0].opts.headers.Authorization, 'Bearer ' + FAKE_TOKEN);
  assert.deepStrictEqual(JSON.parse(calls[0].opts.body), { fields: fields('À rappeler') });
  assert.ok(!res.body.includes(FAKE_TOKEN));
});

test('POST accepte un corps JSON en texte', async () => {
  const { res } = await call('POST', JSON.stringify({ fields: fields('À rappeler') }));
  assert.strictEqual(res.statusCode, 201);
});

test('PATCH passe la ligne en Converti', async () => {
  const { res, calls, json } = await call('PATCH', { id: RECORD, fields: fields('Converti') });
  assert.strictEqual(res.statusCode, 200);
  assert.deepStrictEqual(json, { ok: true });
  assert.strictEqual(calls[0].url, 'https://api.airtable.com/v0/appTEST/tblTEST/' + RECORD);
  assert.strictEqual(calls[0].opts.method, 'PATCH');
});

test('les autres méthodes sont refusées', async () => {
  for (const m of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
    const { res, calls } = await call(m, {});
    assert.strictEqual(res.statusCode, 405, m);
    assert.strictEqual(res.headers.allow, 'POST, PATCH');
    assert.strictEqual(calls.length, 0);
  }
});

test('identifiant de ligne invalide refusé', async () => {
  for (const id of ['rec123', 'recABCDEFGHIJ12345', 'tblABCDEFGHIJ1234', '../tblX', 'recABCDEFGHIJ123/', 42, undefined]) {
    const { res, calls } = await call('PATCH', { id, fields: fields('Converti') });
    assert.strictEqual(res.statusCode, 400, String(id));
    assert.strictEqual(calls.length, 0);
  }
});

test('statut non autorisé ou inversé refusé', async () => {
  const cases = [
    ['POST', { fields: fields('Converti') }],
    ['POST', { fields: fields('Autre') }],
    ['PATCH', { id: RECORD, fields: fields('À rappeler') }]
  ];
  for (const [m, body] of cases) {
    const { res, calls } = await call(m, body);
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(calls.length, 0);
  }
});

test('champs inconnus, manquants, non textuels ou trop longs refusés', async () => {
  const bad = [
    { fields: Object.assign(fields('À rappeler'), { 'Email': 'x' }) },
    { fields: (({ Ville, ...rest }) => rest)(fields('À rappeler')) },
    { fields: fields('À rappeler', { 'Nom': 12 }) },
    { fields: fields('À rappeler', { 'Nom': 'a'.repeat(101) }) },
    { fields: fields('À rappeler', { 'Téléphone': '1'.repeat(31) }) },
    { fields: fields('À rappeler', { 'Téléphone': '  ' }) },
    { fields: fields('À rappeler', { 'Date': 'demain' }) },
    { fields: fields('À rappeler'), extra: true },
    { id: RECORD, fields: fields('À rappeler') },
    [],
    null
  ];
  for (const body of bad) {
    const { res, calls } = await call('POST', body);
    assert.strictEqual(res.statusCode, 400, JSON.stringify(body));
    assert.strictEqual(calls.length, 0);
  }
});

test('JSON invalide refusé', async () => {
  const { res } = await call('POST', '{pas du json');
  assert.strictEqual(res.statusCode, 400);
});

test('erreur Airtable : 502 sans fuite du jeton ni du détail', async () => {
  const logs = [];
  const orig = console.error;
  console.error = (...a) => logs.push(a.join(' '));
  try {
    const { res } = await call('POST', { fields: fields('À rappeler') },
      { status: 401, json: { error: 'AUTHENTICATION_REQUIRED ' + FAKE_TOKEN } });
    assert.strictEqual(res.statusCode, 502);
    assert.ok(!res.body.includes(FAKE_TOKEN));
    assert.ok(!res.body.includes('AUTHENTICATION'));
    assert.ok(logs.every(l => !l.includes(FAKE_TOKEN)));
  } finally {
    console.error = orig;
  }
});

test('configuration manquante : 500 sans appel', async () => {
  delete process.env.AIRTABLE_TOKEN;
  const { res, calls } = await call('POST', { fields: fields('À rappeler') });
  assert.strictEqual(res.statusCode, 500);
  assert.strictEqual(calls.length, 0);
});
