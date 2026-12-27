import { Request, Response, NextFunction } from "express";
import { extractClientIp } from "./rateLimit";

declare global {
  namespace Express {
    interface Request {
      clientIp?: string;
    }
  }
}

/**
 * Cloudflare readiness middleware:
 * - Attaches req.clientIp from CF-Connecting-IP -> X-Forwarded-For -> req.ip
 * - Sets Cache-Control: no-store on /api/* responses (except public docs)
 * - Allows short public caching on GET / and GET /api/docs.json
 */
export function cloudflareMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  req.clientIp = extractClientIp(req);

  if (
    req.method === "GET" &&
    (req.path === "/" ||
      req.path === "/api/docs.json" ||
      req.path === "/api/pricing/catalog" ||
      req.path === "/api/pricing/price-book")
  ) {
    res.setHeader("Cache-Control", "public, max-age=60, s-maxage=300");
  } else if (req.path.startsWith("/api")) {
    res.setHeader("Cache-Control", "no-store");
  }

  next();
}
