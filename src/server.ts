import dotenv from "dotenv";
dotenv.config(); // must run before anything that reads process.env (like jwt.ts)

import http from "http";
import { createApp } from "./app";
import { initSocket } from "./lib/socket";
import { prisma } from "./lib/prisma";
import { getRedisClient } from "./lib/redis";

const PORT = Number(process.env.PORT) || 5000;

const app = createApp();
const httpServer = http.createServer(app); // needed so both Express AND Socket.io can share the same server
const io = initSocket(httpServer);

httpServer.listen(PORT, "0.0.0.0", () => {
  const aiConfigured = Boolean(
    process.env.GEMINI_API_KEY?.trim() ||
      process.env.GOOGLE_API_KEY?.trim() ||
      process.env.FALLBACK_AI_API_KEY?.trim()
  );
  console.log(`VoltOps API running at http://0.0.0.0:${PORT}`);
  console.log(`Health check:      http://0.0.0.0:${PORT}/api/health`);
  console.log(
    JSON.stringify({
      event: "server_startup",
      port: PORT,
      aiConfigured,
      geminiModel: process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash",
      fallbackConfigured: Boolean(
        process.env.FALLBACK_AI_BASE_URL?.trim() &&
          process.env.FALLBACK_AI_API_KEY?.trim() &&
          process.env.FALLBACK_AI_MODEL?.trim()
      ),
    })
  );
});

let isShuttingDown = false;

function gracefulShutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`Received ${signal}. Starting graceful shutdown...`);

  const forceExitTimer = setTimeout(() => {
    console.error("Graceful shutdown timed out after 10s, forcing exit.");
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  io.close(async () => {
    if (httpServer.listening) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
    try {
      await prisma.$disconnect();
      const redis = getRedisClient();
      if (redis) {
        await redis.quit().catch(() => {});
      }
      console.log("Graceful shutdown complete.");
      process.exit(0);
    } catch (err) {
      console.error("Error during graceful shutdown:", err);
      process.exit(1);
    }
  });
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
