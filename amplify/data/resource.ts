import { a, defineData, type ClientSchema } from '@aws-amplify/backend';
import { aiFn } from '../functions/ai/resource';
import { joinSpace } from '../functions/join-space/resource';
import { notify } from '../functions/notify/resource';
import { leaveSpace } from '../functions/leave-space/resource';

/**
 * Sharing model: a Space (e.g. "Home") has a list of members. Every Task carries a copy of
 * its space's member list (as does every Comment), so anyone in the space can read and edit it. Owner strings use
 * Amplify's default identity format: "<sub>::<username>".
 */
const schema = a
  .schema({
    Space: a
      .model({
        name: a.string().required(),
        inviteCode: a.string(),
        members: a.string().array(),
        memberEmails: a.string().array(),
        // { "<email>": { "name": "Jess" } } so members show by name rather than email.
        profiles: a.json(),
      })
      .secondaryIndexes((index) => [index('inviteCode')])
      .authorization((allow) => [allow.ownersDefinedIn('members')]),

    Task: a
      .model({
        spaceId: a.id().required(),
        parentId: a.id(),
        title: a.string().required(),
        notes: a.string(), // rich text (HTML from the notes editor)
        tags: a.string().array(), // lowercase, no leading #
        done: a.boolean(),
        doneAt: a.datetime(),
        priority: a.integer(), // 1 high, 2 medium (default), 3 low, 4 very low
        due: a.date(),
        durationMin: a.integer(),
        assignee: a.string(), // member email, or empty for anyone
        scheduledStart: a.datetime(),
        scheduledEnd: a.datetime(),
        calendarEventId: a.string(),
        aiScore: a.float(),
        aiReason: a.string(),
        members: a.string().array(),
      })
      .secondaryIndexes((index) => [index('spaceId')])
      .authorization((allow) => [allow.ownersDefinedIn('members')]),

    /** A comment on a task. Every member of the space sees it in the task and in the Feed. */
    Comment: a
      .model({
        spaceId: a.id().required(),
        taskId: a.id().required(),
        body: a.string().required(),
        authorEmail: a.string(),
        mentions: a.string().array(), // emails of @mentioned members
        members: a.string().array(),
      })
      .secondaryIndexes((index) => [index('spaceId'), index('taskId')])
      .authorization((allow) => [allow.ownersDefinedIn('members')]),

    /** A browser or installed app that wants push notifications. Only its owner can see it. */
    PushDevice: a
      .model({
        // Set automatically to the signed-in user ("<sub>::<username>") and can't be changed.
        owner: a.string().authorization((allow) => [allow.owner().to(['read', 'delete'])]),
        endpoint: a.string().required(),
        p256dh: a.string().required(),
        auth: a.string().required(),
        email: a.string(),
        label: a.string(), // e.g. "iPhone", shown in Settings
      })
      .secondaryIndexes((index) => [index('owner'), index('endpoint')])
      .authorization((allow) => [allow.owner()]),

    joinSpace: a
      .mutation()
      .arguments({ code: a.string().required(), email: a.string() })
      .returns(a.string())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(joinSpace)),

    leaveSpace: a
      .mutation()
      .arguments({ spaceId: a.id().required(), email: a.string() })
      .returns(a.string())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(leaveSpace)),

    /** mode: parse | breakdown | prioritize | ask. input: JSON string. Returns JSON string. */
    ai: a
      .query()
      .arguments({ mode: a.string().required(), input: a.string().required() })
      .returns(a.string())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(aiFn)),
  })
  .authorization((allow) => [allow.resource(joinSpace), allow.resource(leaveSpace), allow.resource(notify)]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
});
