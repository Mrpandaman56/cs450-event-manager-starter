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
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn()
  };
  const invitation = {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    createMany: vi.fn(),
    createManyAndReturn: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn()
  };
  const notificationOutbox = { createMany: vi.fn() };
  const transaction = {
    event,
    registration,
    invitation,
    notificationOutbox
  };
  const user = { findMany: vi.fn() };
  const prisma = {
    event,
    registration,
    invitation,
    notificationOutbox,
    user,
    $transaction: vi.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction))
  };
  return { event, registration, invitation, notificationOutbox, transaction, user, prisma };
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
    title: 'Event',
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
  mocks.registration.findMany.mockResolvedValue([]);
  mocks.registration.create.mockImplementation(async ({ data }: {
    data: { eventId: string; userId: string; status: string };
  }) => ({ id: 'registration-1', ...data }));
  mocks.invitation.findFirst.mockResolvedValue(null);
  mocks.invitation.findMany.mockResolvedValue([]);
  mocks.invitation.createMany.mockResolvedValue({ count: 1 });
  mocks.invitation.createManyAndReturn.mockResolvedValue([]);
  mocks.invitation.updateMany.mockResolvedValue({ count: 0 });
  mocks.invitation.update.mockResolvedValue({});
  mocks.notificationOutbox.createMany.mockResolvedValue({ count: 1 });
});

describe('event resource authorization', () => {
  test('the health check reports database availability without changing event data', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'ok',
      service: 'event-service',
      database: 'connected'
    });
    expect(mocks.event.findMany).not.toHaveBeenCalled();
  });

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
    mocks.invitation.createManyAndReturn.mockResolvedValue([{ recipientId: 'recipient-1' }]);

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
    expect(mocks.invitation.createManyAndReturn).toHaveBeenCalledWith({
      data: [{ eventId: 'event-1', senderId: 'creator-1', recipientId: 'recipient-1' }],
      skipDuplicates: true,
      select: { recipientId: true }
    });
    expect(mocks.notificationOutbox.createMany).toHaveBeenCalledWith({
      data: [{
        type: 'invitation',
        payload: {
          recipientId: 'recipient-1',
          eventId: 'event-1',
          eventTitle: 'Event'
        }
      }]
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

describe('event cancellation', () => {
  test('only the event creator can cancel an event', async () => {
    const response = await request(app)
      .post('/events/event-1/cancel')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      message: 'Event cancelled successfully'
    });

    expect(mocks.event.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'event-1',
        createdById: 'creator-1',
        cancelledAt: null
      },
      data: {
        cancelledAt: expect.any(Date),
        remainingSpots: 0
      }
    });
    expect(mocks.notificationOutbox.createMany).not.toHaveBeenCalled();
  });

  test('another user cannot cancel an event', async () => {
    const response = await request(app)
      .post('/events/event-1/cancel')
      .set('Authorization', authHeader('other-user'));

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      error: 'Only the organizer can cancel this event'
    });
    expect(mocks.event.updateMany).not.toHaveBeenCalled();
  });

  test('an already cancelled event cannot be cancelled again', async () => {
    mocks.event.findUnique.mockResolvedValue({
      id: 'event-1',
      createdById: 'creator-1',
      date: new Date('2099-01-01T00:00:00.000Z'),
      cancelledAt: new Date('2026-12-08T00:00:00.000Z')
    });

    const response = await request(app)
      .post('/events/event-1/cancel')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: 'This event is already cancelled'
    });
    expect(mocks.event.updateMany).not.toHaveBeenCalled();
  });

  test('the creator can cancel a past event', async () => {
    mocks.event.findUnique.mockResolvedValue({
      id: 'event-1',
      createdById: 'creator-1',
      date: new Date('2020-01-01T00:00:00.000Z'),
      cancelledAt: null
    });

    const response = await request(app)
      .post('/events/event-1/cancel')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      message: 'Event cancelled successfully'
    });
    expect(mocks.event.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'event-1',
        createdById: 'creator-1',
        cancelledAt: null
      },
      data: {
        cancelledAt: expect.any(Date),
        remainingSpots: 0
      }
    });
    expect(mocks.notificationOutbox.createMany).not.toHaveBeenCalled();
  });

  test('event cancellation creates deduplicated notices for attendees and invitees', async () => {
    mocks.registration.findMany.mockResolvedValue([
      { userId: 'attendee-1' },
      { userId: 'shared-recipient' }
    ]);
    mocks.invitation.findMany.mockResolvedValue([
      { recipientId: 'shared-recipient' },
      { recipientId: 'invitee-1' },
      { recipientId: 'creator-1' }
    ]);

    const response = await request(app)
      .post('/events/event-1/cancel')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(200);
    expect(mocks.notificationOutbox.createMany).toHaveBeenCalledWith({
      data: [
        {
          type: 'event_cancelled',
          payload: { recipientId: 'attendee-1', eventId: 'event-1', eventTitle: 'Event' }
        },
        {
          type: 'event_cancelled',
          payload: { recipientId: 'shared-recipient', eventId: 'event-1', eventTitle: 'Event' }
        },
        {
          type: 'event_cancelled',
          payload: { recipientId: 'invitee-1', eventId: 'event-1', eventTitle: 'Event' }
        }
      ]
    });
  });

  test('nonexistent events cannot be cancelled', async () => {
    mocks.event.findUnique.mockResolvedValue(null);

    const response = await request(app)
      .post('/events/event-1/cancel')
      .set('Authorization', authHeader('creator-1'));

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: 'Event not found'
    });
    expect(mocks.event.updateMany).not.toHaveBeenCalled();
    expect(mocks.notificationOutbox.createMany).not.toHaveBeenCalled();
  });

  test('cancelled events reject new registrations', async () => {
    mocks.event.findUnique.mockResolvedValue({
      id: 'event-1',
      date: new Date('2099-01-01T00:00:00.000Z'),
      createdById: 'creator-1',
      capacity: 10,
      remainingSpots: 0,
      cancelledAt: new Date('2026-12-08T00:00:00.000Z')
    });

    const response = await request(app)
      .post('/events/event-1/registrations')
      .set('Authorization', authHeader('guest-1'))
      .send({ status: 'attending' });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: 'This event has been cancelled'
    });
    expect(mocks.registration.create).not.toHaveBeenCalled();
  });

