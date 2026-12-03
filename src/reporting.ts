// What this server tells Boxity about players: leaderboard scores, Game Ribbons (badges) and profile
// stats. All of it is a no-op without the hosting variables (boxity.ts), and a failed call never
// disturbs the game.
//
// Ribbons and stats are decided only from what the server measures itself (joins, its own clock,
// daily claims, verified ads). Leaderboard scores come from the saved progress, which the client
// writes: sanitize.ts bounds them, nothing proves them (remove bad entries in the Boxity dashboard).
import { hosted, legionId, report } from "./boxity.js";
import { BADGES, BOARDS, REPORT_EVERY_MS, REPORT_MAX_ROWS, STATS, STATS_EVERY_MS, BADGE_RETRY_MS } from "./constants.js";

export type Scores = { rebirths?: number; totalTrophies?: number; bestHeat?: number };
export type ServerCounts = { dailyTotal: number; adsWatched: number };

const pendingScores = new Map<string, number>(); // "<board> <userId>" -> score not yet accepted
const sentScores = new Map<string, number>();
const pendingStats = new Map<string, Record<string, number>>(); // userId -> values
const badges = new Map<string, Set<string>>(); // userId -> ribbon keys held, once `owned` answered

export function queueScores(userId: string, s: Scores): void {
  if (!hosted()) return;
  for (const b of BOARDS) {
    const score = s[b.from];
    const key = `${b.id} ${userId}`;
    if (typeof score === "number" && score > 0 && score > (sentScores.get(key) ?? 0)) pendingScores.set(key, score);
  }
}

export function queueStats(userId: string, c: ServerCounts): void {
  if (!hosted()) return;
  pendingStats.set(userId, { daily_claims: c.dailyTotal, ads_watched: c.adsWatched });
}

export async function flushScores(): Promise<void> {
  const rows = [...pendingScores].slice(0, REPORT_MAX_ROWS);
  if (!rows.length) return;
  for (const [key] of rows) pendingScores.delete(key);
  const res = await report((game) => `/v1/leaderboards/hosted/${game}/report`, {
    boards: BOARDS.map(({ from, ...board }) => board),
    scores: rows.map(([key, score]) => {
      const [board, userId] = key.split(" ");
      return { board, userId: legionId(userId), score };
    }),
  });
  if (res?.ok) for (const [key, score] of rows) sentScores.set(key, score);
  else if (!res || res.status >= 500) {
    for (const [key, score] of rows) if (!pendingScores.has(key)) pendingScores.set(key, score); // retry
  }
  if (res) console.log("[leaderboards]", res.status, JSON.stringify(res.body));
}

export async function flushStats(): Promise<void> {
  const rows = [...pendingStats].slice(0, REPORT_MAX_ROWS);
  if (!rows.length) return;
  for (const [id] of rows) pendingStats.delete(id);
  const res = await report((game) => `/v1/games/${game}/stats`, {
    definitions: STATS,
    players: rows.map(([id, values]) => ({ userId: legionId(id), values })),
  });
  if (!res || res.status >= 500) for (const [id, v] of rows) if (!pendingStats.has(id)) pendingStats.set(id, v);
  if (res) console.log("[stats]", res.status, JSON.stringify(res.body));
}

async function declareBadges(): Promise<void> {
  const res = await report((game) => `/v1/game-badges/hosted/${game}/declare`, { badges: BADGES });
  if (res?.ok) return console.log("[badges] declared");
  if (res?.status === 403) return console.warn("[badges] refused on this channel", JSON.stringify(res.body));
  setTimeout(() => void declareBadges(), BADGE_RETRY_MS).unref();
}

// Asks what a joining player already holds (this also counts them as a player for ribbon rarity).
export async function loadBadges(userId: string): Promise<boolean> {
  const res = await report((game) => `/v1/game-badges/hosted/${game}/owned`, { userIds: [legionId(userId)] });
  if (!res?.ok) return false;
  const owned = res.body?.owned ?? {};
  badges.set(userId, new Set(owned[legionId(userId)] ?? owned[userId] ?? []));
  return true;
}

export async function awardBadge(userId: string, key: string): Promise<void> {
  const held = badges.get(userId);
  if (!held || held.has(key)) return;
  held.add(key); // first, so it is sent once
  const res = await report((game) => `/v1/game-badges/hosted/${game}/award`, { awards: [{ userId: legionId(userId), key }] });
  if (!res?.ok) held.delete(key); // retried at the next check
}

export const forgetBadges = (userId: string) => badges.delete(userId);

// Called once when the server starts (index.ts).
export function installReporting(): void {
  if (!hosted()) return;
  void declareBadges();
  setInterval(() => void flushScores(), REPORT_EVERY_MS).unref();
  setInterval(() => void flushStats(), STATS_EVERY_MS).unref();
}

export function __resetReportingForTest(): void {
  pendingScores.clear();
  sentScores.clear();
  pendingStats.clear();
  badges.clear();
}
