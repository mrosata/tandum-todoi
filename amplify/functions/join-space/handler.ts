import type { AppSyncIdentityCognito } from 'aws-lambda';
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/join-space';
import type { Schema } from '../../data/resource';
import { syncMembers } from '../shared/syncMembers';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);
const client = generateClient<Schema>();

export const handler: Schema['joinSpace']['functionHandler'] = async (event) => {
  const identity = event.identity as AppSyncIdentityCognito | undefined;
  if (!identity?.sub) throw new Error('Not signed in');
  const me = `${identity.sub}::${identity.username}`;
  const email = (event.arguments.email ?? '').trim().toLowerCase();
  const code = event.arguments.code.trim().toUpperCase();
  if (code.length < 6) throw new Error('Invalid invite code');

  const { data: spaces } = await client.models.Space.listSpaceByInviteCode({ inviteCode: code });
  const space = spaces[0];
  if (!space) throw new Error('No space has that invite code');

  const members = new Set((space.members ?? []).filter((m): m is string => !!m));
  if (members.has(me)) return space.id;
  members.add(me);
  const emails = new Set((space.memberEmails ?? []).filter((m): m is string => !!m));
  if (email) emails.add(email);

  await client.models.Space.update({
    id: space.id,
    members: [...members],
    memberEmails: [...emails],
  });

  await syncMembers(client, space.id, [...members]);

  return space.id;
};
