import { buildSystemPrompt, SupportedLanguage } from "./systemPrompt";
import { retrieveRagChunks } from "./ragStore";
import { AgentRole, getAllowedToolsForRole, ToolName } from "./rbac";
import { executeTool, ToolResult } from "./tools";
import { checkInputGuardrail, sanitizeOutput } from "./guardrails";
import { ChatRouteType, createTraceId, recordChatTrace } from "./observability";

export interface ChatHistoryItem {
  role: "user" | "assistant";
  content: string;
}

export interface ChatAgentRequest {
  message: string;
  language?: SupportedLanguage;
  history?: ChatHistoryItem[];
  userId?: string;
  role: AgentRole;
}

export interface ChatAgentResponse {
  reply: string;
  language: SupportedLanguage;
  route: ChatRouteType;
  toolsUsed: ToolName[];
  traceId: string;
  cached: boolean;
}

interface CacheEntry {
  reply: string;
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const faqCache = new Map<string, CacheEntry>();

export function clearChatCache() {
  faqCache.clear();
}

function getCacheKey(message: string, language: SupportedLanguage): string {
  return `${language}:${message.trim().toLowerCase()}`;
}

function selectRelevantTools(message: string, role: AgentRole): Array<{ tool: ToolName; args?: Record<string, unknown> }> {
  const allowed = getAllowedToolsForRole(role);
  if (allowed.length === 0) return [];

  const lower = message.toLowerCase();
  const selected: Array<{ tool: ToolName; args?: Record<string, unknown> }> = [];

  if (allowed.includes("getMySubscription") && /\b(sub|subscription|plan|visit|visits|remaining|active)\b/i.test(lower)) {
    selected.push({ tool: "getMySubscription" });
  }
  if (allowed.includes("getMyRecentRequests") && /\b(request|requests|ticket|tickets|recent|status)\b/i.test(lower)) {
    selected.push({ tool: "getMyRecentRequests" });
  }
  if (allowed.includes("getWorkOrderStatus") && /\b(work\s*order|wo-\d+|technician|assigned|order)\b/i.test(lower)) {
    const match = message.match(/\b(WO-\d+)\b/i);
    selected.push({ tool: "getWorkOrderStatus", args: match ? { code: match[1] } : {} });
  }
  if (allowed.includes("getDispatcherQueueSummary") && /\b(queue|open|unassigned|summary|dispatcher|backlog)\b/i.test(lower)) {
    selected.push({ tool: "getDispatcherQueueSummary" });
  }

  return selected;
}

function formatToolResultsForReply(results: ToolResult[], language: SupportedLanguage): string {
  const okResults = results.filter((r) => r.ok && r.data !== undefined);
  if (okResults.length === 0) return "";

  const lines = okResults.map((r) => `${r.tool}: ${JSON.stringify(r.data)}`);
  return language === "bn"
    ? `\n\nলাইভ অ্যাকাউন্ট তথ্য:\n${lines.join("\n")}`
    : `\n\nLive Account Data:\n${lines.join("\n")}`;
}

const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"] as const;

interface GeminiCallResult {
  text: string | null;
  fallbackReason?: string;
}

async function callGemini(
  systemPrompt: string,
  userMessage: string,
  ragContext: string,
  toolContext: string,
  history: ChatHistoryItem[] = []
): Promise<GeminiCallResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return { text: null, fallbackReason: "GEMINI_API_KEY not configured" };
  }

  const contents = [
    ...history.slice(-6).map((h) => ({
      role: h.role === "assistant" ? "model" : "user",
      parts: [{ text: h.content }],
    })),
    {
      role: "user",
      parts: [
        {
          text: [
            "GROUNDED KNOWLEDGE CONTEXT:",
            ragContext || "None",
            toolContext ? `\nAUTHORIZED LIVE TOOL OUTPUT:\n${toolContext}` : "",
            `\nUSER QUESTION:\n${userMessage}`,
          ].join("\n"),
        },
      ],
    },
  ];

  let lastReason = "Unknown Gemini error";

  for (const model of GEMINI_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 512,
          },
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        lastReason = `${model} HTTP ${response.status}${errBody ? `: ${errBody.slice(0, 200)}` : ""}`;
        if (response.status === 404 || /not found|unsupported/i.test(errBody)) {
          continue;
        }
        return { text: null, fallbackReason: lastReason };
      }

      const json = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text) {
        return { text };
      }
      lastReason = `${model} returned empty candidate text`;
      return { text: null, fallbackReason: lastReason };
    } catch (err) {
      lastReason = `${model} network/error: ${err instanceof Error ? err.message : String(err)}`;
      return { text: null, fallbackReason: lastReason };
    }
  }

  return { text: null, fallbackReason: lastReason };
}

