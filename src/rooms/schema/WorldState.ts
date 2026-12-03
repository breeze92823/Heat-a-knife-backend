import { schema, t, type SchemaType } from "@colyseus/schema";

// The live roster: who is in the room. Durable progress lives in Mongo (src/db.ts).
// To sync something new about a player, add a field here and accept it in a WorldRoom message.
export const PlayerState = schema(
  {
    username: t.string().default(""), // client-reported Bloxity displayName/username, not validated
    signedIn: t.boolean().default(false), // has a Bloxity id: only signed-in players are saved
    pfp: t.string().default(""), // Bloxity profile picture URL ("" = none), for the others to draw
    boxityId: t.string().default(""), // verified account id ("" = guest): chat bubbles match on it
    // Presence (presence.ts, `pose` / `loadout` / `setAvatar` / `emote` / `slice`): what the others draw.
    x: t.float64().default(0), // feet position
    y: t.float64().default(0),
    z: t.float64().default(0),
    yaw: t.float32().default(0), // heading, rad
    speed: t.float32().default(0), // m/s
    knife: t.string().default(""), // equipped catalog ids (client config.js), "" = none
    trail: t.string().default(""),
    pets: t.string().default(""), // equipped pet ids "a,b"
    avatar: t.string().default(""), // Bloxity look JSON, "" = default
    emote: t.string().default(""), // Boxity emote id playing, "" = none
    emoteSeq: t.uint16().default(0),
    sliceDepth: t.uint8().default(0), // layers the latest slice cut (`slice`)
    sliceSeq: t.uint16().default(0), // moves on every slice: the others play the dive once per step
  },
  "PlayerState",
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const WorldState = schema(
  {
    players: t.map(PlayerState), // keyed by sessionId
  },
  "WorldState",
);
export type WorldState = SchemaType<typeof WorldState>;
