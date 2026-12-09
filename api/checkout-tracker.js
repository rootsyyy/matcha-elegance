// Fonction serverless Vercel : relais entre le site et Airtable pour le suivi
// des paniers abandonnés. Le jeton Airtable reste côté serveur (variables
// d'environnement AIRTABLE_TOKEN). La base et la table ne sont pas secrètes :
// elles ont une valeur par défaut, surchargeable par AIRTABLE_BASE / AIRTABLE_TABLE.
//
//   POST  { fields }      -> crée une ligne « À rappeler », renvoie { id }
//   PATCH { id, fields }  -> passe la ligne en « Converti », renvoie { ok: true }

const RECORD_ID = /^rec[A-Za-z0-9]{14}$/;
const DATE      = /^\d{4}-\d{2}-\d{2}$/;

const MAX_LENGTH = {
  'Nom':       100,
  'Téléphone': 30,
  'Ville':     100,
  'Date':      10,
  'Statut':    20
};

// Statut autorisé pour chaque méthode
const STATUT = {
  POST:  'À rappeler',
  PATCH: 'Converti'
};

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function readBody(req) {
  let body = req.body;
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') body = JSON.parse(body);
  return body;
}

// Renvoie les champs nettoyés, ou null s'ils ne sont pas valides
function validateFields(fields, method) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return null;

  const keys = Object.keys(fields);
  if (keys.length !== Object.keys(MAX_LENGTH).length) return null;

  const clean = {};
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(MAX_LENGTH, key)) return null;
    const value = fields[key];
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed.length > MAX_LENGTH[key]) return null;
    clean[key] = trimmed;
  }

  if (clean['Statut'].normalize('NFC') !== STATUT[method]) return null;
  clean['Statut'] = STATUT[method];
  if (!DATE.test(clean['Date'])) return null;
  if (method === 'POST' && !clean['Téléphone']) return null;

  return clean;
}

module.exports = async function handler(req, res) {
  const method = req.method;
  if (method !== 'POST' && method !== 'PATCH') {
    res.setHeader('Allow', 'POST, PATCH');
    return send(res, 405, { error: 'Méthode non autorisée' });
  }

  const AIRTABLE_TOKEN = process.env.AIRTABLE_TOKEN;
  const AIRTABLE_BASE  = process.env.AIRTABLE_BASE  || 'appuIQgROKf4OPTKA';
  const AIRTABLE_TABLE = process.env.AIRTABLE_TABLE || 'tblMnjGoupsJdQe3V';
  if (!AIRTABLE_TOKEN) {
    console.error('checkout-tracker: configuration Airtable manquante');
    return send(res, 500, { error: 'Configuration manquante' });
  }

  let body;
  try {
    body = readBody(req);
  } catch (e) {
    return send(res, 400, { error: 'Requête invalide' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return send(res, 400, { error: 'Requête invalide' });
  }

  const allowedKeys = method === 'PATCH' ? ['id', 'fields'] : ['fields'];
  if (Object.keys(body).some(k => !allowedKeys.includes(k))) {
    return send(res, 400, { error: 'Requête invalide' });
  }

  const fields = validateFields(body.fields, method);
  if (!fields) return send(res, 400, { error: 'Champs invalides' });

  let url = 'https://api.airtable.com/v0/' +
    encodeURIComponent(AIRTABLE_BASE) + '/' + encodeURIComponent(AIRTABLE_TABLE);

  if (method === 'PATCH') {
    if (typeof body.id !== 'string' || !RECORD_ID.test(body.id)) {
      return send(res, 400, { error: 'Identifiant invalide' });
    }
    url += '/' + body.id;
  }

  let response, data;
  try {
    response = await fetch(url, {
      method,
      headers: {
        'Authorization': 'Bearer ' + AIRTABLE_TOKEN,
        'Content-Type':  'application/json'
      },
      body: JSON.stringify({ fields })
    });
    data = await response.json().catch(() => null);
  } catch (e) {
    console.error('checkout-tracker: Airtable injoignable');
    return send(res, 502, { error: 'Service indisponible' });
  }

  if (!response.ok) {
    console.error('checkout-tracker: Airtable a répondu ' + response.status);
    return send(res, 502, { error: 'Service indisponible' });
  }

  if (method === 'POST') {
    const id = data && typeof data.id === 'string' && RECORD_ID.test(data.id) ? data.id : null;
    return send(res, id ? 201 : 502, id ? { id } : { error: 'Service indisponible' });
  }
  return send(res, 200, { ok: true });
};
