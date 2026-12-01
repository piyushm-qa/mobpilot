#!/usr/bin/env node
// Creates today's and yesterday's log folders (logs/YYYY-MM-DD).
// ecosystem.config.js picks the dated folder itself each time PM2 (re)loads it, so this script
// does not rewrite that file (it used to, with credentials embedded in it).
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const day = (offsetDays) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);

for (const d of [day(0), day(-1)]) {
  fs.mkdirSync(path.join(root, "logs", d), { recursive: true });
  console.log(`log folder ready: logs/${d}`);
}
