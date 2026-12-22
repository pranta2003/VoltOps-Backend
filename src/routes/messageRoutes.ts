import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import {
  getConversationWithUser,
  getUnreadMessageCount,
  listConversations,
  listMessageContacts,
  markMessagesRead,
  sendDirectMessage,
} from "../controllers/messageController";

const router = Router();

router.use(requireAuth);

router.get("/contacts", listMessageContacts);
router.get("/conversations", listConversations);
router.get("/unread-count", getUnreadMessageCount);
router.get("/with/:userId", getConversationWithUser);
router.post("/", sendDirectMessage);
router.patch("/read/:userId", markMessagesRead);

export default router;
