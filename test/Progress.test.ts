import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { __setPlayersForTest } from "../src/db.js";
import { fakePlayers, sleep } from "./fakePlayers.js";
import { signedIn } from "./fakeBoxity.js";
import { testServer } from "./server.js";

describe("progress", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());
  afterEach(() => __setPlayersForTest(null));

  it("sends a saved player their progress and saves what they send back", async () => {
    const fake = fakePlayers([{ _id: "u1", trophies: 5000, knives: ["butter", "paring"], knife: "paring", bestHeat: 900, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { ...signedIn("u1"), username: "Ann" });
    let got: any = null;
    c.onMessage("progress", (m: any) => (got = m));
    fake.release();
    await sleep(150);
    assert.strictEqual(got?.trophies, 5000);
    assert.deepStrictEqual(got?.knives, ["butter", "paring"]);
    assert.strictEqual(got?.knife, "paring");

    c.send("saveProgress", { trophies: 7000, heat: 3, bestHeat: 400, trails: ["white"], trail: "white", introSeen: true, hack: 1 });
    await sleep(150);
    const doc = fake.docs.get("u1")! as any;
    assert.strictEqual(doc.trophies, 7000);
    assert.strictEqual(doc.heat, 3);
    assert.strictEqual(doc.trail, "white");
    assert.strictEqual(doc.introSeen, true, "the intro cutscene flag is saved");
    assert.strictEqual(doc.bestHeat, 900, "the best heat never goes down");
    assert.strictEqual(doc.username, "Ann");
    assert.ok(!("hack" in doc));
  });

  it("creates a new account's save and never saves a guest", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { ...signedIn("new1") });
    let none = false;
    c.onMessage("noProgress", () => (none = true));
    fake.release();
    await sleep(150);
    assert.ok(none);
    c.send("saveProgress", { trophies: 10 });
    await sleep(150);
    assert.strictEqual(fake.docs.get("new1")?.trophies, 10);

    const guest = await colyseus.connectTo(room, { userId: "guest-abc" });
    guest.onMessage("noProgress", () => {});
    await sleep(150);
    guest.send("saveProgress", { trophies: 99 });
    await sleep(150);
    assert.strictEqual(fake.docs.size, 1, "a guest is never written");
    assert.strictEqual(room.state.players.get(guest.sessionId)?.signedIn, false);
  });

  it("answers each save and returns its saveId with the progress", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { ...signedIn("u4") });
    const acks: any[] = [];
    let replaced = false;
    c.onMessage("noProgress", () => {});
    c.onMessage("saved", (m: any) => acks.push(m));
    c.onMessage("replaced", () => (replaced = true));
    fake.release();
    await sleep(150);
    c.send("saveProgress", { saveId: "page-1", trophies: 8, freePotionAt: 480.5 });
    await sleep(150);
    assert.deepStrictEqual(acks, [{ saveId: "page-1", ok: true }]);

    const update = (fake as any).updateOne;
    (fake as any).updateOne = async () => {
      throw new Error("down");
    };
    c.send("saveProgress", { saveId: "page-2", trophies: 9 });
    await sleep(150);
    assert.deepStrictEqual(acks[1], { saveId: "page-2", ok: false });
    (fake as any).updateOne = update;

    // Hold the next read back until the new client listens (the gate is already open).
    const read = fake.findOne.bind(fake);
    (fake as any).findOne = async (f: any) => (await sleep(100), read(f));
    const second = await colyseus.connectTo(room, { ...signedIn("u4") });
    let got: any = null;
    second.onMessage("progress", (m: any) => (got = m));
    await sleep(250);
    assert.strictEqual(got?.saveId, "page-1");
    assert.strictEqual(got?.freePotionAt, 480.5, "the free potion timer is saved");
    assert.ok(replaced, "the older session is told it was replaced");
  });

  it("loads the new identity when a guest signs in mid-session", async () => {
    const fake = fakePlayers([{ _id: "u2", trophies: 42, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "guest-x" });
    let got: any = null;
    c.onMessage("noProgress", () => {});
    c.onMessage("progress", (m: any) => (got = m));
    fake.release();
    await sleep(150);
    c.send("identify", { ...signedIn("u2"), username: "Bea" });
    await sleep(150);
    assert.strictEqual(got?.trophies, 42);
    assert.strictEqual(room.state.players.get(c.sessionId)?.signedIn, true);
  });

  it("keeps saving off when the save could not be read", async () => {
    const fake = fakePlayers([{ _id: "u3", trophies: 1e9, version: 1, updatedAt: new Date() }]);
    (fake as any).findOne = async () => {
      await fake.gate;
      throw new Error("down");
    };
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { ...signedIn("u3") });
    let failed = false;
    c.onMessage("serverError", () => (failed = true));
    fake.release();
    await sleep(150);
    assert.ok(failed);
    c.send("saveProgress", { trophies: 0 });
    await sleep(150);
    assert.strictEqual(fake.docs.get("u3")!.trophies, 1e9, "the unread save is never overwritten");
  });
});
