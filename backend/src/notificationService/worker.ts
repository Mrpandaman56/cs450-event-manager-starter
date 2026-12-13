import amqp, { type ChannelModel, type ConfirmChannel, type ConsumeMessage } from 'amqplib';
import { PrismaClient } from '@prisma/client';
import { setBrokerConnected } from './state.js';

const queueName = 'event-manager.notifications';
const prisma = new PrismaClient();

export type NotificationEnvelope = {
  id: string;
  type: 'invitation' | 'event_cancelled';
  recipientId: string;
  eventId: string;
  eventTitle: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseNotificationEnvelope(value: unknown): NotificationEnvelope | null {
  if (!isRecord(value)
    || typeof value.id !== 'string' || !value.id
    || (value.type !== 'invitation' && value.type !== 'event_cancelled')
    || typeof value.recipientId !== 'string' || !value.recipientId
    || typeof value.eventId !== 'string' || !value.eventId
    || typeof value.eventTitle !== 'string' || !value.eventTitle) {
    return null;
  }

  return {
    id: value.id,
    type: value.type,
    recipientId: value.recipientId,
    eventId: value.eventId,
    eventTitle: value.eventTitle
  };
}

export async function persistNotification(envelope: NotificationEnvelope) {
  const isInvitation = envelope.type === 'invitation';
  return prisma.notification.upsert({
    where: { sourceEventId: envelope.id },
    create: {
      sourceEventId: envelope.id,
      userId: envelope.recipientId,
      eventId: envelope.eventId,
      type: envelope.type,
      title: isInvitation ? 'Event invitation' : 'Event cancelled',
      message: isInvitation
        ? `You are invited to ${envelope.eventTitle}.`
        : `${envelope.eventTitle} has been cancelled.`
    },
    update: {}
  });
}

async function handleMessage(channel: ConfirmChannel, message: ConsumeMessage) {
  let decoded: unknown;
  try {
    decoded = JSON.parse(message.content.toString('utf8'));
  } catch {
    console.error('Discarding malformed notification message');
    channel.nack(message, false, false);
    return;
  }

  const envelope = parseNotificationEnvelope(decoded);
  if (!envelope) {
    console.error('Discarding invalid notification message');
    channel.nack(message, false, false);
    return;
  }

  try {
    await persistNotification(envelope);
    channel.ack(message);
  } catch (error) {
    console.error('Could not persist notification message:', error);
    channel.nack(message, false, true);
  }
}

function brokerOptions() {
  const username = process.env.RABBITMQ_USER;
  const password = process.env.RABBITMQ_PASSWORD;
  if (!username || !password) {
    throw new Error('RABBITMQ_USER and RABBITMQ_PASSWORD must be configured');
  }

  return {
    protocol: 'amqp' as const,
    hostname: process.env.RABBITMQ_HOST || 'localhost',
    port: Number(process.env.RABBITMQ_PORT || 5672),
    username,
    password
  };
}

async function publishPendingOutbox(channel: ConfirmChannel) {
  const pending = await prisma.notificationOutbox.findMany({
    where: { publishedAt: null },
    orderBy: { createdAt: 'asc' },
    take: 25
  });

  for (const entry of pending) {
    if (!isRecord(entry.payload)) {
      throw new Error(`Notification outbox item ${entry.id} has an invalid payload`);
    }
    const message = Buffer.from(JSON.stringify({
      ...entry.payload,
      id: entry.id,
      type: entry.type
    }));
    if (!channel.sendToQueue(queueName, message, {
      persistent: true,
      contentType: 'application/json',
      messageId: entry.id
    })) {
      await new Promise<void>((resolve) => channel.once('drain', resolve));
    }
    await channel.waitForConfirms();
    await prisma.notificationOutbox.update({
      where: { id: entry.id },
      data: { publishedAt: new Date() }
    });
  }
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

async function runBrokerSession() {
  const connection: ChannelModel = await amqp.connect(brokerOptions());
  let channel: ConfirmChannel | undefined;
  try {
    connection.on('error', (error) => console.error('RabbitMQ connection error:', error));
    const activeChannel = await connection.createConfirmChannel();
    channel = activeChannel;
    activeChannel.on('error', (error) => console.error('RabbitMQ channel error:', error));
    await activeChannel.assertQueue(queueName, { durable: true });
    await activeChannel.prefetch(10);
    await activeChannel.consume(queueName, (message) => {
      if (message) void handleMessage(activeChannel, message);
    });
    setBrokerConnected(true);

    let active = true;
    const closed = new Promise<void>((resolve) => {
      connection.once('close', () => {
        active = false;
        resolve();
      });
    });

    while (active) {
      try {
        await publishPendingOutbox(activeChannel);
      } catch (error) {
        console.error('Could not publish notification outbox items:', error);
      }
      await Promise.race([delay(1000), closed]);
    }
  } finally {
    setBrokerConnected(false);
    if (channel) await channel.close().catch(() => undefined);
    await connection.close().catch(() => undefined);
  }
}

export async function runNotificationWorker() {
  while (true) {
    try {
      await runBrokerSession();
      console.error('RabbitMQ connection closed; reconnecting');
    } catch (error) {
      console.error('Notification worker could not connect to RabbitMQ:', error);
    }
    setBrokerConnected(false);
    await delay(5000);
  }
}
