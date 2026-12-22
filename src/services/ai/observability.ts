import { randomUUID } from "crypto";
import { AgentRole } from "./rbac";

export type ChatRouteType =
  | "cache"
  | "rag_tools"
  | "gemini_agent"
  | "fallback_agent"
  | "guardrail_blocked";

export interface ChatTraceRecord {
  traceId: string;
  timestamp: string;
  role: AgentRole;
  route: ChatRouteType;
  toolsCalled: string[];
  cacheHit: boolean;
  latencyMs: number;
  geminiConfigured: boolean;
  fallbackReason?: string;
}

const MAX_TRACES = 200;
const recentTraces: ChatTraceRecord[] = [];

export function createTraceId(): string {
  return randomUUID();
}

export function recordChatTrace(entry: Omit<ChatTraceRecord, "timestamp">): ChatTraceRecord {
  const record: ChatTraceRecord = {
    ...entry,
    timestamp: new Date().toISOString(),
  };

  recentTraces.push(record);
  if (recentTraces.length > MAX_TRACES) {
    recentTraces.shift();
  }

  console.log(JSON.stringify({ event: "ai_chat_trace", ...record }));
  return record;
}

export function getChatMetrics() {
  const totalRequests = recentTraces.length;
  const cacheHits = recentTraces.filter((t) => t.cacheHit).length;
  const guardrailBlocked = recentTraces.filter((t) => t.route === "guardrail_blocked").length;
  const avgLatencyMs =
    totalRequests > 0
      ? Math.round(recentTraces.reduce((sum, t) => sum + t.latencyMs, 0) / totalRequests)
      : 0;

  const byRoute = recentTraces.reduce<Record<string, number>>((acc, t) => {
    acc[t.route] = (acc[t.route] ?? 0) + 1;
    return acc;
  }, {});

  const geminiConfigured = Boolean(
    process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim()
  );
  const fallbackConfigured = Boolean(
    process.env.FALLBACK_AI_BASE_URL?.trim() &&
      process.env.FALLBACK_AI_API_KEY?.trim() &&
      process.env.FALLBACK_AI_MODEL?.trim()
  );

  return {
    aiConfigured: geminiConfigured || fallbackConfigured || Boolean(process.env.FALLBACK_AI_API_KEY?.trim()),
    geminiConfigured,
    fallbackConfigured,
    totalRequests,
    cacheHits,
    cacheHitRate: totalRequests > 0 ? Number((cacheHits / totalRequests).toFixed(3)) : 0,
    guardrailBlocked,
    avgLatencyMs,
    byRoute,
    recentTraces: recentTraces.slice(-20),
  };
}
