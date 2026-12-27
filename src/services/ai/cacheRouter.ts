import { buildSystemPrompt, SupportedLanguage } from "./systemPrompt";
import { isCasualGreetingOrSmallTalk, retrieveRagChunks } from "./ragStore";
import { AgentRole, canInvokeTool, getAllowedToolsForRole, ToolName } from "./rbac";
import { executeTool, ToolResult } from "./tools";
import { checkInputGuardrail, getConfidentialRefusal, sanitizeOutput } from "./guardrails";
import { ChatRouteType, createTraceId, recordChatTrace } from "./observability";

export interface ChatHistoryItem {
  role: "user" | "assistant";
  content: string;
}

export type ChatProviderType = "gemini" | "fallback" | "local";

export interface ChatAgentRequest {
  message: string;
  language?: SupportedLanguage;
  lang?: SupportedLanguage;
  history?: ChatHistoryItem[];
  userId?: string;
  role: AgentRole;
}

export interface ChatAgentResponse {
  reply: string;
  language: SupportedLanguage;
  route: ChatRouteType;
  provider: ChatProviderType;
  toolsUsed: ToolName[];
  traceId: string;
  cached: boolean;
  timestamp: string;
}

interface CacheEntry {
  reply: string;
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_HISTORY_TURNS = 10;
const DEFAULT_GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"] as const;
const AI_TIMEOUT_MS = 12_000;
const faqCache = new Map<string, CacheEntry>();

export function clearChatCache() {
  faqCache.clear();
}

function getCacheKey(message: string, language: SupportedLanguage): string {
  return `${language}:${message.trim().toLowerCase()}`;
}

function normalizeHistory(history?: ChatHistoryItem[]): ChatHistoryItem[] {
  if (!Array.isArray(history) || history.length === 0) return [];
  return history
    .filter(
      (item) =>
        item &&
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        item.content.trim().length > 0
    )
    .slice(-MAX_HISTORY_TURNS)
    .map((item) => ({
      role: item.role,
      content: item.content.trim(),
    }));
}

function getGeminiApiKey(): string {
  return process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || "";
}

function getGeminiModels(): string[] {
  const configured = process.env.GEMINI_MODEL?.trim();
  if (!configured) return [...DEFAULT_GEMINI_MODELS];
  return [configured, ...DEFAULT_GEMINI_MODELS.filter((m) => m !== configured)];
}

function selectRelevantTools(
  message: string,
  role: AgentRole
): Array<{ tool: ToolName; args?: Record<string, unknown> }> {
  const allowed = getAllowedToolsForRole(role);
  if (allowed.length === 0) return [];

  const lower = message.toLowerCase();
  const selected: Array<{ tool: ToolName; args?: Record<string, unknown> }> = [];

  if (
    allowed.includes("getMySubscription") &&
    /\b(sub|subscription|plan|visit|visits|remaining|active)\b/i.test(lower)
  ) {
    selected.push({ tool: "getMySubscription" });
  }
  if (
    allowed.includes("getMyRecentRequests") &&
    /\b(request|requests|ticket|tickets|recent|status)\b/i.test(lower)
  ) {
    selected.push({ tool: "getMyRecentRequests" });
  }
  if (
    allowed.includes("getWorkOrderStatus") &&
    /\b(work\s*order|wo-\d+|technician|assigned|order)\b/i.test(lower)
  ) {
    const match = message.match(/\b(WO-\d+)\b/i);
    selected.push({ tool: "getWorkOrderStatus", args: match ? { code: match[1] } : {} });
  }
  if (
    allowed.includes("getDispatcherQueueSummary") &&
    /\b(queue|open|unassigned|summary|dispatcher|backlog)\b/i.test(lower)
  ) {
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

async function loadAuthenticatedAccountContext(
  role: AgentRole,
  userId: string | undefined,
  existingResults: ToolResult[]
): Promise<string | undefined> {
  if (role === "GUEST" || !userId) return undefined;

  const summaryParts: string[] = [];

  const getCachedOrRun = async (tool: ToolName): Promise<ToolResult | undefined> => {
    const existing = existingResults.find((r) => r.tool === tool);
    if (existing) return existing;
    if (!canInvokeTool(role, tool)) return undefined;
    try {
      return await executeTool(tool, { userId, role });
    } catch {
      return undefined;
    }
  };

  const [subRes, woRes] = await Promise.race([
    Promise.all([getCachedOrRun("getMySubscription"), getCachedOrRun("getWorkOrderStatus")]),
    new Promise<[undefined, undefined]>((resolve) =>
      setTimeout(() => resolve([undefined, undefined]), 800)
    ),
  ]);
  if (subRes?.ok && subRes.data && typeof subRes.data === "object") {
    const d = subRes.data as {
      active?: boolean;
      planCode?: string;
      arrivalSlaMinutes?: number | null;
      remainingVisits?: number | null;
      isUnlimited?: boolean;
    };
    if (d.active && d.planCode) {
      if (d.planCode === "PLAN_A" || d.isUnlimited) {
        summaryParts.push(`Active plan: ${d.planCode} (Pay-As-You-Go, on-demand scheduling)`);
      } else {
        const sla =
          d.planCode === "PLAN_C" && d.arrivalSlaMinutes === 40
            ? "30-40m emergency SLA"
            : d.arrivalSlaMinutes
              ? `${d.arrivalSlaMinutes}m SLA`
              : "scheduled 08:00-17:00 window";
        const visits =
          typeof d.remainingVisits === "number" ? `, ${d.remainingVisits} visits remaining` : "";
        summaryParts.push(`Active plan: ${d.planCode} (${sla}${visits})`);
      }
    }
  }

  if (woRes?.ok && Array.isArray(woRes.data) && woRes.data.length > 0) {
    const latest = woRes.data[0] as {
      orderNumber?: string;
      status?: string;
      category?: string;
      priority?: string;
    };
    if (latest?.orderNumber) {
      summaryParts.push(
        `Latest work order: ${latest.orderNumber} (${latest.status ?? "UNKNOWN"}, ${latest.category ?? "General"})`
      );
    }
  }

  return summaryParts.length > 0 ? summaryParts.join("; ") : undefined;
}

function stripMarkdown(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*\*\s+/gm, "- ")
    .replace(/\*/g, "")
    .trim();
}

function parseProviderError(
  rawBody: string,
  httpStatus: number
): { errorCode: string; detail: string } {
  const fallbackDetail = rawBody ? rawBody.slice(0, 240) : `HTTP ${httpStatus}`;
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: {
        code?: string | number;
        status?: string;
        type?: string;
        message?: string;
      };
    };
    if (parsed?.error) {
      const code = String(parsed.error.status || parsed.error.code || parsed.error.type || httpStatus);
      const msg = parsed.error.message || fallbackDetail;
      return { errorCode: code, detail: msg };
    }
  } catch {
    // non-JSON error body
  }
  return { errorCode: `HTTP_${httpStatus}`, detail: fallbackDetail };
}

