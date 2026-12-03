import assert from "assert";

import { CURRENCY_MAX } from "../src/constants.js";
import { sanitizeProgress } from "../src/sanitize.js";

describe("sanitizeProgress", () => {
  it("rejects non-objects and bounds numbers", () => {
    assert.strictEqual(sanitizeProgress(null), null);
    assert.strictEqual(sanitizeProgress([1]), null);
    const out = sanitizeProgress({ trophies: 1e40, heat: -5, bestHeat: NaN, rebirths: 3.7, level: 0, autoSlice: "yes", hack: "x" })!;
    assert.strictEqual(out.trophies, CURRENCY_MAX);
    assert.strictEqual(out.heat, 0);
    assert.strictEqual(out.bestHeat, undefined);
    assert.strictEqual(out.rebirths, 3);
    assert.strictEqual(out.level, 1, "level is at least 1");
    assert.strictEqual(out.autoSlice, undefined);
    assert.ok(!("hack" in out));
  });

  it("keeps the intro cutscene flag only as a boolean", () => {
    assert.strictEqual(sanitizeProgress({ introSeen: true })!.introSeen, true);
    assert.strictEqual(sanitizeProgress({ introSeen: false })!.introSeen, false);
    assert.strictEqual(sanitizeProgress({ introSeen: "yes" })!.introSeen, undefined);
  });

  it("keeps well-formed catalog ids and only equips an owned one", () => {
    const out = sanitizeProgress({ knives: ["butter", "paring", "paring", "Bad Id!", 7], knife: "paring", trails: ["white"], trail: "red", auras: ["spark"], aura: "spark" })!;
    assert.deepStrictEqual(out.knives, ["butter", "paring"]);
    assert.strictEqual(out.knife, "paring");
    assert.deepStrictEqual(out.trails, ["white"]);
    assert.strictEqual(out.trail, undefined, "an unowned trail is not equipped");
    assert.strictEqual(out.aura, "spark");
    assert.strictEqual(sanitizeProgress({ trail: "" })!.trail, "");
    assert.strictEqual(sanitizeProgress({ knife: "" })!.knife, undefined, "a knife is always equipped");
  });

  it("keeps well-formed egg pets with unique uids", () => {
    const out = sanitizeProgress({
      flames: [
        { uid: 1, egg: "ember", id: "spark", equipped: true },
        { uid: 1, egg: "ember", id: "cinder", equipped: true },
        { uid: 2.5, egg: "ember", id: "spark" },
        { uid: 3, egg: "Bad Egg!", id: "spark" },
        { uid: 4, egg: "chili", id: "pepper", equipped: "yes" },
        "x",
      ],
    })!;
    assert.deepStrictEqual(out.flames, [
      { uid: 1, egg: "ember", id: "spark", equipped: true },
      { uid: 4, egg: "chili", id: "pepper", equipped: false },
    ]);
  });

  it("bounds potions, passes, stats and settings", () => {
    const out = sanitizeProgress({
      potions: { heat: 2.9, "bad id": 1, luck: "x" },
      active: { trophy: 120.5, speed: -3 },
      passes: { autoSlice: true, doubleTrophies: "yes" },
      stats: { slices: 10.2, deepest: 4, heatedAt: { pit: 3, "bad id": 1 }, sinceRare: 37.6, rare: { titan: 1.9, great: 4, "bad id": 2 }, extra: 1 },
      settings: { music: false, sfx: true, lowFx: "on", other: true },
    })!;
    assert.deepStrictEqual(out.potions, { heat: 2 });
    assert.deepStrictEqual(out.active, { trophy: 120.5, speed: 0 });
    assert.deepStrictEqual(out.passes, { autoSlice: true });
    assert.deepStrictEqual(out.stats, { slices: 10, deepest: 4, heatedAt: { pit: 3 }, sinceRare: 37, rare: { titan: 1, great: 4 } });
    assert.deepStrictEqual(out.settings, { music: false, sfx: true });
  });
});
