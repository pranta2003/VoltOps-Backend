import { z } from "zod";

export const CANONICAL_TRADES = [
  "Electrical and power systems",
  "AC, HVAC, and cooling",
  "CCTV and security",
  "Internet, networking, and hardware",
  "IT and software support",
  "Plumbing and water systems",
  "Facility maintenance",
] as const;

export type CanonicalTrade = (typeof CANONICAL_TRADES)[number];

export const canonicalTradeSchema = z.enum(CANONICAL_TRADES);
