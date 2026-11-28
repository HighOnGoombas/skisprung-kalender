// Google-Anmeldung im Browser (Weiterleitung, kein Popup) und ein kleiner Calendar-API-Client.

const API = 'https://www.googleapis.com/calendar/v3';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const TOKEN_KEY = 'ski.token';
const PENDING_KEY = 'ski.pending';

export class AuthError extends Error {}

const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

export function getToken() {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY));
    return t && t.expiresAt > Date.now() + 60000 ? t.accessToken : null;
  } catch { return null; }
}

export function clearToken() { localStorage.removeItem(TOKEN_KEY); }

// Leitet zu Google weiter; nach der Rückkehr liefert handleRedirect() die gemerkte Aktion.
export function login(clientId, action) {
  const state = crypto.randomUUID();
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ state, action }));
  location.assign(`${AUTH_URL}?${new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE, state,
  })}`);
}

// Wertet die Rückkehr von Google aus. Liefert { action } bei Erfolg, { error } bei Abbruch, sonst null.
export function handleRedirect() {
  if (!/(^#|&)(access_token|error)=/.test(location.hash)) return null;
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);

  let pending = null;
  try { pending = JSON.parse(sessionStorage.getItem(PENDING_KEY)); } catch { /* ignorieren */ }
  sessionStorage.removeItem(PENDING_KEY);
  if (!pending || pending.state !== params.get('state')) return { error: 'Die Anmeldung konnte nicht zugeordnet werden. Bitte noch einmal versuchen.' };
  if (params.has('error')) return { error: 'Die Anmeldung bei Google wurde abgebrochen.' };

  localStorage.setItem(TOKEN_KEY, JSON.stringify({
    accessToken: params.get('access_token'),
    expiresAt: Date.now() + Number(params.get('expires_in') ?? 3600) * 1000,
  }));
  return { action: pending.action };
}

export async function api(method, path, { body, query, allow = [] } = {}) {
  const token = getToken();
  if (!token) throw new AuthError('Nicht angemeldet');
  const url = `${API}${path}${query ? `?${new URLSearchParams(query)}` : ''}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { clearToken(); throw new AuthError('Anmeldung abgelaufen'); }
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    const rateLimited = res.status === 429 || (res.status === 403 && /rateLimit/i.test(JSON.stringify(data?.error ?? '')));
    if ((rateLimited || res.status >= 500) && attempt < 5) {
      await new Promise((r) => setTimeout(r, 800 * 2 ** attempt + Math.random() * 400));
      continue;
    }
    if (!res.ok && !allow.includes(res.status)) {
      throw new Error(`Google Kalender meldet einen Fehler (HTTP ${res.status}): ${data?.error?.message ?? 'unbekannt'}`);
    }
    return { status: res.status, data };
  }
}
