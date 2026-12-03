import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { AVATAR_MAX_LEN, POSE_BOUNDS, PRESENCE_PETS_MAX, SLICE_DEPTH_MAX } from "../src/constants.js";
import { sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

describe("presence", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());

  it("takes the pose, gear and look from the join options", async () => {
    const room = await colyseus.createRoom<WorldState>("world", {});
    const a = await colyseus.connectTo(room, {
      userId: "guest-a",
      pose: { x: 3, y: 0.5, z: -12, yaw: Math.PI, speed: 4 },
      loadout: { knife: "chef", trail: "red", pets: ["emberfox"] },
      avatar: '{"equipped":{}}',
    });
    await sleep(50);
    const p = room.state.players.get(a.sessionId)!;
    assert.deepStrictEqual([p.x, p.y, p.z, p.speed], [3, 0.5, -12, 4]);
    assert.ok(Math.abs(Math.abs(p.yaw) - Math.PI) < 1e-5);
    assert.deepStrictEqual([p.knife, p.trail, p.pets], ["chef", "red", "emberfox"]);
    assert.strictEqual(p.avatar, '{"equipped":{}}');
  });

  it("bounds poses and gear and relays them to the others", async () => {
    const room = await colyseus.createRoom<WorldState>("world", {});
    const a = await colyseus.connectTo(room, { userId: "guest-a" });
    const b = await colyseus.connectTo(room, { userId: "guest-b" });
    await sleep(50);
    a.send("pose", { x: 1e9, y: "high", z: -1e12, yaw: 7, speed: -3 });
    const pets = Array.from({ length: 20 }, () => "chilicat");
    a.send("loadout", { knife: "Bad Id!", trail: "white", pets: ["bad id", ...pets] });
    a.send("emote", { id: "000000000000000000000e01" });
    a.send("setAvatar", { avatar: "x".repeat(AVATAR_MAX_LEN + 1) });
    await sleep(100);
    const p = room.state.players.get(a.sessionId)!;
    assert.strictEqual(p.x, POSE_BOUNDS.xyz);
    assert.strictEqual(p.y, 0, "a non-number is ignored");
    assert.strictEqual(p.z, -POSE_BOUNDS.xyz);
    assert.ok(Math.abs(p.yaw - Math.atan2(Math.sin(7), Math.cos(7))) < 1e-5, "yaw wrapped to -PI..PI");
    assert.strictEqual(p.speed, 0);
    assert.strictEqual(p.knife, "", "a malformed id is ignored");
    assert.strictEqual(p.trail, "white");
    assert.deepStrictEqual([p.emote, p.emoteSeq], ["000000000000000000000e01", 1]);
    assert.strictEqual(p.avatar, "", "an oversized look is ignored");

    // b's synced copy of the roster sees a's presence.
    const seen = (b.state as any).players.get(a.sessionId);
    assert.strictEqual(seen.trail, "white");
    assert.strictEqual(seen.x, POSE_BOUNDS.xyz);
  });

  it("relays slices, bounded and rate-limited", async () => {
    const room = await colyseus.createRoom<WorldState>("world", {});
    const a = await colyseus.connectTo(room, { userId: "guest-a" });
    const b = await colyseus.connectTo(room, { userId: "guest-b" });
    await sleep(50);
    a.send("slice", { depth: "deep" });
    await sleep(50);
    const p = room.state.players.get(a.sessionId)!;
    assert.strictEqual(p.sliceSeq, 0, "a non-number is ignored");
    a.send("slice", { depth: 1e6 });
    a.send("slice", { depth: 3 }); // too soon after the last one
    await sleep(100);
    assert.deepStrictEqual([p.sliceDepth, p.sliceSeq], [SLICE_DEPTH_MAX, 1]);
    const seen = (b.state as any).players.get(a.sessionId);
    assert.deepStrictEqual([seen.sliceDepth, seen.sliceSeq], [SLICE_DEPTH_MAX, 1]);
  });
});