function logProviderError(
  provider: "gemini" | "fallback",
  model: string,
  httpStatus: number | null,
  errorCode: string,
  detail: string
): void {
  console.error(
    JSON.stringify({
      event: "ai_provider_error",
      provider,
      model,
      httpStatus,
      errorCode,
      detail: sanitizeOutput(detail, 300),
      timestamp: new Date().toISOString(),
    })
  );
}

interface RemoteAiCallResult {
  text: string | null;
  fallbackReason?: string;
}

function buildUserPromptPayload(
  userMessage: string,
  ragContext: string,
  toolContext: string
): string {
  return [
    "GROUNDED KNOWLEDGE CONTEXT:",
    ragContext || "None",
    toolContext ? `\nAUTHORIZED LIVE TOOL OUTPUT:\n${toolContext}` : "",
    `\nUSER QUESTION:\n${userMessage}`,
  ].join("\n");
}

async function callGemini(
  systemPrompt: string,
  userMessage: string,
  ragContext: string,
  toolContext: string,
  history: ChatHistoryItem[] = []
): Promise<RemoteAiCallResult> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return { text: null, fallbackReason: "GEMINI_API_KEY/GOOGLE_API_KEY not configured" };
  }

  const normalizedHistory = history.slice(-MAX_HISTORY_TURNS);
  const historyContents = normalizedHistory.map((h) => ({
    role: h.role === "assistant" ? "model" : "user",
    parts: [{ text: h.content }],
  }));

  // Gemini generateContent expects the conversation array to begin with a "user" turn.
  if (historyContents.length > 0 && historyContents[0].role === "model") {
    historyContents.unshift({
      role: "user",
      parts: [{ text: "Start of conversation." }],
    });
  }

  const contents = [
    ...historyContents,
    {
      role: "user",
      parts: [{ text: buildUserPromptPayload(userMessage, ragContext, toolContext) }],
    },
  ];

  const models = getGeminiModels();
  let lastReason = "Unknown Gemini error";

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);

    try {
      const generationConfig: Record<string, unknown> = {
        temperature: 0.4,
        maxOutputTokens: 512,
      };
      if (model.startsWith("gemini-2.5")) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig,
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        const { errorCode, detail } = parseProviderError(errBody, response.status);
        logProviderError("gemini", model, response.status, errorCode, detail);
        lastReason = `${model} HTTP ${response.status} (${errorCode}): ${sanitizeOutput(detail, 180)}`;
        if (response.status === 404) {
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
      logProviderError("gemini", model, response.status, "EMPTY_RESPONSE", lastReason);
      return { text: null, fallbackReason: lastReason };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      const errorCode = isAbort ? "TIMEOUT" : "NETWORK_ERROR";
      const detail = isAbort
        ? `Timed out after ${AI_TIMEOUT_MS}ms`
        : err instanceof Error
          ? err.message
          : String(err);
      logProviderError("gemini", model, null, errorCode, detail);
      lastReason = `${model} ${errorCode}: ${detail}`;
      return { text: null, fallbackReason: lastReason };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return { text: null, fallbackReason: lastReason };
}

async function callFallbackProvider(
  systemPrompt: string,
  userMessage: string,
  ragContext: string,
  toolContext: string,
  history: ChatHistoryItem[] = []
): Promise<RemoteAiCallResult> {
  const baseUrl = process.env.FALLBACK_AI_BASE_URL?.trim();
  const apiKey = process.env.FALLBACK_AI_API_KEY?.trim();
  const model = process.env.FALLBACK_AI_MODEL?.trim();

  if (!baseUrl || !apiKey || !model) {
    return { text: null };
  }

  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const endpoint = normalizedBase.endsWith("/chat/completions")
    ? normalizedBase
    : `${normalizedBase}/chat/completions`;

  const messages = [
    { role: "system", content: systemPrompt },
    ...history.slice(-MAX_HISTORY_TURNS).map((h) => ({
      role: h.role,
      content: h.content,
    })),
    { role: "user", content: buildUserPromptPayload(userMessage, ragContext, toolContext) },
  ];

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.4,
        max_tokens: 512,
      }),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      const { errorCode, detail } = parseProviderError(errBody, response.status);
      logProviderError("fallback", model, response.status, errorCode, detail);
      return {
        text: null,
        fallbackReason: `fallback ${model} HTTP ${response.status} (${errorCode})`,
      };
    }

    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content?.trim();
    if (text) {
      return { text };
    }

    logProviderError("fallback", model, response.status, "EMPTY_RESPONSE", "Empty choices content");
    return { text: null, fallbackReason: `fallback ${model} returned empty content` };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const errorCode = isAbort ? "TIMEOUT" : "NETWORK_ERROR";
    const detail = isAbort
      ? `Timed out after ${AI_TIMEOUT_MS}ms`
      : err instanceof Error
        ? err.message
        : String(err);
    logProviderError("fallback", model, null, errorCode, detail);
    return { text: null, fallbackReason: `fallback ${model} ${errorCode}: ${detail}` };
  } finally {
    clearTimeout(timeoutId);
  }
}

