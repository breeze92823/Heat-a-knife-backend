import {
  CURRENCY_MAX, REBIRTHS_MAX, LEVEL_MAX, PLAY_SECONDS_MAX, OWNED_MAX, PETS_MAX, PET_SLOTS_MAX,
  POTION_KINDS_MAX, POTION_COUNT_MAX, POTION_SECONDS_MAX, MAP_KEYS_MAX, ID_PATTERN,
} from "./constants.js";
import type { PlayerDoc, SavedPet } from "./db.js";

export function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
export function clampNum(v: number, max: number): number {
  return Math.min(max, Math.max(0, v));
}
export function clampInt(v: number, max: number, min = 0): number {
  return Math.min(max, Math.max(min, Math.floor(v)));
}
function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
export const isId = (v: unknown): v is string => typeof v === "string" && ID_PATTERN.test(v);

// Catalog ids (knives, trails, rolled flames): slug strings, no duplicates, bounded count.
export function sanitizeIds(raw: unknown, max = OWNED_MAX): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isId))].slice(0, max);
}

// Egg pets { uid, egg, id, equipped }: whole unique uids, slug egg/kind ids, at most PETS_MAX, and
// no more than PET_SLOTS_MAX equipped (the extra ones are unequipped, never dropped).
export function sanitizePets(raw: unknown, slots = PET_SLOTS_MAX): SavedPet[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedPet[] = [];
  const uids = new Set<number>();
  let equipped = 0;
  for (const p of raw) {
    if (out.length >= PETS_MAX) break;
    if (!isObject(p) || !Number.isInteger(p.uid) || (p.uid as number) < 0 || !isId(p.egg) || !isId(p.id)) continue;
    const uid = p.uid as number;
    if (uids.has(uid)) continue;
    uids.add(uid);
    const on = p.equipped === true && equipped < slots;
    if (on) equipped++;
    out.push({ uid, egg: p.egg, id: p.id, equipped: on });
  }
  return out;
}

// { id: number } maps (potion counts, potion seconds left, stats.heatedAt): slug keys, bounded values.
function sanitizeNumberMap(raw: unknown, max: number, int: boolean): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObject(raw)) return out;
  for (const [id, n] of Object.entries(raw)) {
    if (Object.keys(out).length >= Math.max(POTION_KINDS_MAX, MAP_KEYS_MAX)) break;
    if (isId(id) && finite(n)) out[id] = int ? clampInt(n, max) : clampNum(n, max);
  }
  return out;
}

// { id: true } (owned passes): only true flags on slug ids are kept.
function sanitizeFlags(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!isObject(raw)) return out;
  for (const [id, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= MAP_KEYS_MAX) break;
    if (isId(id) && v === true) out[id] = true;
  }
  return out;
}

const SETTING_KEYS = ["music", "sfx", "lowFx", "reducedMotion", "reminders"] as const;
function sanitizeSettings(raw: unknown): NonNullable<PlayerDoc["settings"]> {
  const out: NonNullable<PlayerDoc["settings"]> = {};
  if (!isObject(raw)) return out;
  for (const k of SETTING_KEYS) if (typeof raw[k] === "boolean") out[k] = raw[k] as boolean;
  return out;
}

function sanitizeStats(raw: unknown): NonNullable<PlayerDoc["stats"]> {
  const out: NonNullable<PlayerDoc["stats"]> = {};
  if (!isObject(raw)) return out;
  if (finite(raw.slices)) out.slices = clampInt(raw.slices, CURRENCY_MAX);
  if (finite(raw.deepest)) out.deepest = clampInt(raw.deepest, OWNED_MAX);
  if (finite(raw.hatched)) out.hatched = clampInt(raw.hatched, CURRENCY_MAX);
  if (raw.heatedAt !== undefined) out.heatedAt = sanitizeNumberMap(raw.heatedAt, CURRENCY_MAX, false);
  // Rare Slices (client src/rare/rareslice.js): pity counter + rare slices landed per tier id.
  if (finite(raw.sinceRare)) out.sinceRare = clampInt(raw.sinceRare, CURRENCY_MAX);
  if (raw.rare !== undefined) out.rare = sanitizeNumberMap(raw.rare, CURRENCY_MAX, true);
  return out;
}

