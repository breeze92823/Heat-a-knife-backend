import { listen } from "@colyseus/tools";

import app from "./app.config.js";
import { connectDb } from "./db.js";
import { installRoomReporter } from "./legion-room-reporter.js";
import { installReporting } from "./reporting.js";

// Local development without a MongoDB still keeps progress, in a file (db.ts). Never in production
// (the Dockerfile sets NODE_ENV=production).
if (process.env.NODE_ENV !== "production") process.env.SAVE_FILE ??= "data/players.json";

// Player-progress persistence (src/db.ts) connects before the room accepts
// players; connectDb() itself never throws or hangs (degrades to "no persistence").
await connectDb();

// Listens on PORT (or 2567).
await listen(app);
// Boxity: Open Rooms, ribbons, leaderboards, stats. Both are no-ops outside Boxity hosting.
installRoomReporter();
installReporting();
