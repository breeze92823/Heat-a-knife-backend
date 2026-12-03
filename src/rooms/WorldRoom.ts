import { Room, Client, CloseCode } from "colyseus";
import { WorldState, PlayerState } from "./schema/WorldState.js";
import { AD_POTIONS, AD_REWARDS, DAILY_DAYS, DEDICATED_SECONDS, GUEST_ID_PREFIX, LEADERBOARD_EVERY_MS, NAME_MAX, SLICE_MIN_GAP_MS, PFP_MAX_LEN, RECONNECT_SECONDS, ROOM_MAX_CLIENTS, SERVER_TIME_EVERY_MS, TOKEN_MAX } from "../constants.js";
import { getPlayers, type PlayerDoc } from "../db.js";
import { isId, sanitizeProgress } from "../sanitize.js";
import { claimDaily, dailyFields, dailyView, readDaily, rollDaily, type DailyState } from "../daily.js";
import { applyAvatar, applyEmote, applyLoadout, applyPose, applySlice } from "../presence.js";
import { ranksOf, topBoards } from "../leaderboard.js";
import { verifyAdReward, verifyToken, type Identity } from "../boxity.js";
import { awardBadge, flushScores, flushStats, forgetBadges, loadBadges, queueScores, queueStats } from "../reporting.js";

// Whether a saved document holds game progress (not only fields the server writes itself).
const hasProgress = (d: PlayerDoc) => d.trophies !== undefined || d.playtime !== undefined || d.heat !== undefined;

const sanitizeToken = (raw: unknown) => (typeof raw === "string" && raw.length <= TOKEN_MAX ? raw : "");

// What the server counts itself for a signed-in session (ribbons and stats).
interface Tally {
  userId: string;
  serverSeconds: number;
  dailyTotal: number;
  adsWatched: number;
  loyal: boolean; // claimed the last daily day
  since: number; // epoch ms the uncounted time starts
}

function sanitizeName(raw: unknown): string {
  return typeof raw === "string" ? raw.slice(0, NAME_MAX) : "";
}

function sanitizePfp(raw: unknown): string {
  return typeof raw === "string" && raw.length <= PFP_MAX_LEN && /^https?:\/\//i.test(raw) ? raw : "";
}

/**
 * Room every client joins via `client.joinOrCreate("world", { userId, username, token })`. The
 * account is whoever Boxity says the token belongs to (boxity.ts); `userId` is never trusted. Loads and
 * saves each signed-in player's progress (MongoDB, see db.ts) -- the client keeps no save of its
 * own, so this is the only place progress lives. The game is client-authoritative: no gameplay
 * rules live here, saves are only bounded (sanitize.ts). Full rooms spill into a fresh one
 * automatically (maxClients).
 */
export class WorldRoom extends Room<{ state: WorldState }> {
  state = new WorldState();
  maxClients = ROOM_MAX_CLIENTS;

  // sessionId -> verified user id (Bloxity id): gates this room's Mongo reads/writes. Guests have
  // no entry.
  userIds = new Map<string, string>();

  // sessionId -> the identity claim last acted on, and a counter that drops stale verifications.
  private claims = new Map<string, { id: string; seq: number }>();
  private tallies = new Map<string, Tally>();
  // sessionIds whose current identity's save has been read: only these may write. A save sent
  // before the load answered would overwrite the stored progress with a fresh player's defaults.
  private loaded = new Set<string>();
  private sliceAt = new Map<string, number>(); // sessionId -> epoch ms of the last relayed slice
  // sessionId -> Daily Reward state (daily.ts), read with the save. Guests and serverless sessions
  // keep theirs here only (like the rest of their progress, it lasts the session).
  private dailies = new Map<string, DailyState>();

