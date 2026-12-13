import express from 'express';
import cors from 'cors';

export const app = express();

const eventServiceUrl = process.env.EVENT_SERVICE_URL || 'http://localhost:4002';
const userServiceUrl = process.env.USER_SERVICE_URL || 'http://localhost:4003';
const calendarServiceUrl = process.env.CALENDAR_SERVICE_URL || 'http://localhost:4005';
const notificationServiceUrl = process.env.NOTIFICATION_SERVICE_URL || 'http://localhost:4004';

app.use(cors({
  origin: process.env.FRONTEND_ORIGIN || 'http://localhost:5174',
}));
app.use(express.json());

function proxyTo(serviceUrl: string): express.RequestHandler {
  return async (request, response) => {
    try {
      const url = new URL(request.originalUrl.replace(/^\/api/, ''), serviceUrl);
      const headers: Record<string, string> = {};
      if (request.headers.authorization) {
        headers.Authorization = request.headers.authorization;
      }
      if (request.is('application/json')) {
        headers['Content-Type'] = 'application/json';
      }

      const hasBody = !['GET', 'HEAD'].includes(request.method);
      const upstream = await fetch(url, {
        method: request.method,
        headers,
        body: hasBody ? JSON.stringify(request.body ?? {}) : undefined
      });

      if (upstream.status === 204) {
        response.status(204).end();
        return;
      }

      const contentType = upstream.headers.get('content-type');
      if (contentType) {
        response.setHeader('Content-Type', contentType);
      }
      response.status(upstream.status).send(await upstream.text());
    } catch (error) {
      console.error(`Could not reach microservice for ${request.originalUrl}:`, error);
      response.status(503).json({ error: 'A required service is unavailable' });
    }
  };
}

app.get('/api/health', (_request, response) => {
  response.json({ status: 'ok', app: 'event-manager-api-gateway' });
});

app.use('/api/auth', proxyTo(userServiceUrl));
app.use('/api/events', proxyTo(eventServiceUrl));
app.use('/api/invitations', proxyTo(eventServiceUrl));
app.use('/api/calendar', proxyTo(calendarServiceUrl));
app.use('/api/notifications', proxyTo(notificationServiceUrl));
