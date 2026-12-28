export const PRIMARY_DEMO_ZONES = ["Mirpur 1", "Mirpur 2"] as const;

export type PrimaryDemoZone = (typeof PRIMARY_DEMO_ZONES)[number];

export const KNOWN_SERVICE_ZONES = [
  "Mirpur 1",
  "Mirpur 2",
  "Dhaka",
  "Savar",
  "Gazipur",
  "Chittagong",
] as const;

/**
 * Normalizes zone/hub inputs (including hyphenated or colloquial variants)
 * into canonical zone labels while preserving any unrecognized custom zone.
 */
export function normalizeZoneName(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const compact = trimmed.toLowerCase().replace(/[\s_-]+/g, " ").trim();

  if (
    compact === "mirpur 1" ||
    compact === "mirpur1" ||
    compact === "mirpur section 1" ||
    compact === "mirpur sec 1" ||
    compact === "section 1 mirpur" ||
    compact === "section 1, mirpur"
  ) {
    return "Mirpur 1";
  }

  if (
    compact === "mirpur 2" ||
    compact === "mirpur2" ||
    compact === "mirpur section 2" ||
    compact === "mirpur sec 2" ||
    compact === "section 2 mirpur" ||
    compact === "section 2, mirpur"
  ) {
    return "Mirpur 2";
  }

  if (compact === "savar" || compact === "savar epz" || compact === "dhaka epz") {
    return "Savar";
  }

  if (compact === "dhaka") return "Dhaka";
  if (compact === "gazipur") return "Gazipur";
  if (compact === "chittagong" || compact === "chattogram") return "Chittagong";

  return trimmed;
}

/**
 * Extracts a canonical zone from a free-text facility address.
 * Checks granular Mirpur sub-zones before generic Dhaka.
 */
export function extractZoneFromAddress(address?: string | null): string | null {
  if (typeof address !== "string") return null;
  const text = address.trim();
  if (!text) return null;

  if (/\bmirpur[\s-]*(?:section|sec\.?)?[\s-]*1\b/i.test(text) || /\bsection[\s-]*1,?\s*mirpur\b/i.test(text)) {
    return "Mirpur 1";
  }
  if (/\bmirpur[\s-]*(?:section|sec\.?)?[\s-]*2\b/i.test(text) || /\bsection[\s-]*2,?\s*mirpur\b/i.test(text)) {
    return "Mirpur 2";
  }
  if (/\bsavar\b/i.test(text) || /\bdhaka\s+epz\b/i.test(text)) {
    return "Savar";
  }
  if (/\bgazipur\b/i.test(text)) {
    return "Gazipur";
  }
  if (/\b(?:chittagong|chattogram)\b/i.test(text)) {
    return "Chittagong";
  }
  if (/\bdhaka\b/i.test(text)) {
    return "Dhaka";
  }

  return null;
}

/**
 * Resolves the effective zone for a service request or work order using
 * explicit zone > facility address inference > customer hub fallback.
 */
export function resolveZoneFromContext(context: {
  zone?: string | null;
  facilityAddress?: string | null;
  customerHub?: string | null;
}): string | null {
  return (
    normalizeZoneName(context.zone) ??
    extractZoneFromAddress(context.facilityAddress) ??
    normalizeZoneName(context.customerHub)
  );
}