  messages = {
    // Debounced push of the client's whole progress. Upserts, so a first save creates the document.
    // Answers `saved` { saveId, ok }: the client sends it again until it is stored.
    saveProgress: async (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      const patch = sanitizeProgress(msg);
      if (!p || !patch || !this.loaded.has(client.sessionId)) return;

      const userId = this.userIds.get(client.sessionId);
      if (!userId) return;
      const raw = (msg as { saveId?: unknown }).saveId;
      const saveId = isId(raw) ? raw : "";
      const players = getPlayers();
      if (!players) return client.send("saved", { saveId, ok: false }); // Mongo unset/unreachable
      // The all-time best heat only ever goes up ($max), so a stale or replayed save can't lower it.
      const { bestHeat, ...rest } = patch;
      try {
        await players.updateOne(
          { _id: userId },
          {
            // Display name comes from this connection's own PlayerState, not `msg`.
            $set: { ...rest, saveId, username: p.username || "Player", updatedAt: new Date() },
            ...(bestHeat !== undefined && { $max: { bestHeat } }),
            $setOnInsert: { version: 1 },
          },
          { upsert: true },
        );
        client.send("saved", { saveId, ok: true });
        queueScores(userId, patch);
      } catch (err) {
        console.warn("[WorldRoom] saveProgress failed", err);
        client.send("saved", { saveId, ok: false });
      }
    },
    // Claims Daily Reward day `msg.day` (0-based). The server decides: answers `dailyResult`
    // { ok, day, ...state }; the client only grants the reward on ok.
    claimDaily: async (client: Client, msg: { day?: unknown }) => {
      const s = this.dailies.get(client.sessionId);
      const day = msg?.day;
      if (!s || !this.loaded.has(client.sessionId)) return client.send("dailyResult", { ok: false, day, reason: "loading" });
      if (rollDaily(s)) void this.saveDaily(client.sessionId, s); // midnight passed while online
      if (!claimDaily(s, day)) return client.send("dailyResult", { ok: false, day, reason: "locked", ...dailyView(s) });
      if (!(await this.saveDaily(client.sessionId, s))) {
        s.claimed = s.claimed.filter((i) => i !== day); // not stored: not claimed
        return client.send("dailyResult", { ok: false, day, reason: "save", ...dailyView(s) });
      }
      client.send("dailyResult", { ok: true, day, ...dailyView(s) });
      const tally = this.tallies.get(client.sessionId);
      if (tally) {
        tally.dailyTotal++;
        if (day === DAILY_DAYS - 1) tally.loyal = true;
        await this.saveTally(tally);
      }
    },
    // The client's countdown reached the next UTC day: unlock it (server clock) and answer `daily`.
    dailyRefresh: (client: Client) => {
      const s = this.dailies.get(client.sessionId);
      if (!s || !this.loaded.has(client.sessionId)) return;
      if (rollDaily(s)) void this.saveDaily(client.sessionId, s);
      client.send("daily", dailyView(s));
    },
    // A rewarded ad finished: { rewardToken, reward (AD_REWARDS), requestId }. Granted only for a
    // token Boxity confirms; the server picks the potion. Answers `adRewardResult`.
    adReward: async (client: Client, msg: { rewardToken?: unknown; reward?: unknown; requestId?: unknown }) => {
      const reward = AD_REWARDS.find((r) => r === msg?.reward);
      const token = sanitizeToken(msg?.rewardToken);
      const requestId = msg?.requestId;
      const refuse = (): void => void client.send("adRewardResult", { ok: false, requestId });
      if (!reward || !token || !this.loaded.has(client.sessionId)) return refuse();
      const userId = this.userIds.get(client.sessionId);
      const v = await verifyAdReward(token);
      // A token earned by someone else, or for the other button, buys nothing.
      if (!v.valid || (v.userId && userId && v.userId !== userId) || (v.placement && v.placement !== reward)) return refuse();
      const potion = reward === "free-potion" ? AD_POTIONS[Math.floor(Math.random() * AD_POTIONS.length)] : undefined;
      client.send("adRewardResult", { ok: true, requestId, reward, potion });
      const tally = this.tallies.get(client.sessionId);
      if (tally) {
        tally.adsWatched++;
        await this.saveTally(tally);
      }
    },
    // Presence (presence.ts): the sender's pose ~10x/s, its equipped gear, Bloxity look and emotes,
    // relayed through the roster so everyone draws them in the world (client remotePlayers.js).
    pose: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyPose(p, msg);
    },
    loadout: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyLoadout(p, msg);
    },
    setAvatar: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyAvatar(p, msg);
    },
    emote: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyEmote(p, msg);
    },
    // A slice: the others play this player's dive into the stack. At most one per SLICE_MIN_GAP_MS.
    slice: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      const now = Date.now();
      if (!p || now - (this.sliceAt.get(client.sessionId) ?? 0) < SLICE_MIN_GAP_MS) return;
      if (applySlice(p, msg)) this.sliceAt.set(client.sessionId, now);
    },
    // Re-states identity after a login/logout that happens AFTER join (a guest who signs in
    // mid-session). The server answers with progress/noProgress for the new identity.
    identify: (client: Client, msg: { username?: string; userId?: string; pfp?: string; token?: unknown }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      // A verified account's name and picture come from Boxity, not from this message.
      if (!p.signedIn || typeof msg?.userId === "string") {
        if (typeof msg?.username === "string") p.username = sanitizeName(msg.username);
        if (typeof msg?.pfp === "string") p.pfp = sanitizePfp(msg.pfp);
      }
      if (typeof msg?.userId === "string") void this.identifyAs(client, p, msg.userId, sanitizeToken(msg.token));
    },
  };

  // Leaderboards (leaderboard.ts): everyone gets the top lists + their own ranks every
  // LEADERBOARD_EVERY_MS, and once right after their save loads.
  onCreate() {
    this.clock.setInterval(() => {
      for (const c of this.clients) void this.sendLeaderboard(c);
    }, LEADERBOARD_EVERY_MS);
    this.clock.setInterval(() => {
      for (const t of this.tallies.values()) void this.saveTally(t);
    }, SERVER_TIME_EVERY_MS);
  }

  // The room is closing (also on a server drain): send what is still queued.
  async onDispose() {
    await Promise.all([flushScores(), flushStats()]);
  }

  // `leaderboard` { boards: { rebirths|totalTrophies|bestHeat|playtime: [{ name, value }] }, ranks: { stat: n | null } }.
  private async sendLeaderboard(client: Client) {
    const userId = this.userIds.get(client.sessionId) ?? "";
    const [boards, ranks] = await Promise.all([topBoards(), ranksOf(userId)]);
    if (!this.state.players.has(client.sessionId)) return;
    try {
      client.send("leaderboard", { boards, ranks });
    } catch {
      // Gone meanwhile.
    }
  }

  onJoin(client: Client, options?: { username?: string; userId?: string; pfp?: string; token?: unknown; pose?: unknown; loadout?: unknown; avatar?: string }) {
    const p = new PlayerState();
    p.username = sanitizeName(options?.username);
    p.pfp = sanitizePfp(options?.pfp);
    // Presence from the join options, so the others draw the newcomer right away.
    applyPose(p, options?.pose);
    applyLoadout(p, options?.loadout);
    applyAvatar(p, options);
    this.state.players.set(client.sessionId, p);
    void this.identifyAs(client, p, typeof options?.userId === "string" ? options.userId : "", sanitizeToken(options?.token));
  }

  // A deliberate `room.leave()` closes with CONSENTED -- drop the player at once. Anything
  // else (WiFi blip, backgrounded tab) gets RECONNECT_SECONDS to reconnect with the same session.
  async onLeave(client: Client, code?: number) {
    if (code === CloseCode.CONSENTED) {
      void this.stampLastSeen(client.sessionId);
      this.forgetSession(client.sessionId);
      return;
    }
    try {
      await this.allowReconnection(client, RECONNECT_SECONDS);
    } catch {
      void this.stampLastSeen(client.sessionId);
      this.forgetSession(client.sessionId);
    }
  }

  // Server-clock "last seen" for a player who has really gone. Call before forgetSession.
  private async stampLastSeen(sessionId: string) {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return;
    try {
      await players.updateOne({ _id: userId }, { $set: { lastSeen: Date.now() } });
    } catch (err) {
      console.warn("[WorldRoom] stampLastSeen failed", err);
    }
  }

  // Drops a session's per-connection bookkeeping.
  private forgetSession(sessionId: string) {
    const tally = this.tallies.get(sessionId);
    if (tally) {
      void this.saveTally(tally);
      this.tallies.delete(sessionId);
      forgetBadges(tally.userId);
    }
    this.state.players.delete(sessionId);
    this.userIds.delete(sessionId);
    this.claims.delete(sessionId);
    this.loaded.delete(sessionId);
    this.sliceAt.delete(sessionId);
    this.dailies.delete(sessionId);
  }

  // Stores a session's Daily Reward state. True when stored, or when there is nowhere to store it
  // (guest / no database: it lives in `dailies` for the session).
  private async saveDaily(sessionId: string, s: DailyState): Promise<boolean> {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return true;
    try {
      await players.updateOne(
        { _id: userId },
        { $set: { ...dailyFields(s), updatedAt: new Date() }, $setOnInsert: { version: 1 } },
        { upsert: true },
      );
      return true;
    } catch (err) {
      console.warn("[WorldRoom] saveDaily failed", err);
      return false;
    }
  }

  // Adds the time since the last count, stores the server's own counters and checks the ribbons.
  private async saveTally(t: Tally) {
    const now = Date.now();
    t.serverSeconds += (now - t.since) / 1000;
    t.since = now;
    const { userId, serverSeconds, dailyTotal, adsWatched } = t;
    queueStats(userId, t);
    void awardBadge(userId, "welcome");
    if (serverSeconds >= DEDICATED_SECONDS) void awardBadge(userId, "dedicated");
    if (t.loyal) void awardBadge(userId, "loyal");
    const players = getPlayers();
    if (!players) return;
    try {
      await players.updateOne(
        { _id: userId },
        { $set: { serverSeconds, dailyTotal, adsWatched }, $setOnInsert: { version: 1, updatedAt: new Date() } },
        { upsert: true },
      );
    } catch (err) {
      console.warn("[WorldRoom] saveTally failed", err);
    }
  }

  // Who a session is: nobody (a guest), or the account Boxity says its token belongs to. A claimed
  // account that cannot be verified gets `serverError` and nothing is read or written for it.
  // Called from both onJoin and `identify`; answers with progress / noProgress / serverError.
  private async identifyAs(client: Client, p: PlayerState, rawId: string, token: string): Promise<void> {
    const sid = client.sessionId;
    const claimed = rawId && !rawId.startsWith(GUEST_ID_PREFIX) ? rawId.slice(0, 128) : "";
    const last = this.claims.get(sid);
    if (last && last.id === claimed) return; // no change
    const claim = { id: claimed, seq: (last?.seq ?? 0) + 1 };
    this.claims.set(sid, claim);

    // The previous identity is gone at once: nothing more is written for it.
    const tally = this.tallies.get(sid);
    if (tally) {
      void this.saveTally(tally);
      this.tallies.delete(sid);
    }
    this.loaded.delete(sid);
    this.userIds.delete(sid);
    p.signedIn = false;
    p.boxityId = "";

    let identity: Identity | null = null;
    if (claimed) {
      try {
        identity = await verifyToken(token);
      } catch (err) {
        console.warn("[WorldRoom] token verify failed", err);
      }
      if (this.claims.get(sid) !== claim || this.state.players.get(sid) !== p) return; // moved on
      if (!identity) {
        this.claims.delete(sid); // let a later identify try again
        return void client.send("serverError", {});
      }
      if (identity.username) p.username = sanitizeName(identity.username);
      if (sanitizePfp(identity.pfp)) p.pfp = identity.pfp;
      // Evict any OTHER live session on this account, so one account never has two racing Mongo
      // writers (a crashed tab lingers up to RECONNECT_SECONDS via allowReconnection in onLeave).
      for (const [other, uid] of this.userIds) {
        if (other === sid || uid !== identity.id) continue;
        const stale = this.clients.find((c) => c.sessionId === other);
        this.forgetSession(other);
        if (stale) {
          try {
            stale.send("replaced", {}); // so it stops instead of reconnecting and evicting this one
            stale.leave(CloseCode.CONSENTED);
          } catch {
            // Already gone -- nothing to clean up.
          }
        }
      }
      this.userIds.set(sid, identity.id);
      p.signedIn = true;
      p.boxityId = identity.id;
    }
    await this.loadProgress(client, identity, p, claim);
  }

  // A guest save from this browser (Boxity's `carriedFrom`) becomes the new account's, once.
  private async carryOver(userId: string, from: string): Promise<PlayerDoc | null> {
    const players = getPlayers()!;
    const guest = await players.findOne({ _id: from });
    if (!guest || !hasProgress(guest)) return null;
    const taken = await players.updateOne({ _id: from, carriedTo: null }, { $set: { carriedTo: userId } });
    if (!taken.modifiedCount) return null;
    const { _id, carriedTo, version, ...progress } = guest;
    await players.updateOne({ _id: userId }, { $set: progress, $setOnInsert: { version: 1 } }, { upsert: true });
    return players.findOne({ _id: userId });
  }

  // Sends the saved doc to just this client so it can hydrate its state ("progress"), or
  // "noProgress" when there is nothing to load (new account, guest, or Mongo unset). A failed read
  // sends "serverError" and keeps saving off, so a save that could not be read is never overwritten.
  private async loadProgress(client: Client, identity: Identity | null, p: PlayerState, claim: { id: string; seq: number }) {
    const sid = client.sessionId;
    const userId = identity?.id ?? "";
    const players = getPlayers();
    let doc: PlayerDoc | null = null;
    if (userId && players) {
      try {
        doc = await players.findOne({ _id: userId });
        if ((!doc || !hasProgress(doc)) && identity!.carriedFrom.length) {
          doc = (await this.carryOver(userId, identity!.carriedFrom[0])) ?? doc;
        }
      } catch (err) {
        console.warn("[WorldRoom] loadProgress failed", err);
        this.claims.delete(sid);
        client.send("serverError", {});
        return;
      }
    }
    // The player may have left, or switched identity again, while the read was in flight.
    if (this.state.players.get(sid) !== p || this.claims.get(sid) !== claim) return;

    this.loaded.add(sid);
    const now = Date.now();
    // A document holding only server fields (daily, counters) is still a player with no progress.
    if (!doc || !hasProgress(doc)) client.send("noProgress", { serverTime: now });
    else client.send("progress", { ...(sanitizeProgress(doc) ?? {}), saveId: doc.saveId ?? "", serverTime: now });

    // Daily Reward: today's day unlocks on join (server clock), then the client gets the calendar.
    const daily = readDaily(doc);
    this.dailies.set(sid, daily);
    if (rollDaily(daily)) await this.saveDaily(sid, daily);
    if (this.dailies.get(sid) === daily) client.send("daily", dailyView(daily));
    void this.sendLeaderboard(client);

    if (!userId || this.claims.get(sid) !== claim) return;
    if (doc) queueScores(userId, doc);
    const tally: Tally = {
      userId,
      serverSeconds: doc?.serverSeconds ?? 0,
      dailyTotal: doc?.dailyTotal ?? 0,
      adsWatched: doc?.adsWatched ?? 0,
      loyal: !!doc?.dailyClaimed?.includes(DAILY_DAYS - 1),
      since: now,
    };
    this.tallies.set(sid, tally);
    if (await loadBadges(userId)) await this.saveTally(tally);
  }
}
