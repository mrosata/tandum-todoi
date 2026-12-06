import type { DynamoDBStreamHandler } from 'aws-lambda';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { sendNotification, type PushSubscription } from 'web-push';
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/notify';
import type { Schema } from '../../data/resource';
import { buildPayload } from './payload';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);
const client = generateClient<Schema>();

const vapidDetails = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };

interface CommentRow {
  id: string;
  spaceId: string;
  taskId: string;
  body: string;
  authorEmail?: string | null;
  mentions?: string[] | null;
  members?: string[] | null;
}

export const handler: DynamoDBStreamHandler = async (event) => {
  for (const record of event.Records) {
    // Only brand-new comments notify (not edits, deletes, or the member-list copy on join).
    if (record.eventName !== 'INSERT' || !record.dynamodb?.NewImage) continue;
    const c = unmarshall(record.dynamodb.NewImage as unknown as Parameters<typeof unmarshall>[0]) as CommentRow;
    try {
      await notifyFor(c);
    } catch (e) {
      // Never block the stream on a notification failure.
      console.error('notify failed', c.id, e);
    }
  }
};

async function notifyFor(c: CommentRow) {
  const author = (c.authorEmail ?? '').toLowerCase();
  const { data: task } = await client.models.Task.get({ id: c.taskId });
  const title = task?.title ?? null;
  const mentioned = new Set((c.mentions ?? []).map((m) => m.toLowerCase()));
  const plain = JSON.stringify(buildPayload(c, title));
  const forMention = JSON.stringify(buildPayload(c, title, true));

  const sends: Promise<void>[] = [];
  for (const owner of c.members ?? []) {
    const { data: devices } = await client.models.PushDevice.listPushDeviceByOwner({ owner });
    for (const d of devices) {
      if ((d.email ?? '').toLowerCase() === author) continue; // don't notify the writer
      const payload = mentioned.has((d.email ?? '').toLowerCase()) ? forMention : plain;
      sends.push(send(d.id, { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload));
    }
  }
  await Promise.all(sends);
  console.log(`comment ${c.id}: ${sends.length} notification(s)`);
}

async function send(id: string, sub: PushSubscription, payload: string) {
  try {
    await sendNotification(sub, payload, { TTL: 60 * 60 * 24, urgency: 'normal', vapidDetails });
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) {
      // The browser dropped this subscription (app uninstalled, permission revoked).
      await client.models.PushDevice.delete({ id });
    } else {
      console.warn('push send failed', status, (e as Error).message);
    }
  }
}
