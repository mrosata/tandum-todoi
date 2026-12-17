import type { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../data/resource';

type Client = ReturnType<typeof generateClient<Schema>>;

/** Copies a space's member list onto all of its tasks, comments and moments (that's what grants access). */
export async function syncMembers(client: Client, spaceId: string, members: string[]): Promise<void> {
  let taskToken: string | null | undefined;
  do {
    const page = await client.models.Task.listTaskBySpaceId({ spaceId }, { limit: 500, nextToken: taskToken });
    await Promise.all(page.data.map((t) => client.models.Task.update({ id: t.id, members })));
    taskToken = page.nextToken;
  } while (taskToken);

  let commentToken: string | null | undefined;
  do {
    const page = await client.models.Comment.listCommentBySpaceId({ spaceId }, { limit: 500, nextToken: commentToken });
    await Promise.all(page.data.map((c) => client.models.Comment.update({ id: c.id, members })));
    commentToken = page.nextToken;
  } while (commentToken);

  let momentToken: string | null | undefined;
  do {
    const page = await client.models.Moment.listMomentBySpaceId({ spaceId }, { limit: 500, nextToken: momentToken });
    await Promise.all(page.data.map((m) => client.models.Moment.update({ id: m.id, members })));
    momentToken = page.nextToken;
  } while (momentToken);
}