test('cancelled events cannot be edited', async () => {
  mocks.event.findUnique.mockResolvedValue({
    id: 'event-1',
    createdById: 'creator-1',
    date: new Date('2099-01-01T00:00:00.000Z'),
    cancelledAt: new Date('2026-12-08T00:00:00.000Z')
  });

  const response = await request(app)
    .patch('/events/event-1')
    .set('Authorization', authHeader('creator-1'))
    .send({ title: 'Updated title' });

  expect(response.status).toBe(409);
  expect(response.body).toEqual({
    error: 'Cannot edit a cancelled event'
  });
  expect(mocks.event.update).not.toHaveBeenCalled();
});

test('cancelled events cannot receive invitations', async () => {
  mocks.event.findUnique.mockResolvedValue({
    id: 'event-1',
    createdById: 'creator-1',
    date: new Date('2099-01-01T00:00:00.000Z'),
    cancelledAt: new Date('2026-12-08T00:00:00.000Z')
  });

  const response = await request(app)
    .post('/events/event-1/invitations')
    .set('Authorization', authHeader('creator-1'))
    .send({ emails: ['guest@example.test'] });

  expect(response.status).toBe(409);
  expect(response.body).toEqual({
    error: 'Cannot invite guests to a cancelled event'
  });
  expect(mocks.invitation.createManyAndReturn).not.toHaveBeenCalled();
  expect(mocks.notificationOutbox.createMany).not.toHaveBeenCalled();
});

});
