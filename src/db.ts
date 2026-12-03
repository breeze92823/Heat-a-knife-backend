import { MongoClient, type Collection } from "mongodb";

import { LEADERBOARD_STATS } from "./constants.js";
import { fileStore } from "./filestore.js";

// Bloxity Legion hosting injects MONGODB_URI per game+channel -- an isolated database with
// scoped credentials. A local `npm start` normally has no Mongo reachable, so a missing or
// unreachable URI must degrade to "no persistence" rather than crash the room. In local development
// index.ts sets SAVE_FILE, so saves go to that JSON file instead (filestore.ts).

// The persisted client state (what `saveProgress` carries, see sanitize.ts; client src/net.js
// SAVED). The client keeps nothing in the browser: this document is the player's only save.
// `saveId` names the save that wrote it (client net.js, to tell on reconnect who saved last).
export interface PlayerDoc {
  _id: string; // Bloxity user id -- see WorldRoom.ts (guests are never saved)
  username?: string; // display name as of the last save
  trophies?: number; // the currency (HUD trophy counter); every price is in Trophies
  totalTrophies?: number; // all-time earned
  heat?: number; // the knife's degrees this rebirth
  bestHeat?: number; // all-time highest heat (leaderboard)
  level?: number; // knife level (trophy Mult.)
  rebirths?: number;
  knives?: string[]; // owned knife ids (client KNIVES + SUN_SPLITTER)
  knife?: string; // the equipped knife (an owned one)
  flames?: SavedPet[]; // egg pets (client state.flames), at most PETS_MAX
  flameSeq?: number; // last pet uid handed out
  trails?: string[]; // owned trail ids (client TRAILS)
  trail?: string; // the equipped trail, "" = none
  aura?: string; // the equipped rolled flame (client FLAME_ROLLS), "" = none
  auras?: string[]; // rolled flames ever found (the Flames window reveals them)
  rolls?: number; // flame rolls made, all time
  potions?: Record<string, number>; // potion id -> count held
  active?: Record<string, number>; // potion id -> seconds still running
  passes?: Record<string, boolean>; // client PASSES id -> owned
  autoSlice?: boolean;
  autoLevel?: boolean;
  playtime?: number; // s played, all sessions
  freePotionAt?: number; // `playtime` at which the free potions are ready again
  objective?: number; // guide step
  introSeen?: boolean; // the first-time intro cutscene has been watched (or skipped)
  // sinceRare / rare: Rare Slice pity counter and rare slices landed per tier id (client src/rare/).
  stats?: { slices?: number; deepest?: number; hatched?: number; heatedAt?: Record<string, number>; sinceRare?: number; rare?: Record<string, number> };
  settings?: { music?: boolean; sfx?: boolean; lowFx?: boolean; reducedMotion?: boolean; reminders?: boolean };
  lastSeen?: number; // epoch ms of the last activity
  saveId?: string; // id of the last saveProgress stored
  // Counted by the server only, never by saveProgress (reporting.ts).
  serverSeconds?: number; // s connected, by the server's clock
  dailyTotal?: number; // daily rewards claimed, all time
  adsWatched?: number; // verified rewarded ads
  carriedTo?: string | null; // a guest save already copied into this account: never copied again
  // Daily Reward (daily.ts): written by the server only, never by saveProgress.
  dailyDay?: number; // days unlocked this cycle
  dailyLast?: number; // UTC day index of the last unlock
  dailyClaimed?: number[]; // claimed day indexes this cycle
  version: number;
  updatedAt: Date;
}

// One egg pet: a client-unique uid, the egg it hatched from and its kind (client EGGS[].flames id).
export interface SavedPet {
  uid: number;
  egg: string;
  id: string;
  equipped: boolean;
}

let client: MongoClient | null = null;
let players: Collection<PlayerDoc> | null = null;

export async function connectDb(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    const file = process.env.SAVE_FILE;
    if (!file) {
      console.warn("[db] MONGODB_URI not set -- player progress will not persist");
      return;
    }
    try {
      players = fileStore(file);
      console.log(`[db] MONGODB_URI not set -- saving player progress to ${file}`);
    } catch (err) {
      console.warn(`[db] could not read ${file} -- player progress will not persist:`, err);
    }
    return;
  }
  try {
    client = new MongoClient(uri);
    await client.connect();
    // No dbName passed to .db() -- the injected URI already points at this game+channel's database.
    players = client.db().collection<PlayerDoc>("players");
    console.log("[db] connected to MongoDB");
    // The leaderboards sort and count by these (leaderboard.ts).
    for (const stat of LEADERBOARD_STATS) {
      players.createIndex({ [stat]: -1 }).catch((err) => console.warn(`[db] index on ${stat} failed`, err));
    }
  } catch (err) {
    console.warn("[db] connect failed -- player progress will not persist:", err);
    client = null;
    players = null;
  }
}

// Null whenever Mongo is unset/unreachable -- every caller must treat that as "skip persistence".
export function getPlayers(): Collection<PlayerDoc> | null {
  return players;
}

// Test-only seam: exercise the save/load logic against an in-memory fake collection.
export function __setPlayersForTest(fake: Collection<PlayerDoc> | null): void {
  players = fake;
}
