// Every call this server makes to Boxity (docs.bloxity.io). Hosting injects BLOXITY_API_URL,
// BLOXITY_REPORT_TOKEN and BLOXITY_GAME_ID into deployed pods; the URL falls back to prod only when
// nothing was told.
import { GAME_SLUG } from "./constants.js";

const TIMEOUT_MS = 8000;

const env = () => ({
  apiUrl: (process.env.BLOXITY_API_URL || "https://api.bloxity.io").replace(/\/$/, ""),
  token: process.env.BLOXITY_REPORT_TOKEN || "",
  gameId: process.env.BLOXITY_GAME_ID || "",
  slug: process.env.BLOXITY_GAME_SLUG || GAME_SLUG,
});

type Fetch = typeof fetch;
let fetcher: Fetch | null = null;
// Test-only seam: answer Boxity's API in memory.
export function __setFetchForTest(fake: Fetch | null): void {
  fetcher = fake;
}

function post(path: string, body: unknown, bearer = ""): Promise<Response> {
  return (fetcher ?? fetch)(`${env().apiUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(bearer && { Authorization: `Bearer ${bearer}` }) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

// Boxity ids arrive bare or as "legion_<id>" (optionally "#m<mode>"): saves use the bare id.
export const bareId = (id: unknown): string => {
  const s = typeof id === "string" ? id.replace(/^legion_/, "").replace(/#.*$/, "") : "";
  return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : "";
};
export const legionId = (id: string) => `legion_${id}`;

export interface Identity {
  id: string; // bare Boxity user id: the save's _id
  username: string;
  pfp: string;
  carriedFrom: string[]; // guest ids this browser played as before signing in
}

// The player behind a Boxity token. Null = refused (not signed in as anyone). Throws when Boxity
// cannot be asked, so the caller never mistakes an outage for a guest.
export async function verifyToken(token: string): Promise<Identity | null> {
  if (!token) return null;
  const res = await post("/v1/auth/game-token/verify", { gameSlug: env().slug }, token);
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`token verify: HTTP ${res.status}`);
  const body: any = await res.json();
  const id = bareId(body?.user?._id);
  if (body?.valid === false || !id) return null;
  return {
    id,
    username: String(body.user.displayName || body.user.username || ""),
    pfp: typeof body.user.pfp === "string" ? body.user.pfp : "",
    carriedFrom: (Array.isArray(body.carriedFrom) ? body.carriedFrom : []).map(bareId).filter(Boolean).slice(0, 5),
  };
}

// Checks a rewarded ad's single-use token. Never throws.
export async function verifyAdReward(rewardToken: string): Promise<{ valid: boolean; userId?: string; placement?: string }> {
  try {
    const res = await post("/v1/ads/reward/verify", { gameSlug: env().slug, rewardToken });
    const body: any = res.ok ? await res.json() : null;
    return { valid: body?.valid === true, userId: bareId(body?.userId) || undefined, placement: body?.placement };
  } catch (err) {
    console.warn("[boxity] ad reward verify failed", err);
    return { valid: false };
  }
}

export const hosted = () => !!(env().token && env().gameId);

// A game-server call authenticated with the report token. `path` is built from the game id. Null
// without the hosting variables (local development) or when the call could not be made.
export async function report(path: (gameId: string) => string, body: Record<string, unknown>): Promise<{ status: number; ok: boolean; body: any } | null> {
  const { token, gameId } = env();
  if (!token || !gameId) return null;
  const slug = process.env.BLOXITY_GAME_SLUG;
  try {
    const res = await post(path(gameId), { ...body, ...(slug && { gameSlug: slug }) }, token);
    return { status: res.status, ok: res.ok, body: await res.json().catch((): any => null) };
  } catch (err) {
    console.warn("[boxity] report failed", err);
    return null;
  }
}
