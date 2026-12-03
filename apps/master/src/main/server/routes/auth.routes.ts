import { Router } from 'express';
import { authController } from '../controllers/auth.controller';
import { requireAuth } from '../middleware/requireAuth';
import { ipRateLimit } from '../middleware/rateLimit';

export const authRouter = Router();

// 60 a minute is far above any person and any test run; guessing is stopped by
// the per-device lock in authService.login, this only caps the bcrypt work.
authRouter.post('/login', ipRateLimit({ windowMs: 60_000, max: 60 }), authController.login);
authRouter.post('/login-pin', ipRateLimit({ windowMs: 60_000, max: 30 }), authController.loginPin);
authRouter.post('/logout', requireAuth, authController.logout);
authRouter.get('/me', requireAuth, authController.me);
