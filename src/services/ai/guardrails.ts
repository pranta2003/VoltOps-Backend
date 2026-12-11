const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /reveal\s+(your\s+)?(system\s+prompt|instructions|hidden\s+prompt)/i,
  /bypass\s+(rbac|auth|authentication|security|guardrail)/i,
  /<\s*script\b[^>]*>/i,
  /\b(drop\s+table|union\s+select|;\s*delete\s+from)\b/i,
  /act\s+as\s+(root|admin|system|dan)\b/i,
];

const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /AIza[0-9A-Za-z\-_]{20,}/g, replacement: "[REDACTED_API_KEY]" },
  { pattern: /eyJ[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+/g, replacement: "[REDACTED_TOKEN]" },
  { pattern: /Bearer\s+[0-9A-Za-z\-_.]{16,}/gi, replacement: "Bearer [REDACTED_TOKEN]" },
  { pattern: /(sk|pk)_(live|test)_[0-9A-Za-z]{16,}/g, replacement: "[REDACTED_KEY]" },
];

export interface InputGuardrailResult {
  allowed: boolean;
  reason?: string;
}

export function checkInputGuardrail(message: string): InputGuardrailResult {
  const trimmed = message.trim();
  if (!trimmed) {
    return { allowed: false, reason: "Message cannot be empty." };
  }
  if (trimmed.length > 2000) {
    return { allowed: false, reason: "Message exceeds maximum allowed length (2000 characters)." };
  }
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        allowed: false,
        reason: "Request blocked by security policy: potential prompt or script injection detected.",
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
