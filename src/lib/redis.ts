import Redis from "ioredis";

let redisClient: Redis | null = null;

if (process.env.REDIS_URL) {
  redisClient = new Redis(process.env.REDIS_URL, {
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
  });

  redisClient.on("error", (err: Error) => {
    // Never crash the Node process on Redis connection issues
    console.warn("[Redis] Connection error:", err.message);
  });
}

export function getRedisClient(): Redis | null {
  return redisClient;
}

export async function getCache<T>(key: string): Promise<T | null> {
  if (!redisClient || redisClient.status !== "ready") {
    return null;
  }
  try {
    const raw = await redisClient.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function setCache(
  key: string,
  value: unknown,
  ttlSeconds = 60
): Promise<void> {
  if (!redisClient || redisClient.status !== "ready") {
    return;
  }
  try {
    await redisClient.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch {
    // Graceful fallback
  }
}

export async function deleteCache(key: string): Promise<void> {
  if (!redisClient || redisClient.status !== "ready") {
    return;
  }
  try {
    await redisClient.del(key);
  } catch {
    // Graceful fallback
  }
}

export async function pingRedis(): Promise<
  "connected" | "disabled" | "disconnected"
> {
  if (!redisClient) {
    return "disabled";
  }
  if (redisClient.status !== "ready") {
    return "disconnected";
  }
  try {
    const pong = await redisClient.ping();
    return pong === "PONG" ? "connected" : "disconnected";
  } catch {
    return "disconnected";
  }
}
