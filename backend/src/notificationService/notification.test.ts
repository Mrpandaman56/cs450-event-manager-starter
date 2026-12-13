import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import request from 'supertest';
import { createAuthToken } from '../middleware/auth.js';
import { app } from './app.js';
import { parseNotificationEnvelope, persistNotification } from './worker.js';

const mocks = vi.hoisted(() => ({
  notificationFindMany: vi.fn(),
  notificationUpdateMany: vi.fn(),
  notificationUpsert: vi.fn(),
  queryRaw: vi.fn()
}));

vi.mock('@prisma/client', () => ({
  PrismaClient: class {
    notification = {
      findMany: mocks.notificationFindMany,
      updateMany: mocks.notificationUpdateMany,
      upsert: mocks.notificationUpsert
    };
    notificationOutbox = { findMany: vi.fn(), update: vi.fn() };
    $queryRaw = mocks.queryRaw;
  }
}));

const originalJwtSecret = process.env.JWT_SECRET;
process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';

afterAll(() => {
  if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalJwtSecret;
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.notificationFindMany.mockResolvedValue([]);
  mocks.notificationUpdateMany.mockResolvedValue({ count: 1 });
});

function authHeader(userId: string) {
  return `Bearer ${createAuthToken(userId).token}`;
}

describe('notification service', () => {
  test('reports broker disconnection as unavailable while keeping health public', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      status: 'unavailable',
      service: 'notification-service',
      database: 'connected',
      broker: 'disconnected'
    });
  });

  test('requires authentication before reading notification records', async () => {
    const response = await request(app).get('/notifications');

    expect(response.status).toBe(401);
    expect(mocks.notificationFindMany).not.toHaveBeenCalled();
  });

  test('lists notifications for only the authenticated user', async () => {
    await request(app)
      .get('/notifications')
      .set('Authorization', authHeader('user-123'));

    expect(mocks.notificationFindMany).toHaveBeenCalledWith({
      where: { userId: 'user-123' },
      orderBy: { createdAt: 'desc' },
      take: 50
    });
  });

  test('marks a notification read only when it belongs to the authenticated user', async () => {
    const response = await request(app)
      .patch('/notifications/notification-1/read')
      .set('Authorization', authHeader('user-123'));

    expect(response.status).toBe(204);
    expect(mocks.notificationUpdateMany).toHaveBeenCalledWith({
      where: { id: 'notification-1', userId: 'user-123', readAt: null },
      data: { readAt: expect.any(Date) }
    });
  });

  test('rejects malformed notification messages and persists valid deliveries idempotently', async () => {
    expect(parseNotificationEnvelope({ id: 'bad' })).toBeNull();
    const envelope = parseNotificationEnvelope({
      id: 'outbox-1',
      type: 'invitation',
      recipientId: 'user-123',
      eventId: 'event-1',
      eventTitle: 'Garden cleanup'
    });

    expect(envelope).not.toBeNull();
    await persistNotification(envelope!);
    expect(mocks.notificationUpsert).toHaveBeenCalledWith({
      where: { sourceEventId: 'outbox-1' },
      create: {
        sourceEventId: 'outbox-1',
        userId: 'user-123',
        eventId: 'event-1',
        type: 'invitation',
        title: 'Event invitation',
        message: 'You are invited to Garden cleanup.'
      },
      update: {}
    });
  });
});
