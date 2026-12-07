// Linked Roles: a Discord server can give a role to players who have done enough in Thick Shift. A player links from
// the server's role settings, which open the app's Linked Roles Verification URL (/linked-role, set in the Developer
// Portal). That signs them in with role_connections.write, and the Worker puts their record's totals on the link
// (role-metadata.json says what each means to Discord). No token is kept, so the totals are those of the last time
// they linked; linking again brings them up to date.
//
// Off unless LINKED_ROLES is set, so it can be tried on one account before anyone else can reach it.
import { playerId } from '@thick-shift/game/ticket';

export interface RolesEnv {
  DISCORD_CLIENT_ID: string;
  DISCORD_CLIENT_SECRET: string;
  PLAYER_SECRET?: string;
  DB?: D1Database;
  LINKED_ROLES?: string;
}

const STATE = 'ts_link_state';

// /linked-role: off to Discord to sign in, with a state cookie so the callback answers only the browser that left.
export function startLink(req: Request, env: RolesEnv): Response {
  const state = crypto.randomUUID(),
    url = new URL('https://discord.com/oauth2/authorize');
  url.search = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    redirect_uri: callback(req),
    response_type: 'code',
    scope: 'identify role_connections.write',
    state,
    prompt: 'consent',
  }).toString();
  return new Response(null, {
    status: 302,
    headers: { Location: url.toString(), 'Set-Cookie': `${STATE}=${state}; Path=/linked-role; Max-Age=600; HttpOnly; Secure; SameSite=Lax` },
  });
}

// /linked-role/callback: trade the code, find the player's record and put its totals on their link.
export async function finishLink(req: Request, env: RolesEnv): Promise<Response> {
  const url = new URL(req.url),
    code = url.searchParams.get('code'),
    state = url.searchParams.get('state'),
    cookie = req.headers.get('Cookie')?.match(new RegExp(`(?:^|; )${STATE}=([\\w-]+)`))?.[1];
  if (!code || !state || state !== cookie) return page(400, "That link has expired. Start again from your server's settings.");
  const token = await tradeCode(env, code, callback(req));
  if (!token) return page(502, 'Discord did not sign you in. Try again.');
  const auth = { Authorization: `Bearer ${token}` },
    me: { id?: string } = await fetch('https://discord.com/api/v10/users/@me', { headers: auth }).then(m => (m.ok ? m.json() : {}));
  if (!me.id) return page(502, 'Discord did not say who you are. Try again.');
  const put = await fetch(`https://discord.com/api/v10/users/@me/applications/${env.DISCORD_CLIENT_ID}/role-connection`, {
    method: 'PUT',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ platform_name: 'Thick Shift', metadata: await totals(env, me.id) }),
  });
  if (!put.ok) return page(502, 'Discord did not take your totals. Try again.');
  return page(
    200,
    'Linked. Your Thick Shift totals are on your Discord account now, and you can close this tab. Link again after you play to bring them up to date.'
  );
}

// The keys of role-metadata.json, from the player's record. Nothing yet for a player with none.
async function totals(env: RolesEnv, userId: string): Promise<Record<string, number>> {
  const none = { nights_survived: 0, runs_finished: 0, hours_on_shift: 0 };
  if (!env.PLAYER_SECRET || !env.DB) return none;
  const pid = await playerId(env.PLAYER_SECRET, `discord:${userId}`);
  const row = await env.DB.prepare('SELECT survived, runs, shift FROM players WHERE pid = ?')
    .bind(pid)
    .first<{ survived: number; runs: number; shift: number }>();
  return row ? { nights_survived: row.survived, runs_finished: row.runs, hours_on_shift: Math.floor(row.shift / 3600) } : none;
}

// Trades an OAuth code for an access token, or null. redirect: the redirect_uri the code was asked for, if any (the
// Activity's commands.authorize has none).
export async function tradeCode(env: RolesEnv, code: string, redirect?: string): Promise<string | null> {
  const r = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
      ...(redirect && { redirect_uri: redirect }),
    }),
  });
  const d = await r.json<{ access_token?: unknown }>().catch((): { access_token?: unknown } => ({}));
  return r.ok && typeof d.access_token === 'string' ? d.access_token : null;
}

const callback = (req: Request): string => `${new URL(req.url).origin}/linked-role/callback`;
const page = (status: number, text: string): Response =>
  new Response(`<!doctype html><meta charset="utf-8"><title>Thick Shift</title><p>${text}</p>`, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': `${STATE}=; Path=/linked-role; Max-Age=0` },
  });
