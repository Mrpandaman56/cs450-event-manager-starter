import express from 'express';
import { PrismaClient } from '@prisma/client';
import { requireAuth } from '../middleware/auth.js';
import { isBrokerConnected } from './state.js';

const app = express();
const port = Number(process.env.NOTIFICATION_SERVICE_PORT || 4004);
const prisma = new PrismaClient();

app.get('/health', async (_request, response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    if (!isBrokerConnected()) {
      response.status(503).json({
        status: 'unavailable',
        service: 'notification-service',
        database: 'connected',
        broker: 'disconnected'
      });
      return;
    }

    response.json({
      status: 'ok',
      service: 'notification-service',
      database: 'connected',
      broker: 'connected'
    });
  } catch (error) {
    console.error('Notification service health check failed:', error);
    response.status(503).json({
      status: 'unavailable',
      service: 'notification-service',
      database: 'disconnected',
      broker: isBrokerConnected() ? 'connected' : 'disconnected'
    });
  }
});

app.use(requireAuth);

app.get('/notifications', async (request, response) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: { userId: request.userId },
      orderBy: { createdAt: 'desc' },
      take: 50
    });
    response.json(notifications);
  } catch (error) {
    console.error('Could not load notifications:', error);
    response.status(503).json({ error: 'Could not load your notifications right now' });
  }
});

app.patch('/notifications/:notificationId/read', async (request, response) => {
  try {
    const notificationId = request.params.notificationId;
    const result = await prisma.notification.updateMany({
      where: { id: notificationId, userId: request.userId, readAt: null },
      data: { readAt: new Date() }
    });
    if (!result.count) {
      response.status(404).json({ error: 'Notification not found' });
      return;
    }

    response.status(204).end();
  } catch (error) {
    console.error('Could not mark notification as read:', error);
    response.status(503).json({ error: 'Could not update your notification right now' });
  }
});

export { app, port };
