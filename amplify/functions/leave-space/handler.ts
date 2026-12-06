import type { AppSyncIdentityCognito } from 'aws-lambda';
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/leave-space';
import type { Schema } from '../../data/resource';
import { syncMembers } from '../shared/syncMembers';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);
const client = generateClient<Schema>();

export const handler: Schema['leaveSpace']['functionHandler'] = async (event) => {
  const identity = event.identity as AppSyncIdentityCognito | undefined;
  if (!identity?.sub) throw new Error('Not signed in');
  const me = `${identity.sub}::${identity.username}`;

  const { data: space } = await client.models.Space.get({ id: event.arguments.spaceId });
  const members = (space?.members ?? []).filter((m): m is string => !!m);
  if (!space || !members.includes(me)) throw new Error("You're not in that family");
  const remaining = members.filter((m) => m !== me);
  if (!remaining.length) throw new Error("You're the only member, so there's no one to leave it to.");

  // Drop the leaver's email (the one they joined with) and profile.
  const email = String(event.arguments.email ?? '').toLowerCase();
  const memberEmails = (space.memberEmails ?? []).filter((e): e is string => !!e && e.toLowerCase() !== email);
  let profiles = space.profiles;
  if (email && profiles) {
    const map = (typeof profiles === 'string' ? JSON.parse(profiles) : profiles) as Record<string, unknown>;
    delete map[email];
    profiles = JSON.stringify(map);
  }

  await client.models.Space.update({ id: space.id, members: remaining, memberEmails, profiles });
  await syncMembers(client, space.id, remaining);
  return space.id;
};
