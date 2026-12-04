const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:5173",
  "https://voltops-frontend.vercel.app",
];

/**
 * Parses `process.env.FRONTEND_URL` as a comma-separated list of allowed origins,
 * falling back to local dev + production Vercel frontend defaults.
 */
export function getAllowedOrigins(): string[] {
  const raw = process.env.FRONTEND_URL;
  if (!raw || raw.trim().length === 0) {
    return DEFAULT_ALLOWED_ORIGINS;
  }

  const parsed = raw
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  return parsed.length > 0 ? parsed : DEFAULT_ALLOWED_ORIGINS;
}
