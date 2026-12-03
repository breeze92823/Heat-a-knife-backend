import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { __setPlayersForTest } from "../src/db.js";
import { __setFetchForTest } from "../src/boxity.js";
import { __resetReportingForTest, flushScores, flushStats } from "../src/reporting.js";
import { fakeBoxity, signedIn } from "./fakeBoxity.js";
import { fakePlayers, sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

const quiet = (c: any, types = ["progress", "noProgress", "serverError", "daily", "leaderboard", "saved"]) =>
  types.forEach((t) => c.onMessage(t, () => {}));

describe("boxity", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => {
    await colyseus.cleanup();
    __resetReportingForTest();
  });
  afterEach(() => {
    __setPlayersForTest(null);
    __setFetchForTest(fakeBoxity().fetch);
    delete process.env.BLOXITY_REPORT_TOKEN;
    delete process.env.BLOXITY_GAME_ID;
  });

  it("never trusts a userId without the account's token", async () => {
    const fake = fakePlayers([{ _id: "victim", trophies: 900, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    fake.release();
    const room = await colyseus.createRoom<WorldState>("world", {});
    for (const options of [{ userId: "victim" }, { userId: "victim", token: "forged" }, { userId: "victim", token: "down" }]) {
      const c = await colyseus.connectTo(room, options);
      let progress = false;
      c.onMessage("progress", () => (progress = true));
      quiet(c, ["noProgress", "serverError", "daily", "leaderboard"]);
      await sleep(100);
      c.send("saveProgress", { trophies: 1 });
      await sleep(100);
      assert.ok(!progress);
      assert.strictEqual(room.state.players.get(c.sessionId)?.signedIn, false);
    }
    // A token opens its own account, whatever userId says.
    const other = await colyseus.connectTo(room, { userId: "victim", token: "token:me" });
    quiet(other);
    await sleep(100);
    other.send("saveProgress", { trophies: 2 });
    await sleep(100);
    assert.strictEqual(fake.docs.get("victim")!.trophies, 900);
    assert.strictEqual(fake.docs.get("me")!.trophies, 2);
    assert.strictEqual(room.state.players.get(other.sessionId)?.boxityId, "me");
  });

  it("copies a guest save into a new account once", async () => {
    __setFetchForTest(fakeBoxity({ carriedFrom: { a: ["g1"], b: ["g1"] } }).fetch);
    const fake = fakePlayers([{ _id: "g1", trophies: 77, playtime: 5, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    fake.release();
    const room = await colyseus.createRoom<WorldState>("world", {});
    const a = await colyseus.connectTo(room, signedIn("a"));
    quiet(a);
    await sleep(150);
    assert.strictEqual(fake.docs.get("a")?.trophies, 77);
    assert.strictEqual(fake.docs.get("g1")?.carriedTo, "a");
    const b = await colyseus.connectTo(room, signedIn("b"));
    quiet(b);
    await sleep(150);
    assert.strictEqual(fake.docs.get("b")?.trophies, undefined, "a guest save is never copied twice");
  });

  it("grants a rewarded ad only for a fresh token for that button", async () => {
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "guest-ad" });
    const got: any[] = [];
    c.onMessage("adRewardResult", (m: any) => got.push(m));
    quiet(c);
    await sleep(80);
    for (const [rewardToken, reward] of [["ad:free-potion:1", "free-potion"], ["ad:free-potion:1", "free-potion"], ["junk", "free-egg"], ["ad:free-potion:2", "free-egg"]]) {
      c.send("adReward", { rewardToken, reward, requestId: got.length });
      await sleep(60);
    }
    assert.deepStrictEqual(got.map((r) => r.ok), [true, false, false, false]);
    assert.ok(["heat", "trophy", "luck", "speed"].includes(got[0].potion));
  });

  it("reports ribbons, scores and stats from the server when hosted", async () => {
    process.env.BLOXITY_REPORT_TOKEN = "report";
    process.env.BLOXITY_GAME_ID = "heat-a-knife";
    const boxity = fakeBoxity();
    __setFetchForTest(boxity.fetch);
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    fake.release();
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, signedIn("r1"));
    c.onMessage("dailyResult", () => {});
    quiet(c);
    await sleep(120);
    c.send("saveProgress", { rebirths: 2, totalTrophies: 50, bestHeat: 0 });
    c.send("claimDaily", { day: 0 });
    await sleep(150);
    await flushScores();
    await flushStats();
    const sent = (suffix: string) => boxity.calls.filter((x) => x.path.endsWith(suffix)).map((x) => x.body);
    assert.deepStrictEqual(sent("/award").flatMap((b) => b.awards), [{ userId: "legion_r1", key: "welcome" }]);
    assert.deepStrictEqual(sent("/report")[0].scores, [
      { board: "rebirths", userId: "legion_r1", score: 2 },
      { board: "total_trophies", userId: "legion_r1", score: 50 },
    ]);
    assert.deepStrictEqual(sent("/stats")[0].players, [{ userId: "legion_r1", values: { daily_claims: 1, ads_watched: 0 } }]);
  });
});
