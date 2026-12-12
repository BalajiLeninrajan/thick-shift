// Running as a Discord Activity. Discord loads the page in an iframe at <client id>.discordsays.com and its
// proxy forwards every same-origin request, the room WebSocket included, to this app's Worker (the "/" URL
// mapping in the Developer Portal). Everyone who opens the Activity in one channel shares its instanceId, which
// becomes the room, so nobody types a code. Importing this module sets the game's platform hooks (the game's
// state.ts) and starts talking to Discord. boot.ts imports it only inside Discord, and the build gives it and the
// SDK their own chunk, so elsewhere the SDK is never fetched.
import { DiscordSDK } from '@discord/embedded-app-sdk';
import { unlockAudio } from '@thick-shift/game/audio';
import { byId, errorText, esc } from '@thick-shift/game/dom';
import { host } from '@thick-shift/game/net';
import { game, platform } from '@thick-shift/game/state';
import type { Invite, OverlayScreen } from '@thick-shift/game/types';
import { card, guardName, INTRO, messageScreen } from '@thick-shift/game/ui';

// All '' until Discord answers. guard: this player's guard id in the room, or '' if they did not sign in.
const discord = { room: '', name: '', guard: '' };

async function connect(): Promise<void> {
  const { clientId } = await fetch('/api/discord/config').then(r => r.json() as Promise<{ clientId: string }>);
  if (!clientId) throw new Error('DISCORD_CLIENT_ID is not set on the Worker.');
  const ds = new DiscordSDK(clientId);
  await ds.ready();
  const room = `d-${ds.instanceId.replace(/[^\w-]/g, '').slice(0, 80)}`;
  const user = await signIn(ds, clientId);
  discord.name = user?.name ?? '';
  discord.guard = user ? await guardId(ds.instanceId, user.id) : '';
  platform.ticket = user?.ticket ?? '';
  platform.guild = ds.guildId ?? '';
  platform.channel = ds.channelId ?? '';
  discord.room = room;
  if (user) presence(ds);
}

// Rich Presence: what the player is doing, on their Discord profile while the Activity is open. Discord limits how
// often it can change (about five times in 20 seconds), so it is checked every 2 seconds and set only when it changes.
// It needs the rpc.activities.write permission from the sign-in; without it Discord refuses, and nothing else changes.
type Phase = NonNullable<typeof game.S>['phase'];
const DOING: Record<Phase, (night: number) => string> = {
  lobby: () => 'In the lobby',
  play: n => `Night ${n}`,
  win: n => `Survived night ${n}`,
  dead: n => `Flattened on night ${n}`,
  won: () => 'Finished the run',
};
function presence(ds: DiscordSDK): void {
  let details = '',
    state = '',
    since = 0;
  setInterval(() => {
    const S = game.S;
    if (!S) return;
    const now = DOING[S.phase](S.night),
      crew = S.players.length > 1 ? `Crew of ${S.players.length}` : 'Alone';
    if (now === details && crew === state) return;
    // The clock counts from when this page saw the night start, which is close enough.
    if (now !== details) since = Date.now();
    details = now;
    state = crew;
    ds.commands
      .setActivity({ activity: { type: 0, details, state, ...(S.phase === 'play' && { timestamps: { start: since } }) } })
      .catch((e: unknown) => console.warn('Discord Rich Presence failed:', e));
  }, 2000);
}

// The same Discord account gets the same guard id every time it opens this Activity in this channel, so closing it
// and opening it again, or Discord reloading it, puts the player back in their own place in the night (the room keys
// guards by id, worker/room.ts) instead of in a new guard's. The id is a hash, so the room and the other players never
// see the Discord user id, and the instance id in it means the same account has a different id in every room.
async function guardId(instanceId: string, userId: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${instanceId}:${userId}`));
  return `g${[...new Uint8Array(hash, 0, 16)].map(b => b.toString(16).padStart(2, '0')).join('')}`;
}

// Who is playing: their Discord display name and user id, and the room's ticket for them ('' if the Worker gave
// none). If they turn down the sign-in, or it fails, null, and they play as Guard.
async function signIn(ds: DiscordSDK, clientId: string): Promise<{ name: string; id: string; ticket: string } | null> {
  try {
    const { code } = await ds.commands.authorize({
      client_id: clientId,
      response_type: 'code',
      state: '',
      prompt: 'none',
      scope: ['identify', 'rpc.activities.write'],
    });
    const r = await fetch('/api/discord/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
    // The Worker answers { access_token, ticket } or, with an error status, { error }.
    const d = (await r.json()) as { access_token?: unknown; ticket?: unknown; error?: unknown };
    if (!r.ok || typeof d.access_token !== 'string') throw new Error(`token exchange: ${String(d.error ?? r.status)}`);
    const { user } = await ds.commands.authenticate({ access_token: d.access_token });
    return { name: user.global_name || user.username || '', id: user.id, ticket: typeof d.ticket === 'string' ? d.ticket : '' };
  } catch (e) {
    console.warn('Discord sign-in failed, playing as Guard:', e);
    return null;
  }
}

// The room and the name come from Discord. The button is still needed, since sound can only start from a click.
function titleScreen(): OverlayScreen {
  if (!discord.room) return messageScreen('discord', 'Connecting to Discord…', '', false);
  const name = discord.name && guardName(discord.name); // as the room will show it, or '' if Discord gave none
  return {
    key: 'discord-title',
    html: card(
      `${INTRO}
      <p class="cn-meta cn-m-0">Everyone who opens Thick Shift in this channel works the same night.</p>`,
      `<button class="btn btn-primary" id="hb">Clock in${name ? ` as ${esc(name)}` : ''}</button>`
    ),
    wire() {
      byId('hb').onclick = () => {
        unlockAudio();
        game.myName = guardName(name);
        game.myId ||= discord.guard;
        host(discord.room);
      };
    },
  };
}

// Everyone in the channel is already in the room, so the lobby says so instead of showing a code.
const invite = (): Invite => ({
  html: '<p class="cn-meta cn-m-0">Everyone who opens Thick Shift in this channel joins this night.</p>',
});

platform.fixedRoom = true;
platform.title = titleScreen;
platform.invite = invite;
connect().catch((err: unknown) => {
  game.error = { title: 'Could not reach Discord', detail: errorText(err) };
});
