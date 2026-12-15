// Ingreso con Microsoft 365 (Entra ID): OpenID Connect con código + PKCE + secreto de cliente.
// Mismo esquema que el Panel de operaciones (server/sso.mjs).
// Por defecto usa la App registration de SharePoint (GRAPH_*); se puede usar otra con SSO_TENANT_ID/SSO_CLIENT_ID/SSO_CLIENT_SECRET.
// En la App registration debe existir la URI de redirección (plataforma Web):  <BASE_URL>/auth/callback
'use strict';
const crypto = require('node:crypto');

const PENDIENTE_MS = 10 * 60 * 1000;
const pendientes = new Map();
const lista = (v) => String(v || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const b64url = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function config(env = process.env) {
  const c = {
    baseUrl: String(env.BASE_URL || '').replace(/\/+$/, ''),
    tenant: String(env.SSO_TENANT_ID || env.GRAPH_TENANT_ID || ''),
    clientId: String(env.SSO_CLIENT_ID || env.GRAPH_CLIENT_ID || ''),
    clientSecret: String(env.SSO_CLIENT_SECRET || env.GRAPH_CLIENT_SECRET || ''),
    dominios: lista(env.SSO_DOMINIOS || 'tarragona.cl'),
    admins: lista(env.SSO_ADMINS),
  };
  c.activo = !!(c.baseUrl && c.tenant && c.clientId && c.clientSecret);
  c.redirectUri = `${c.baseUrl}/auth/callback`;
  return c;
}

function limpiar() { const lim = Date.now() - PENDIENTE_MS; for (const [s, x] of pendientes) if (x.t < lim) pendientes.delete(s); }

function iniciar(c) {
  limpiar();
  const state = crypto.randomBytes(16).toString('hex');
  const nonce = crypto.randomBytes(16).toString('hex');
  const verifier = b64url(crypto.randomBytes(32));
  pendientes.set(state, { nonce, verifier, t: Date.now() });
  const q = new URLSearchParams({
    client_id: c.clientId, response_type: 'code', redirect_uri: c.redirectUri, response_mode: 'query',
    scope: 'openid profile email', state, nonce,
    code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return { state, url: `https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/oauth2/v2.0/authorize?${q}` };
}

function claimsDe(idToken) {
  const p = String(idToken || '').split('.'); if (p.length !== 3) return null;
  try { return JSON.parse(Buffer.from(p[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch { return null; }
}

// Valida los claims del id_token (el token llega directo desde Microsoft por TLS).
function validar(cl, c, nonce, ahora = Math.floor(Date.now() / 1000)) {
  if (!cl || typeof cl !== 'object') return 'token ilegible';
  if (cl.aud !== c.clientId) return 'aud';
  if (cl.tid !== c.tenant) return 'tid';
  if (cl.iss !== `https://login.microsoftonline.com/${c.tenant}/v2.0`) return 'iss';
  const a = Buffer.from(String(cl.nonce || '')), b = Buffer.from(String(nonce || ''));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return 'nonce';
  if (Number(cl.exp || 0) < ahora - 60) return 'exp';
  return null;
}

const correoDe = (cl) => String(cl.email || cl.preferred_username || cl.upn || '').trim().toLowerCase();
const dominioOk = (correo, dominios) => { const i = correo.lastIndexOf('@'); return i > 0 && dominios.includes(correo.slice(i + 1)); };

// Completa el ingreso. Devuelve { ok, correo, nombre } o { ok:false, error, detalle }.
async function terminar(c, { state, code, cookieState, error, errorDescription }) {
  if (error) return { ok: false, error: 'microsoft', detalle: String(errorDescription || error).slice(0, 200) };
  const x = pendientes.get(String(state || ''));
  if (!x || !cookieState || cookieState !== state || Date.now() - x.t > PENDIENTE_MS || !code) return { ok: false, error: 'estado' };
  pendientes.delete(state);
  let r;
  try {
    r = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'authorization_code', code: String(code),
        redirect_uri: c.redirectUri, code_verifier: x.verifier, scope: 'openid profile email',
      }).toString(),
      signal: AbortSignal.timeout(15000),
    });
  } catch { return { ok: false, error: 'token', detalle: 'sin conexión con Microsoft' }; }
  const body = await r.json().catch(() => ({}));
  if (r.status !== 200 || !body.id_token) return { ok: false, error: 'token', detalle: `HTTP ${r.status} ${body.error || ''}`.trim() };
  const cl = claimsDe(body.id_token);
  const malo = validar(cl, c, x.nonce);
  if (malo) return { ok: false, error: 'token', detalle: `claims inválidos (${malo})` };
  const correo = correoDe(cl);
  if (!correo || !dominioOk(correo, c.dominios)) return { ok: false, error: 'dominio', detalle: correo };
  return { ok: true, correo, nombre: String(cl.name || '') };
}

const urlSalida = (c) => `https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/oauth2/v2.0/logout?${new URLSearchParams({ post_logout_redirect_uri: `${c.baseUrl}/login` })}`;

module.exports = { config, iniciar, terminar, urlSalida, validar, dominioOk };
