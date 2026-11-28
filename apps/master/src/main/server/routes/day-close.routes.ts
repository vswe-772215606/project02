import { Router } from 'express';
import { dayCloseController } from '../controllers/day-close.controller';
import { requireAuth } from '../middleware/requireAuth';
import { requireRole } from '../middleware/requireRole';

export const dayCloseRouter = Router();

dayCloseRouter.use(requireAuth, requireRole(['ADMIN', 'OWNER']));

dayCloseRouter.get('/current', dayCloseController.preview);
dayCloseRouter.get('/day/:day', dayCloseController.forDay);
dayCloseRouter.post('/', dayCloseController.close);
dayCloseRouter.patch('/:id', dayCloseController.correct);
