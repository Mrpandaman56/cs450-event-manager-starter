import express from 'express';
import { PrismaClient } from '@prisma/client';
import { requireAuth } from '../middleware/auth.js';

const app = express();
const port = Number(process.env.CALENDAR_SERVICE_PORT || 4005);
const prisma = new PrismaClient();

app.get('/health', async (_request, response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    response.json({ status: 'ok', service: 'calendar-service', database: 'connected' });
  } catch (error) {
    console.error('Calendar service health check failed:', error);
    response.status(503).json({ status: 'unavailable', service: 'calendar-service', database: 'disconnected' });
  }
});

app.use(requireAuth);

async function loadCalendarEvents(userId: string) {
  return prisma.event.findMany({
    where: {
      OR: [
        { createdById: userId },
        { registrations: { some: { userId, status: 'attending' } } },
        { invitations: { some: { recipientId: userId, status: { in: ['pending', 'accepted'] } } } }
      ]
    },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      title: true,
      description: true,
      date: true,
      location: true,
      cancelledAt: true
    }
  });
}

app.get('/calendar', async (request, response) => {
  try {
    const events = await loadCalendarEvents(request.userId!);
    response.json(events.map((event) => ({
      ...event,
      date: event.date.toISOString().slice(0, 10),
      cancelledAt: event.cancelledAt?.toISOString() ?? null
    })));
  } catch (error) {
    console.error('Could not load calendar events:', error);
    response.status(503).json({ error: 'Could not load your calendar right now' });
  }
});

function escapeIcalendarText(value: string) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/([,;])/g, '\\$1');
}

function foldIcalendarLine(line: string) {
  const lines: string[] = [];
  let current = '';
  let byteLength = 0;

  for (const character of line) {
    const characterBytes = Buffer.byteLength(character, 'utf8');
    if (byteLength + characterBytes > 75) {
      lines.push(current);
      current = ' ';
      byteLength = 1;
    }
    current += character;
    byteLength += characterBytes;
  }

  lines.push(current);
  return lines.join('\r\n');
}

function toIcalendar(events: Awaited<ReturnType<typeof loadCalendarEvents>>) {
  const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Event Manager//Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH'
  ];

  for (const event of events) {
    const startDate = event.date.toISOString().slice(0, 10).replace(/-/g, '');
    const end = new Date(event.date);
    end.setUTCDate(end.getUTCDate() + 1);
    const endDate = end.toISOString().slice(0, 10).replace(/-/g, '');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.id}@event-manager`,
      `DTSTAMP:${timestamp}Z`,
      `DTSTART;VALUE=DATE:${startDate}`,
      `DTEND;VALUE=DATE:${endDate}`,
      `SUMMARY:${escapeIcalendarText(event.title)}`,
      `LOCATION:${escapeIcalendarText(event.location)}`,
      ...(event.description ? [`DESCRIPTION:${escapeIcalendarText(event.description)}`] : []),
      `STATUS:${event.cancelledAt ? 'CANCELLED' : 'CONFIRMED'}`,
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');
  return `${lines.map(foldIcalendarLine).join('\r\n')}\r\n`;
}

app.get('/calendar/export.ics', async (request, response) => {
  try {
    const events = await loadCalendarEvents(request.userId!);
    response
      .type('text/calendar')
      .set('Content-Disposition', 'attachment; filename="my-events.ics"')
      .send(toIcalendar(events));
  } catch (error) {
    console.error('Could not export calendar events:', error);
    response.status(503).json({ error: 'Could not export your calendar right now' });
  }
});

export { app, port };