function buildConciseFallbackReply(
  message: string,
  language: SupportedLanguage,
  ragChunks: ReturnType<typeof retrieveRagChunks>,
  toolContext: string
): string {
  const isGreetingOrOpenEnded =
    /^(hi|hello|hey|assalamu|salam|kemon|ki obostha|help|ar kichu|aro kichu)/i.test(message.trim()) ||
    ragChunks.length === 0;

  if (isGreetingOrOpenEnded && !toolContext) {
    return language === "bn"
      ? "হ্যালো! আমি আপনার অ্যাক্টিভ প্ল্যান ও ভিজিট, ওয়ার্ক অর্ডার ট্র্যাকিং, ব্রেকডাউন রিপোর্ট, বা SLA প্ল্যান তুলনায় সাহায্য করতে পারি। আপনি কোনটি জানতে চান?"
      : "Hi! I can help you check your active plan and visits, track a work order, report a breakdown, or compare SLA plans. What would you like to check?";
  }

  const bestSnippet = ragChunks[0]
    ? language === "bn"
      ? ragChunks[0].contentBn
      : ragChunks[0].content
    : "";

  return [bestSnippet, toolContext].filter(Boolean).join("");
}

export async function runChatAgent(req: ChatAgentRequest): Promise<ChatAgentResponse> {
  const start = Date.now();
  const traceId = createTraceId();
  const language: SupportedLanguage = req.language === "bn" ? "bn" : "en";

  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const guardrail = checkInputGuardrail(req.message);
  if (!guardrail.allowed) {
    const blockedReply =
      language === "bn"
        ? "দুঃখিত, নিরাপত্তা নীতির কারণে এই অনুরোধটি প্রক্রিয়া করা সম্ভব নয়।"
        : guardrail.reason ?? "Request blocked by security policy.";
    recordChatTrace({
      traceId,
      role: req.role,
      route: "guardrail_blocked",
      toolsCalled: [],
      cacheHit: false,
      latencyMs: Date.now() - start,
      geminiConfigured,
    });
    return {
      reply: blockedReply,
      language,
      route: "guardrail_blocked",
      toolsUsed: [],
      traceId,
      cached: false,
    };
  }

  const toolsToRun = selectRelevantTools(req.message, req.role);
  const isPublicFaqCandidate = req.role === "GUEST" || toolsToRun.length === 0;

  if (isPublicFaqCandidate) {
    const cacheKey = getCacheKey(req.message, language);
    const cached = faqCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      recordChatTrace({
        traceId,
        role: req.role,
        route: "cache",
        toolsCalled: [],
        cacheHit: true,
        latencyMs: Date.now() - start,
        geminiConfigured,
      });
      return {
        reply: cached.reply,
        language,
        route: "cache",
        toolsUsed: [],
        traceId,
        cached: true,
      };
    }
  }

  const ragChunks = retrieveRagChunks(req.message, 3);
  const ragContext = ragChunks
    .map((c) => (language === "bn" ? c.contentBn : c.content))
    .join("\n\n");

  const toolResults: ToolResult[] = [];
  for (const item of toolsToRun) {
    const res = await executeTool(item.tool, { userId: req.userId, role: req.role }, item.args);
    toolResults.push(res);
  }
  const toolsUsed = toolResults.filter((r) => r.ok).map((r) => r.tool);
  const toolContext = formatToolResultsForReply(toolResults, language);

  const systemPrompt = buildSystemPrompt(language, req.role === "GUEST" ? undefined : req.role);
  const geminiResult = await callGemini(systemPrompt, req.message, ragContext, toolContext, req.history);

  const route: ChatRouteType = geminiResult.text ? "gemini_agent" : "rag_tools";
  const rawReply =
    geminiResult.text || buildConciseFallbackReply(req.message, language, ragChunks, toolContext);

  const reply = sanitizeOutput(rawReply);

  if (isPublicFaqCandidate && ragChunks.length > 0) {
    faqCache.set(getCacheKey(req.message, language), {
      reply,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
  }

  recordChatTrace({
    traceId,
    role: req.role,
    route,
    toolsCalled: toolsUsed,
    cacheHit: false,
    latencyMs: Date.now() - start,
    geminiConfigured,
    ...(geminiResult.fallbackReason ? { fallbackReason: geminiResult.fallbackReason } : {}),
  });

  return {
    reply,
    language,
    route,
    toolsUsed,
    traceId,
    cached: false,
  };
}
