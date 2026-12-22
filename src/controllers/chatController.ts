import { Request, Response } from "express";
import { z } from "zod";
import { runChatAgent } from "../services/ai/cacheRouter";
import { normalizeRole } from "../services/ai/rbac";
import { getChatMetrics } from "../services/ai/observability";

const chatRequestSchema = z.object({
  message: z.string().min(1, "Message is required").max(2000),
  language: z.enum(["en", "bn"]).optional(),
  lang: z.enum(["en", "bn"]).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(2000),
      })
    )
    .max(50)
    .optional(),
});

export async function handleChat(req: Request, res: Response) {
  const parsed = chatRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid chat request payload.",
      details: parsed.error.flatten().fieldErrors,
    });
  }

  const role = normalizeRole(req.user?.role);
  const userId = req.user?.userId;
  const language = parsed.data.language ?? parsed.data.lang ?? "en";
  const history = parsed.data.history?.slice(-10);

  const result = await runChatAgent({
    message: parsed.data.message,
    language,
    history,
    userId,
    role,
  });

  return res.status(200).json(result);
}

export function handleChatMetrics(req: Request, res: Response) {
  const role = normalizeRole(req.user?.role);
  if (role !== "ADMIN") {
    return res.status(403).json({ error: "Forbidden: ADMIN role required." });
  }
  return res.status(200).json(getChatMetrics());
}
