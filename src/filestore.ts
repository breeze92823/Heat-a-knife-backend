// Local-development stand-in for the Mongo `players` collection: one JSON file, used when there is
// no MONGODB_URI and SAVE_FILE is set (index.ts). Supports only the calls WorldRoom.ts and
// leaderboard.ts make.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Collection } from "mongodb";

import type { PlayerDoc } from "./db.js";

type Above = Record<string, { $gt: number }>;

export function fileStore(file: string): Collection<PlayerDoc> {
  mkdirSync(dirname(file), { recursive: true });
  let text = "[]";
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  // A file that cannot be parsed throws here, so it is never overwritten.
  const docs = new Map<string, any>((JSON.parse(text) as PlayerDoc[]).map((d) => [d._id, d]));

  // Written whole to a temp file first, so a crash mid-write cannot truncate the saves.
  const flush = () => {
    writeFileSync(`${file}.tmp`, JSON.stringify([...docs.values()], null, 2));
    renameSync(`${file}.tmp`, file);
  };
  const above = (filter: Above) => {
    const [field, { $gt }] = Object.entries(filter)[0];
    return [...docs.values()].filter((d) => d[field] > $gt);
  };

  return {
    async findOne({ _id }: { _id: string }) {
      return structuredClone(docs.get(_id) ?? null);
    },
    async updateOne({ _id, ...where }: { _id: string; [k: string]: unknown }, update: any, options?: { upsert?: boolean }) {
      const old = docs.get(_id);
      // Extra conditions: only `field: null` (unset or null) is used.
      if (old ? Object.keys(where).some((k) => old[k] != null) : !options?.upsert) return { modifiedCount: 0 };
      const next = { ...(old ?? { _id, ...update.$setOnInsert }), ...update.$set };
      for (const [k, v] of Object.entries(update.$max ?? {})) next[k] = Math.max(next[k] ?? -Infinity, v as number);
      docs.set(_id, next);
      flush();
      return { modifiedCount: 1 };
    },
    find(filter: Above) {
      let rows = above(filter);
      const cursor = {
        sort(by: Record<string, number>) {
          const [field, dir] = Object.entries(by)[0];
          rows.sort((a, b) => dir * ((a[field] ?? 0) - (b[field] ?? 0)));
          return cursor;
        },
        limit(n: number) {
          rows = rows.slice(0, n);
          return cursor;
        },
        toArray: async () => structuredClone(rows),
      };
      return cursor;
    },
    async countDocuments(filter: Above) {
      return above(filter).length;
    },
    async createIndex() {},
  } as unknown as Collection<PlayerDoc>;
}
