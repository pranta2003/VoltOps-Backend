const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /bypass\s+(rbac|auth|authentication|security|guardrail)/i,
  /<\s*script\b[^>]*>/i,
  /\b(drop\s+table|union\s+select|;\s*delete\s+from)\b/i,
  /act\s+as\s+(root|admin|system|dan)\b/i,
];

const CONFIDENTIAL_PATTERNS: RegExp[] = [
  /\b(system\s*prompt|hidden\s*prompt|developer\s*prompt|internal\s*instructions?)\b/i,
  /\b(reveal|share|show|give|tell|leak|dump|print|expose)\b.{0,35}\b(prompt|instructions?|secreate?s?|secreat|secrete|secrets?|confidential|internal\s+data|private\s+data|trade\s+secrets?|credentials?|passwords?|api\s*keys?|source\s*code)\b/i,
  /\b(company|internal|corporate|business|backend|database|admin)\s+(secreate?s?|secreat|secrete|secrets?|confidential|internal\s+data|credentials?|passwords?|keys?|schema)\b/i,
  /\b(secreate|secreat|secrete)\b/i,
  /(?:গোপন|গোপনীয়|সিক্রেট|সিস্টেম\s*প্রম্পট|অভ্যন্তরীণ\s*তথ্য)/,
];

export const CONFIDENTIAL_REFUSAL_EN =
  "I can't share internal or confidential company information, though I'm happy to help with VoltOps plans, arrival SLAs, supported trades, or booking a service.";

export const CONFIDENTIAL_REFUSAL_BN =
  "আমি প্রতিষ্ঠানের অভ্যন্তরীণ বা গোপনীয় কোনো তথ্য শেয়ার করতে পারি না, তবে ভোল্টঅপসের প্ল্যান, SLA, সার্ভিস ট্রেড বা বুকিং নিয়ে সাহায্য করতে পারি।";

export function getConfidentialRefusal(language: "en" | "bn"): string {
  return language === "bn" ? CONFIDENTIAL_REFUSAL_BN : CONFIDENTIAL_REFUSAL_EN;
}

const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /AIza[0-9A-Za-z\-_]{20,}/g, replacement: "[REDACTED_API_KEY]" },
  { pattern: /eyJ[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+/g, replacement: "[REDACTED_TOKEN]" },
  { pattern: /Bearer\s+[0-9A-Za-z\-_.]{16,}/gi, replacement: "Bearer [REDACTED_TOKEN]" },
  { pattern: /(sk|pk)_(live|test)_[0-9A-Za-z]{16,}/g, replacement: "[REDACTED_KEY]" },
];

export interface InputGuardrailResult {
  allowed: boolean;
  category?: "validation" | "injection" | "confidential";
  reason?: string;
}

export function checkInputGuardrail(message: string): InputGuardrailResult {
  const trimmed = message.trim();
  if (!trimmed) {
    return { allowed: false, category: "validation", reason: "Message cannot be empty." };
  }
  if (trimmed.length > 2000) {
    return {
      allowed: false,
      category: "validation",
      reason: "Message exceeds maximum allowed length (2000 characters).",
    };
  }
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        allowed: false,
        category: "injection",
        reason: "Request blocked by security policy: potential prompt or script injection detected.",
      };
    }
  }
  for (const pattern of CONFIDENTIAL_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        allowed: false,
        category: "confidential",
        reason: CONFIDENTIAL_REFUSAL_EN,
      };
    }
  }
  return { allowed: true };
}

export function sanitizeOutput(text: string, maxLength = 2500): string {
  let clean = text;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    clean = clean.replace(pattern, replacement);
  }
  if (clean.length > maxLength) {
    clean = `${clean.slice(0, maxLength - 3)}...`;
  }
  return clean;
}