function isConversationalOrMeta(message: string): boolean {
  const trimmed = message.trim().toLowerCase();
  if (!trimmed || trimmed === "?" || trimmed.length <= 3) return true;
  if (isCasualGreetingOrSmallTalk(message)) return true;
  if (/^(what|why|how|explain|keno)\s*\?*$/i.test(trimmed)) return true;
  return /^(hi|hello|hey|assalamu|salam|kemon|ki obostha|help|ar kichu|aro kichu|why|late|same message|upset|sorry|thanks|thank you|ok|okay|hmm|hm|bhai|apu)\b/i.test(
    trimmed
  );
}

function prefersBanglaReply(message: string, language: SupportedLanguage): boolean {
  return language === "bn" || /[\u0980-\u09FF]/.test(message);
}

function buildFollowUpExplanation(
  previousAssistantText: string,
  language: SupportedLanguage,
  ragChunks: ReturnType<typeof retrieveRagChunks>,
  toolContext: string
): string {
  const snippet = previousAssistantText.replace(/\s+/g, " ").trim().slice(0, 220);
  const extraDetail = ragChunks[0]
    ? language === "bn"
      ? ragChunks[0].contentBn
      : ragChunks[0].content
    : "";

  if (extraDetail) {
    return [extraDetail, toolContext].filter(Boolean).join("");
  }

  return language === "bn"
    ? `আগের উত্তরের ("${snippet}") বিষয়ে আরও নির্দিষ্ট কোন অংশটি বিস্তারিত জানতে চান—প্ল্যান, SLA, বিলিং নাকি আপনার ওয়ার্ক অর্ডার?`
    : `Regarding my previous message ("${snippet}"), which part would you like clarified—coverage plan rules, arrival SLAs, billing, or a specific work order?`;
}

