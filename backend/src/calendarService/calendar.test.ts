import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import request from 'supertest';
import { createAuthToken } from '../middleware/auth.js';
import { app } from './app.js';

const mocks = vi.hoisted(() => ({
  eventFindMany: vi.fn(),
  queryRaw: vi.fn()
}));

vi.mock('@prisma/client', () => ({
  PrismaClient: class {
    event = { findMany: mocks.eventFindMany };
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
  mocks.eventFindMany.mockResolvedValue([]);
});

function authHeader(userId: string) {
  return `Bearer ${createAuthToken(userId).token}`;
}

describe('calendar service', () => {
  test('requires a valid JWT before reading calendar events', async () => {
    const response = await request(app).get('/calendar');

    expect(response.status).toBe(401);
    expect(mocks.eventFindMany).not.toHaveBeenCalled();
  });

  test('returns only events owned, attended, or invited to the authenticated user', async () => {
    mocks.eventFindMany.mockResolvedValue([{
      id: 'event-1',
      title: 'Garden cleanup',
      description: null,
      date: new Date('2026-12-10T00:00:00.000Z'),
      location: 'Community garden',
      cancelledAt: null
    }]);

    const response = await request(app)
      .get('/calendar')
      .set('Authorization', authHeader('user-123'));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([{
      id: 'event-1',
      title: 'Garden cleanup',
      description: null,
      date: '2026-12-10',
      location: 'Community garden',
      cancelledAt: null
    }]);
    expect(mocks.eventFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        OR: [
          { createdById: 'user-123' },
          { registrations: { some: { userId: 'user-123', status: 'attending' } } },
          { invitations: { some: { recipientId: 'user-123', status: { in: ['pending', 'accepted'] } } } }
        ]
      }
    }));
  });

  test('exports escaped all-day events as a downloadable iCalendar file', async () => {
    mocks.eventFindMany.mockResolvedValue([{
      id: 'event-1',
      title: 'Planning, session',
      description: 'Bring notes',
      date: new Date('2026-12-10T00:00:00.000Z'),
      location: 'Room 2',
      cancelledAt: new Date('2026-12-01T00:00:00.000Z')
    }]);

    const response = await request(app)
      .get('/calendar/export.ics')
      .set('Authorization', authHeader('user-123'));

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/calendar');
    expect(response.headers['content-disposition']).toContain('my-events.ics');
    expect(response.text).toContain('DTSTART;VALUE=DATE:20261210');
    expect(response.text).toContain('DTEND;VALUE=DATE:20261211');
    expect(response.text).toContain('SUMMARY:Planning\\, session');
    expect(response.text).toContain('STATUS:CANCELLED');
  });
});
