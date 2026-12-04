import { Router } from "express";
import { register, login, googleAuth, getMe } from "../controllers/authController";
import { requireAuth } from "../middleware/auth";

const router = Router();

router.post("/register", register);
router.post("/login", login);
router.post("/google", googleAuth);
router.get("/me", requireAuth, getMe); // protected: must send a valid token

export default router;