const FOLLOW_UP_QUERY_REGEX =
  /^(?:why|how|explain|elaborate|clarify|details?|more|tell\s+me\s+more|what\s+about\s+that|keno|kivabe|bistarito|aro\s+bolo|eta\s+ki|mane\s+ki|what\s*\?*|\?+|কেন|কিভাবে|বিস্তারিত|আর[োও]\s*বল[োও]?|এটা\s*ক[িী]|মানে\s*ক[িী]|বুঝি(?:য়ে|য়ে)\s*বল[োও]?)[?!.\s]*$/i;

function buildConciseFallbackReply(
  message: string,
  language: SupportedLanguage,
  ragChunks: ReturnType<typeof retrieveRagChunks>,
  toolContext: string,
  history: ChatHistoryItem[] = []
): string {
  const trimmed = message.trim().toLowerCase();
  const replyInBn = prefersBanglaReply(message, language);
  const replyLang: SupportedLanguage = replyInBn ? "bn" : "en";
  const lastAssistantMessage = [...history]
    .reverse()
    .find((h) => h.role === "assistant")?.content;

  if (!toolContext && lastAssistantMessage && FOLLOW_UP_QUERY_REGEX.test(trimmed)) {
    return buildFollowUpExplanation(lastAssistantMessage, replyLang, ragChunks, toolContext);
  }

  if (!toolContext) {
    if (
      isCasualGreetingOrSmallTalk(message) ||
      (ragChunks.length === 0 &&
        history.length === 0 &&
        /^(hi|hello|hey|assalamu|salam|kemon|ki obostha|bhai|apu|help|ar kichu|aro kichu)\b/i.test(
          trimmed
        ))
    ) {
      return replyInBn
        ? "হ্যালো! ভালো আছি—আজ VoltOps নিয়ে কীভাবে সাহায্য করতে পারি? আপনার প্ল্যান, ওয়ার্ক অর্ডার বা যেকোনো প্রশ্ন করতে পারেন।"
        : "Hey! Doing great—how can I help with VoltOps today? Feel free to ask about a plan, work order, or anything else.";
    }

    if (
      ragChunks.length === 0 &&
      /^(thanks|thank you|thx|ok|okay|hmm|hm|bye|ধন্যবাদ)(?:\s+(?:you|bhai|apu|so\s+much))?[?!.\s]*$/i.test(
        trimmed
      )
    ) {
      return replyInBn
        ? "স্বাগতম! VoltOps নিয়ে আরও কিছু জানার থাকলে নির্দ্বিধায় জিজ্ঞেস করুন।"
        : "You're welcome! Let me know anytime if you need help with VoltOps.";
    }

    if (/\b(late|same message|upset|repeat|repeating|bot)\b/i.test(trimmed)) {
      return replyInBn
        ? "দুঃখিত, দেরি বা একই উত্তর পাওয়ার জন্য। আপনি আপনার প্রশ্নটি সংক্ষেপে বলুন—আমি সরাসরি সাহায্য করছি।"
        : "Sorry about the delay or repeated reply. Tell me what you need—like a plan comparison, SLA check, or work order status—and I'll give you a direct answer.";
    }

    if (/^(why|\?|keno|what\s*\?*)$/i.test(trimmed)) {
      return replyInBn
        ? "আপনি কোন বিষয়টি নিয়ে সাহায্য চাচ্ছেন একটু বলবেন? VoltOps সম্পর্কিত যেকোনো প্রশ্ন করতে পারেন।"
        : "Hey! Could you share a bit more detail on what you'd like help with? Feel free to ask anything about VoltOps.";
    }

    if (ragChunks.length === 0) {
      if (lastAssistantMessage) {
        return buildFollowUpExplanation(lastAssistantMessage, replyLang, ragChunks, toolContext);
      }
      return replyInBn
        ? "আজ VoltOps নিয়ে আপনাকে কীভাবে সাহায্য করতে পারি? আপনার প্রশ্নটি একটু বিস্তারিত বলুন।"
        : "How can I help with VoltOps today? Tell me what you're looking for and I'll point you in the right direction.";
    }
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
  const resolvedLang = req.language ?? req.lang;
  const language: SupportedLanguage = resolvedLang === "bn" ? "bn" : "en";
  const history = normalizeHistory(req.history);

  const geminiConfigured = Boolean(getGeminiApiKey());
  const guardrail = checkInputGuardrail(req.message);
  if (!guardrail.allowed) {
    const blockedReply =
      guardrail.category === "confidential"
        ? getConfidentialRefusal(language)
        : language === "bn"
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
      provider: "local",
      toolsUsed: [],
      traceId,
      cached: false,
      timestamp: new Date().toISOString(),
    };
  }

  const toolsToRun = selectRelevantTools(req.message, req.role);
  const isSingleTurn = history.length === 0;
  const isPublicFaqCandidate = isSingleTurn && (req.role === "GUEST" || toolsToRun.length === 0);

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
        provider: "local",
        toolsUsed: [],
        traceId,
        cached: true,
        timestamp: new Date().toISOString(),
      };
    }
  }

  let ragChunks = retrieveRagChunks(req.message, 3);
  if (ragChunks.length === 0 && history.length > 0 && !isCasualGreetingOrSmallTalk(req.message)) {
    const recentHistoryQuery = history
      .slice(-2)
      .map((h) => h.content)
      .join(" ");
    ragChunks = retrieveRagChunks(recentHistoryQuery, 3);
    if (ragChunks.length === 0 && history.length > 2) {
      const fullHistoryQuery = history.map((h) => h.content).join(" ");
      ragChunks = retrieveRagChunks(fullHistoryQuery, 3);
    }
  }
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

  const accountContextSummary = await loadAuthenticatedAccountContext(
    req.role,
    req.userId,
    toolResults
  );

  const systemPrompt = buildSystemPrompt(
    language,
    req.role === "GUEST" ? undefined : req.role,
    accountContextSummary
  );

  const geminiResult = await callGemini(
    systemPrompt,
    req.message,
    ragContext,
    toolContext,
    history
  );

  let fallbackResult: RemoteAiCallResult = { text: null };
  if (!geminiResult.text) {
    fallbackResult = await callFallbackProvider(
      systemPrompt,
      req.message,
      ragContext,
      toolContext,
      history
    );
  }

  let route: ChatRouteType;
  let provider: ChatProviderType;
  let rawReply: string;

  if (geminiResult.text) {
    route = "gemini_agent";
    provider = "gemini";
    rawReply = geminiResult.text;
  } else if (fallbackResult.text) {
    route = "fallback_agent";
    provider = "fallback";
    rawReply = fallbackResult.text;
  } else {
    route = "rag_tools";
    provider = "local";
    rawReply = buildConciseFallbackReply(req.message, language, ragChunks, toolContext, history);
  }

  const reply = stripMarkdown(sanitizeOutput(rawReply));

  if (isPublicFaqCandidate && ragChunks.length > 0 && !isConversationalOrMeta(req.message)) {
    faqCache.set(getCacheKey(req.message, language), {
      reply,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
  }

  const combinedFallbackReason = [geminiResult.fallbackReason, fallbackResult.fallbackReason]
    .filter(Boolean)
    .join(" | ");

  recordChatTrace({
    traceId,
    role: req.role,
    route,
    toolsCalled: toolsUsed,
    cacheHit: false,
    latencyMs: Date.now() - start,
    geminiConfigured,
    ...(combinedFallbackReason ? { fallbackReason: combinedFallbackReason } : {}),
  });

  return {
    reply,
    language,
    route,
    provider,
    toolsUsed,
    traceId,
    cached: false,
    timestamp: new Date().toISOString(),
  };
}
