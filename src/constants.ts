// Keep in step with the client's src/config.js by hand.
export const ROOM_MAX_CLIENTS = 50;
// The slug registered on bloxity.io (client GAME_SLUG).
export const GAME_SLUG = "heat-a-knife";
// Longest accepted Boxity token / ad reward token.
export const TOKEN_MAX = 4096;

// Longest accepted strings.
export const NAME_MAX = 64;
// Profile picture URL (Bloxity `pfp`), relayed so other players can draw it.
export const PFP_MAX_LEN = 512;
// Presence (presence.ts): the Bloxity look JSON relayed for the others to draw, the most pets
// listed per player, and the pose bounds (|x|, |y|, |z| in m; speed in m/s).
export const AVATAR_MAX_LEN = 3000;
export const PRESENCE_PETS_MAX = 8;
export const POSE_BOUNDS = { xyz: 5000, speed: 2000 };
// `slice` { depth }: layers cut (the client's LAYERS has 20; a rare slice goes deeper), and the
// shortest gap between two relayed slices of one player (a dive lasts ~5 s).
export const SLICE_DEPTH_MAX = 64;
export const SLICE_MIN_GAP_MS = 1000;

// Colyseus drops the whole connection for a WebSocket message above this (default 4 KB).
export const MAX_PAYLOAD_BYTES = 128 * 1024;

// How long a dropped connection (WiFi blip, backgrounded tab) may reconnect with the same session.
export const RECONNECT_SECONDS = 20;

// Upper bounds for saved values, so a forged payload cannot store a bogus number. Generous
// ceilings, not game rules (client src/config.js: the dearest knife / trail cost ~1e11 Trophies,
// the hottest layer needs 5e9 degrees; rebirth bonuses multiply both far past that).
export const CURRENCY_MAX = 1e33; // trophies, heat (degrees)
export const REBIRTHS_MAX = 1e9;
export const LEVEL_MAX = 1e6;
export const PLAY_SECONDS_MAX = 31_536_000; // ~1 year

// Owned catalog ids (client KNIVES ~13, TRAILS ~10, FLAME_ROLLS ~16, PASSES 3), with slack.
export const OWNED_MAX = 256;
// Egg pets (client state.flames { uid, egg, id, equipped }): at most PETS_MAX kept, PET_SLOTS_MAX
// equipped at once (client flameSlots() grows with rebirths).
export const PETS_MAX = 1000;
export const PET_SLOTS_MAX = 50;
// Potions (client POTIONS): kinds, counts held, seconds still running.
export const POTION_KINDS_MAX = 32;
export const POTION_COUNT_MAX = 1e9;
export const POTION_SECONDS_MAX = 1e7;
// Small keyed maps (stats.heatedAt: station id -> number).
export const MAP_KEYS_MAX = 64;
// Daily Reward (client DAILY.days): days in one calendar cycle.
export const DAILY_DAYS = 7;

// Leaderboards (leaderboard.ts): the saved doc fields ranked (Rebirths, all-time Trophies,
// best Heat, Playtime), rows per board and how often the lists are re-read and re-sent.
export const LEADERBOARD_STATS = ["rebirths", "totalTrophies", "bestHeat", "playtime"] as const;
export type LeaderboardStat = (typeof LEADERBOARD_STATS)[number];
export const LEADERBOARD_SIZE = 10;
export const LEADERBOARD_EVERY_MS = 60 * 1000;

// Ids from the client's catalogs (knives, trails, eggs, egg pets, rolled flames, potions, passes): camelCase slugs, so nothing odd is stored.
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

// The client's per-browser fallback id for players who are not signed in to Bloxity.
// Guests are never persisted.
export const GUEST_ID_PREFIX = "guest-";

// --- Boxity (reporting.ts, WorldRoom.ts) ------------------------------------------------------
// Leaderboards: all-time, higher wins. `from` is the saved field. Ids are permanent, and the
// client declares the same boards (config.js LEADERBOARDS).
export const BOARDS = [
  { id: "rebirths", label: "Rebirths", order: "desc", mode: "best", format: "number", reset: "none", from: "rebirths" },
  { id: "total_trophies", label: "Total Trophies", order: "desc", mode: "best", format: "compact", reset: "none", from: "totalTrophies" },
  { id: "best_heat", label: "Best Heat", order: "desc", mode: "best", format: "compact", reset: "none", from: "bestHeat" },
] as const;
export const REPORT_EVERY_MS = 20_000;
export const REPORT_MAX_ROWS = 200;
// Profile stats: only counts the server keeps itself.
export const STATS = [
  { key: "daily_claims", label: "Daily Rewards Claimed", type: "number", sortOrder: 1 },
  { key: "ads_watched", label: "Reward Ads Watched", type: "number", sortOrder: 2 },
];
export const STATS_EVERY_MS = 60_000;
// Game Ribbons, each decided from what the server measures. Keys are permanent.
export const BADGES = [
  { key: "welcome", name: "Welcome", description: "Join Heat a Knife.", icon: "🔪", rarity: "common" },
  { key: "dedicated", name: "Dedicated", description: "Play for 30 minutes.", icon: "⏱️", rarity: "rare" },
  { key: "loyal", name: "Loyal", description: "Claim the day 7 daily reward.", icon: "📅", rarity: "epic" },
];
export const BADGE_RETRY_MS = 30_000;
export const DEDICATED_SECONDS = 30 * 60;
export const SERVER_TIME_EVERY_MS = 60_000;
// Rewarded ads: the placements the client may claim (config.js AD_REWARDS).
export const AD_REWARDS = ["free-potion", "free-egg"] as const;
export const AD_POTIONS = ["heat", "trophy", "luck", "speed"] as const;