// One owned list + its equipped id. The equipped one must be owned ("" = none); when this save
// doesn't carry the list, trust the id's shape only.
function ownedPair(raw: Record<string, unknown>, out: Partial<PlayerDoc>, listKey: "knives" | "trails" | "auras", idKey: "knife" | "trail" | "aura") {
  if (raw[listKey] !== undefined) out[listKey] = sanitizeIds(raw[listKey]);
  const id = raw[idKey];
  const owned = out[listKey];
  if (id === "" && idKey !== "knife") out[idKey] = "";
  else if (isId(id) && (!owned || owned.includes(id))) out[idKey] = id;
}

// The game is client-authoritative -- no server-side gameplay validation. What IS enforced:
// shape and bounds, so a malformed payload can never corrupt this player's own Mongo document.
// A forged number can only ever affect the sender's own save.
export function sanitizeProgress(raw: unknown): Partial<PlayerDoc> | null {
  if (!isObject(raw)) return null;
  const out: Partial<PlayerDoc> = {};

  if (finite(raw.trophies)) out.trophies = clampNum(raw.trophies, CURRENCY_MAX);
  if (finite(raw.totalTrophies)) out.totalTrophies = clampNum(raw.totalTrophies, CURRENCY_MAX);
  if (finite(raw.heat)) out.heat = clampNum(raw.heat, CURRENCY_MAX);
  if (finite(raw.bestHeat)) out.bestHeat = clampNum(raw.bestHeat, CURRENCY_MAX);
  if (finite(raw.level)) out.level = clampInt(raw.level, LEVEL_MAX, 1);
  if (finite(raw.rebirths)) out.rebirths = clampInt(raw.rebirths, REBIRTHS_MAX);
  if (finite(raw.playtime)) out.playtime = clampInt(raw.playtime, PLAY_SECONDS_MAX);
  if (finite(raw.freePotionAt)) out.freePotionAt = clampNum(raw.freePotionAt, PLAY_SECONDS_MAX * 2);
  if (finite(raw.objective)) out.objective = clampInt(raw.objective, OWNED_MAX);
  if (finite(raw.rolls)) out.rolls = clampInt(raw.rolls, CURRENCY_MAX);
  if (finite(raw.flameSeq)) out.flameSeq = clampInt(raw.flameSeq, Number.MAX_SAFE_INTEGER);
  if (finite(raw.lastSeen)) out.lastSeen = clampInt(raw.lastSeen, Date.now() + 10 * 60 * 1000);
  if (typeof raw.autoSlice === "boolean") out.autoSlice = raw.autoSlice;
  if (typeof raw.autoLevel === "boolean") out.autoLevel = raw.autoLevel;
  if (typeof raw.introSeen === "boolean") out.introSeen = raw.introSeen;

  ownedPair(raw, out, "knives", "knife");
  ownedPair(raw, out, "trails", "trail");
  ownedPair(raw, out, "auras", "aura");

  if (raw.flames !== undefined) out.flames = sanitizePets(raw.flames);
  if (raw.potions !== undefined) out.potions = sanitizeNumberMap(raw.potions, POTION_COUNT_MAX, true);
  if (raw.active !== undefined) out.active = sanitizeNumberMap(raw.active, POTION_SECONDS_MAX, false);
  if (raw.passes !== undefined) out.passes = sanitizeFlags(raw.passes);
  if (raw.stats !== undefined) out.stats = sanitizeStats(raw.stats);
  if (raw.settings !== undefined) out.settings = sanitizeSettings(raw.settings);
  return out;
}
