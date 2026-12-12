// A player id the room can trust. After the Discord sign-in the Worker works out the player's id from their Discord
// user id with a keyed hash, and signs a ticket for it (apps/discord/worker). The page hands the ticket to the room
// as its first message, and the room keeps the id only if the signature holds, so no page can say it is someone
// else. Without PLAYER_SECRET nobody gets a ticket, and the room keeps no records.
//
// Rotating PLAYER_SECRET gives every player a new id, which orphans every record kept under the old one.

const TICKET_MS = 24 * 3600_000; // longer than anyone keeps an Activity open
const enc = new TextEncoder();

const key = (secret: string): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const b64url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const unb64url = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

// account names the service as well as the user (discord:<user id>), so two services' ids can never make the same
// player. The prefixes keep a player id and a ticket's signature from ever being the hash of the same input.
export async function playerId(secret: string, account: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', await key(secret), enc.encode(`pid:${account}`));
  return `p${b64url(mac.slice(0, 16))}`;
}

export async function signTicket(secret: string, pid: string, now = Date.now()): Promise<string> {
  const body = `${pid}.${now + TICKET_MS}`;
  return `${body}.${b64url(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(`ticket:${body}`)))}`;
}

// The player id in a ticket, or null if it is forged, expired or not a ticket at all. In base64url a player id's 16
// bytes are 22 characters and a signature's 32 bytes are 43.
export async function readTicket(secret: string, ticket: string, now = Date.now()): Promise<string | null> {
  const [, pid = '', exp = '', sig = ''] = /^(p[\w-]{22})\.(\d{13})\.([\w-]{43})$/.exec(ticket) ?? [];
  if (!pid || Number(exp) < now) return null;
  return (await crypto.subtle.verify('HMAC', await key(secret), unb64url(sig), enc.encode(`ticket:${pid}.${exp}`))) ? pid : null;
}
