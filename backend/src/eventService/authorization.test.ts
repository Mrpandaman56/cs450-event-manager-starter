import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import request from 'supertest';
import { createAuthToken } from '../middleware/auth.js';
import { app } from './app.js';

const mocks = vi.hoisted(() => {
  const event = {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    updateMany: vi.fn(),
    update: vi.fn()
  };
  const registration = {
    findUnique: vi.fn(),
    create: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn()
  };
  const invitation = {
    findFirst: vi.fn(),
    createMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn()
  };
  const transaction = {
    event,
    registration,
    invitation
  };
  const user = { findMany: vi.fn() };
  const prisma = {
    event,
    registration,
    invitation,
    user,
    $transaction: vi.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction))
  };
  return { event, registration, invitation, transaction, user, prisma };
});

vi.mock('@prisma/client', () => ({
  Prisma: {
    PrismaClientKnownRequestError: class extends Error {
      code = '';
    },
    TransactionIsolationLevel: { Serializable: 'Serializable' }
  },
  PrismaClient: class {
    event = mocks.event;
    registration = mocks.registration;
    invitation = mocks.invitation;
    user = mocks.user;
    $transaction = mocks.prisma.$transaction;
    $queryRaw = vi.fn();
  }
}));

const originalJwtSecret = process.env.JWT_SECRET;
process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';

afterAll(() => {
  if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalJwtSecret;
});

function authHeader(userId: string) {
  return `Bearer ${createAuthToken(userId).token}`;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.event.findMany.mockResolvedValue([]);
  mocks.event.findUnique.mockResolvedValue({
    id: 'event-1',
    date: new Date('2099-01-01T00:00:00.000Z'),
    inviteOnly: false,
    createdById: 'creator-1',
    capacity: 10,
    remainingSpots: 10
  });
  mocks.event.findUniqueOrThrow.mockResolvedValue({
    id: 'event-1',
    date: new Date('2099-01-01T00:00:00.000Z'),
    priceCents: 0,
    registrations: [],
    _count: { registrations: 0 },
    creator: { id: 'creator-1', name: 'Creator' },
    inviteOnly: false,
    remainingSpots: 10
  });
  mocks.event.updateMany.mockResolvedValue({ count: 1 });
  mocks.event.update.mockResolvedValue({ id: 'event-1' });
  mocks.registration.findUnique.mockResolvedValue(null);
  mocks.registration.count.mockResolvedValue(0);
  mocks.registration.create.mockImplementation(async ({ data }: {
    data: { eventId: string; userId: string; status: string };
  }) => ({ id: 'registration-1', ...data }));
  mocks.invitation.findFirst.mockResolvedValue(null);
  mocks.invitation.createMany.mockResolvedValue({ count: 1 });
  mocks.invitation.updateMany.mockResolvedValue({ count: 0 });
  mocks.invitation.update.mockResolvedValue({});
});

