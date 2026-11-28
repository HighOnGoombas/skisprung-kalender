// Google-Anmeldung (OAuth für Desktop-Apps, PKCE) und ein kleiner Calendar-API-Client – ohne Abhängigkeiten.
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const API = 'https://www.googleapis.com/calendar/v3';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

// Eigener Kalender: minimale Berechtigung (nur von dieser App angelegte Kalender).
// Bestehender Kalender (calendarId gesetzt): Termine in vorhandenen Kalendern verwalten.
export const scopeFor = (config) => config.calendarId
  ? 'https://www.googleapis.com/auth/calendar.events'
  : 'https://www.googleapis.com/auth/calendar.app.created';

async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* Link steht in der Konsole */ }
}

export async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(params) });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google-Anmeldung fehlgeschlagen: ${data.error_description ?? data.error ?? res.status}`);
  return data;
}

// port 0 = freier Port (Desktop-Clients); Web-Clients brauchen einen fest registrierten Port
export function interactiveLogin(client, scope, { port = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(16).toString('hex');
    let redirectUri;

    const server = createServer(async (req, res) => {
      const url = new URL(req.url, redirectUri);
      if (!url.searchParams.has('code') && !url.searchParams.has('error')) { res.writeHead(404).end(); return; }
      const finish = (msg, err) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<p style="font:16px sans-serif">${msg}</p>`);
        server.close();
        err ? reject(err) : null;
      };
      if (url.searchParams.get('state') !== state) return finish('Ungültige Antwort.', new Error('OAuth-State stimmt nicht überein.'));
      if (url.searchParams.has('error')) return finish('Anmeldung abgebrochen.', new Error(`Anmeldung abgebrochen: ${url.searchParams.get('error')}`));
      try {
        const token = await tokenRequest({
          grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: redirectUri,
          client_id: client.client_id, client_secret: client.client_secret, code_verifier: verifier,
        });
        finish('Anmeldung erfolgreich – dieses Fenster kann geschlossen werden.');
        resolve(token);
      } catch (e) { finish('Anmeldung fehlgeschlagen.', e); }
    });

    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      redirectUri = `http://127.0.0.1:${server.address().port}`;
      const url = `${AUTH_URL}?${new URLSearchParams({
        client_id: client.client_id, redirect_uri: redirectUri, response_type: 'code', scope,
        access_type: 'offline', prompt: 'consent', state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      })}`;
      console.log(`\nBitte im Browser bei Google anmelden. Falls sich kein Fenster öffnet, diesen Link öffnen:\n${url}\n`);
      openBrowser(url);
    });
  });
}

export async function connect(config, paths) {
  const creds = await readJson(paths.credentials);
  const client = creds?.installed ?? creds?.web;
  if (!client?.client_id) {
    throw new Error(`credentials.json fehlt oder ist ungültig (${paths.credentials}).\nEinrichtung: siehe README.md, Abschnitt "Einmalige Google-Einrichtung".`);
  }
  const scope = scopeFor(config);
  let token = await readJson(paths.token);
  if (token?.scope !== scope || !token.refresh_token) token = null;

  const save = async (fresh) => {
    token = { ...token, ...fresh, scope, expires_at: Date.now() + (fresh.expires_in - 60) * 1000 };
    await writeFile(paths.token, JSON.stringify(token, null, 2));
  };

  if (!token) await save(await interactiveLogin(client, scope));

  async function accessToken() {
    if (Date.now() < token.expires_at) return token.access_token;
    try {
      await save(await tokenRequest({
        grant_type: 'refresh_token', refresh_token: token.refresh_token,
        client_id: client.client_id, client_secret: client.client_secret,
      }));
    } catch {
      // Refresh-Token abgelaufen (z. B. OAuth-App im Testmodus: nach 7 Tagen) → neu anmelden
      token = null;
      await save(await interactiveLogin(client, scope));
    }
    return token.access_token;
  }

  return makeApi(accessToken);
}

// Liefert { status, data }; wirft bei allen Fehlern außer den in `allow` genannten Statuscodes.
export function makeApi(accessToken) {
  return async function api(method, path, { body, query, allow = [] } = {}) {
    const url = `${API}${path}${query ? `?${new URLSearchParams(query)}` : ''}`;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${await accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const retryable = res.status === 429 || res.status >= 500 || (res.status === 403 && /rateLimit/i.test(await res.clone().text()));
      if (retryable && attempt < 5) { await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt)); continue; }
      const data = res.status === 204 ? null : await res.json().catch(() => null);
      if (!res.ok && !allow.includes(res.status)) {
        throw new Error(`Google Calendar API ${method} ${path}: HTTP ${res.status} ${data?.error?.message ?? ''}`);
      }
      return { status: res.status, data };
    }
  };
}
