import { Router, Request, Response, NextFunction } from "express";
import { handleChat, handleChatMetrics } from "../controllers/chatController";
import { requireAuth } from "../middleware/auth";
import { verifyToken } from "../utils/jwt";

function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];
    try {
      req.user = verifyToken(token);
    } catch {
      // Invalid/expired token falls back to GUEST for public chat
    }
  }
  next();
}

const router = Router();

router.post("/", optionalAuth, handleChat);
router.get("/metrics", requireAuth, handleChatMetrics);

export default router;
