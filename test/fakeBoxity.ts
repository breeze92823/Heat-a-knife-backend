// Boxity's API in memory: a token "token:<id>" belongs to that account, an ad token "ad:<placement>:n"
// is valid once, and every call is recorded.
export const signedIn = (userId: string) => ({ userId, token: `token:${userId}` });

export function fakeBoxity(options: { carriedFrom?: Record<string, string[]> } = {}) {
  const calls: { path: string; body: any }[] = [];
  const spent = new Set<string>();
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fake = async (input: any, init: any) => {
    const path = new URL(String(input)).pathname;
    const body = JSON.parse(init.body);
    calls.push({ path, body });
    const bearer = String(init.headers.Authorization ?? "").replace("Bearer ", "");
    if (path === "/v1/auth/game-token/verify") {
      if (bearer === "down") return reply(503, {});
      const id = bearer.startsWith("token:") ? bearer.slice(6) : "";
      return id ? reply(200, { valid: true, user: { _id: id }, carriedFrom: options.carriedFrom?.[id] }) : reply(401, {});
    }
    if (path === "/v1/ads/reward/verify") {
      const token: string = body.rewardToken;
      const valid = token.startsWith("ad:") && !spent.has(token);
      spent.add(token);
      return reply(200, { valid, placement: token.split(":")[1] });
    }
    if (path.endsWith("/owned")) return reply(200, { owned: {} });
    return reply(200, { ok: true });
  };
  return { calls, fetch: fake as unknown as typeof fetch };
}
