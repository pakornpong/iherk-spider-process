// PM2: keeps the server running on its own, independent of any terminal or
// editor session.
//
//   pm2 start ecosystem.config.cjs     start (or: pm2 restart spider-process)
//   pm2 logs spider-process            follow the output
//   pm2 stop spider-process
//
// Settings (port, host, DATABASE_URL, …) come from .env, which the server
// reads itself from its working directory — so cwd must be this folder.
// `npm run build` after changing the page; the server picks the new
// public/index.html up without a restart. Restart only for server changes.

const path = require("node:path");

module.exports = {
  apps: [
    {
      name: "spider-process",
      script: "src/server.ts",
      cwd: __dirname,
      // Node 22.6+ runs the TypeScript directly; use the node that started
      // pm2 so an older default on PATH can't sneak in.
      interpreter: process.env.SPIDER_NODE || process.execPath,
      autorestart: true,
      max_restarts: 20,
      restart_delay: 2000,
      out_file: path.join(__dirname, "logs", "out.log"),
      error_file: path.join(__dirname, "logs", "err.log"),
      merge_logs: true,
      time: true,
    },
  ],
};
