import type { AppSyncIdentityCognito } from 'aws-lambda';
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/join-space';
import type { Schema } from '../../data/resource';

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

  // Copy the new member list onto every task in the space.
  let nextToken: string | null | undefined;
  do {
    const page = await client.models.Task.listTaskBySpaceId(
      { spaceId: space.id },
      { limit: 500, nextToken },
    );
    await Promise.all(
      page.data.map((t) => client.models.Task.update({ id: t.id, members: [...members] })),
    );
    nextToken = page.nextToken;
  } while (nextToken);

  // Same for comments, so the new member sees the conversation history.
  let commentToken: string | null | undefined;
  do {
    const page = await client.models.Comment.listCommentBySpaceId(
      { spaceId: space.id },
      { limit: 500, nextToken: commentToken },
    );
    await Promise.all(
      page.data.map((c) => client.models.Comment.update({ id: c.id, members: [...members] })),
    );
    commentToken = page.nextToken;
  } while (nextToken);

  return space.id;
};
