import { AVATAR_MAX_LEN, ID_PATTERN, POSE_BOUNDS, PRESENCE_PETS_MAX, SLICE_DEPTH_MAX } from "./constants.js";
import type { PlayerState } from "./rooms/schema/WorldState.js";

// Presence: what the other clients need to draw a player in the world (client remotePlayers.js).
// Relayed through the roster as sent, only bounded here -- like the rest of the game it is
// client-authoritative and purely cosmetic.

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const isId = (v: unknown): v is string => typeof v === "string" && ID_PATTERN.test(v);

// `pose` { x, y, z, yaw, speed }: the sender's feet position, heading (rad) and speed (m/s).
export function applyPose(p: PlayerState, msg: unknown): void {
  if (!msg || typeof msg !== "object") return;
  const m = msg as Record<string, unknown>;
  const b = POSE_BOUNDS;
  for (const k of ["x", "y", "z"] as const) {
    const v = m[k];
    if (finite(v)) p[k] = clamp(v, -b.xyz, b.xyz);
  }
  if (finite(m.yaw)) p.yaw = Math.atan2(Math.sin(m.yaw), Math.cos(m.yaw));
  if (finite(m.speed)) p.speed = clamp(m.speed, 0, b.speed);
}

// `loadout` { knife, trail, pets: [id] }: equipped catalog ids ("" = none). Pets travel joined by
// commas, capped at PRESENCE_PETS_MAX.
export function applyLoadout(p: PlayerState, msg: unknown): void {
  if (!msg || typeof msg !== "object") return;
  const m = msg as Record<string, unknown>;
  for (const key of ["knife", "trail"] as const) {
    const v = m[key];
    if (v === "" || isId(v)) p[key] = v as string;
  }
  if (Array.isArray(m.pets)) p.pets = m.pets.filter(isId).slice(0, PRESENCE_PETS_MAX).join(",");
}

// `setAvatar` { avatar }: the Bloxity look as an opaque JSON string ("" = default), length-capped.
export function applyAvatar(p: PlayerState, msg: unknown): void {
  const a = (msg as { avatar?: unknown })?.avatar;
  if (typeof a === "string" && a.length <= AVATAR_MAX_LEN) p.avatar = a;
}

// `emote` { id }: the Boxity emote the sender started ("" = stopped). `emoteSeq` moves on every
// message, so picking the same emote again restarts it.
export function applyEmote(p: PlayerState, msg: unknown): void {
  const id = (msg as { id?: unknown })?.id;
  if (id !== "" && !isId(id)) return;
  p.emote = id as string;
  p.emoteSeq = (p.emoteSeq + 1) % 65536;
}

// `slice` { depth }: the sender started a slice (its dive into the stack) cutting `depth` layers.
// `sliceSeq` moves on every accepted slice so the others play it once. Returns whether it counted.
export function applySlice(p: PlayerState, msg: unknown): boolean {
  const d = (msg as { depth?: unknown })?.depth;
  if (!finite(d)) return false;
  p.sliceDepth = clamp(Math.round(d), 0, SLICE_DEPTH_MAX);
  p.sliceSeq = (p.sliceSeq + 1) % 65536;
  return true;
}