describe('event resource authorization', () => {
  test('only the creator can view event attendance', async () => {
    const eventWithAttendance = {
      id: 'event-1',
      createdById: 'creator-1',
      capacity: 10,
      remainingSpots: 9,
      registrations: [{ status: 'attending', user: { id: 'guest-1', name: 'Guest', email: 'guest@example.test' } }],
      invitations: []
    };
    mocks.event.findUnique.mockResolvedValue(eventWithAttendance);

    const creatorResponse = await request(app)
      .get('/events/event-1/attendance')
      .set('Authorization', authHeader('creator-1'));
    const otherUserResponse = await request(app)
      .get('/events/event-1/attendance')
      .set('Authorization', authHeader('other-user'));

    expect(creatorResponse.status).toBe(200);
    expect(creatorResponse.body).toMatchObject({
      attendingCount: 1,
      statusCounts: { invited: 0, attending: 1, declined: 0 },
      guests: [{ id: 'guest-1', name: 'Guest', status: 'attending' }]
    });
    expect(otherUserResponse.status).toBe(403);
    expect(otherUserResponse.body).toEqual({ error: 'Only the event creator can view the guest list' });
  });

  test('attendance includes grouped invitation and registration statuses', async () => {
    mocks.event.findUnique.mockResolvedValue({
      id: 'event-1',
      createdById: 'creator-1',
      capacity: 10,
      remainingSpots: 9,
      registrations: [
        { status: 'attending', user: { id: 'accepted-guest', name: 'Accepted Guest', email: 'accepted@example.test' } },
        { status: 'declined', user: { id: 'declined-guest', name: 'Declined Guest', email: 'declined@example.test' } }
      ],
      invitations: [
        { status: 'pending', recipient: { id: 'invited-guest', name: 'Invited Guest', email: 'invited@example.test' } },
        { status: 'accepted', recipient: { id: 'accepted-guest', name: 'Accepted Guest', email: 'accepted@example.test' } },
        { status: 'declined', recipient: { id: 'declined-guest', name: 'Declined Guest', email: 'declined@example.test' } },
        { status: 'accepted', recipient: { id: 'orphaned-guest', name: 'Orphaned Guest', email: 'orphaned@example.test' } }
      ]
    });

    const response = await request(app)
      .get('/events/event-1/attendance')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(200);
    expect(response.body.attendingCount).toBe(1);
    expect(response.body.statusCounts).toEqual({ invited: 1, attending: 1, declined: 1 });
    expect(response.body.guests).toHaveLength(3);
  });

  test('empty attendance returns explicit zero counts and an empty guest list', async () => {
    mocks.event.findUnique.mockResolvedValue({
      id: 'event-1',
      createdById: 'creator-1',
      capacity: 10,
      remainingSpots: 10,
      registrations: [],
      invitations: []
    });

    const response = await request(app)
      .get('/events/event-1/attendance')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      attendingCount: 0,
      statusCounts: { invited: 0, attending: 0, declined: 0 },
      guests: []
    });
  });

  test('only the creator can edit an event', async () => {
    const nonCreator = await request(app)
      .patch('/events/event-1')
      .set('Authorization', authHeader('other-user'))
      .send({ title: 'Updated title' });
    const creator = await request(app)
      .patch('/events/event-1')
      .set('Authorization', authHeader('creator-1'))
      .send({ title: 'Updated title' });

    expect(nonCreator.status).toBe(403);
    expect(creator.status).toBe(200);
  });

  test('only the creator can manage invitations', async () => {
    mocks.user.findMany.mockResolvedValue([{ id: 'recipient-1', email: 'guest@example.test' }]);

    const nonCreator = await request(app)
      .post('/events/event-1/invitations')
      .set('Authorization', authHeader('other-user'))
      .send({ emails: ['guest@example.test'] });
    const creator = await request(app)
      .post('/events/event-1/invitations')
      .set('Authorization', authHeader('creator-1'))
      .send({ emails: ['guest@example.test'] });

    expect(nonCreator.status).toBe(403);
    expect(creator.status).toBe(201);
    expect(mocks.invitation.createMany).toHaveBeenCalledWith({
      data: [{ eventId: 'event-1', senderId: 'creator-1', recipientId: 'recipient-1' }],
      skipDuplicates: true
    });
  });

  test('registration identity comes from the JWT subject, not a supplied userId', async () => {
    const response = await request(app)
      .post('/events/event-1/registrations')
      .set('Authorization', authHeader('authenticated-user'))
      .send({ status: 'attending' });

    expect(response.status).toBe(201);
    expect(mocks.registration.findUnique).toHaveBeenCalledWith({
      where: { eventId_userId: { eventId: 'event-1', userId: 'authenticated-user' } }
    });
    expect(mocks.registration.create).toHaveBeenCalledWith({
      data: { eventId: 'event-1', userId: 'authenticated-user', status: 'attending' }
    });

    const attemptedOverride = await request(app)
      .post('/events/event-1/registrations')
      .set('Authorization', authHeader('authenticated-user'))
      .send({ status: 'attending', userId: 'different-user' });

    expect(attemptedOverride.status).toBe(400);
    expect(mocks.registration.create).toHaveBeenCalledTimes(1);
  });

  test('invitation actions are limited to the intended recipient', async () => {
    mocks.invitation.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    const nonRecipient = await request(app)
      .post('/invitations/invitation-1/decline')
      .set('Authorization', authHeader('other-user'));
    const recipient = await request(app)
      .post('/invitations/invitation-1/decline')
      .set('Authorization', authHeader('recipient-1'));

    expect(nonRecipient.status).toBe(404);
    expect(recipient.status).toBe(204);
    expect(mocks.invitation.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'invitation-1', recipientId: 'other-user', status: 'pending' },
      data: { status: 'declined' }
    });
    expect(mocks.invitation.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'invitation-1', recipientId: 'recipient-1', status: 'pending' },
      data: { status: 'declined' }
    });
  });
});

describe('event date range filtering', () => {
  test('includes both start and end dates', async () => {
    const response = await request(app)
      .get('/events?scope=active&startDate=2099-01-10&endDate=2099-01-20')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(200);

    expect(mocks.event.findMany).toHaveBeenLastCalledWith(
  expect.objectContaining({
        where: expect.objectContaining({
          date: {
            gte: new Date('2099-01-10T00:00:00.000Z'),
            lt: new Date('2099-01-21T00:00:00.000Z')
          }
        })
      })
    );
  });

  test('returns an error when start date is after end date', async () => {
    const response = await request(app)
      .get('/events?scope=active&startDate=2099-01-20&endDate=2099-01-10')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'Start date cannot be after end date'
    });
    expect(mocks.event.findMany).toHaveBeenCalledTimes(1);
  });

  test('rejects invalid date formats', async () => {
    const response = await request(app)
      .get('/events?scope=active&startDate=2099-02-30&endDate=2099-03-10')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'Invalid date format. Use YYYY-MM-DD'
    });
    expect(mocks.event.findMany).toHaveBeenCalledTimes(1);
  });

  test('continues to exclude past events', async () => {
    const response = await request(app)
      .get('/events?scope=active&startDate=2020-01-01&endDate=2099-12-31')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(200);

    const calls = mocks.event.findMany.mock.calls;
const options = calls[calls.length - 1][0];
    expect(options.where.date.gte.getTime()).toBeGreaterThanOrEqual(
      new Date('2026-12-08T00:00:00.000Z').getTime()
    );
    expect(options.where.date.lt).toEqual(
      new Date('2100-01-01T00:00:00.000Z')
    );
  });

  test('leaves My Events filtering unchanged', async () => {
    const response = await request(app)
      .get('/events?scope=mine')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(200);

    expect(mocks.event.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdById: 'creator-1'
        })
      })
    );
  });

  test('accepts a date range with no matching events', async () => {
    mocks.event.findMany.mockResolvedValue([]);

    const response = await request(app)
      .get('/events?scope=active&startDate=2099-06-01&endDate=2099-06-02')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });
});
