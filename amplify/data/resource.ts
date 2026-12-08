import { a, defineData, type ClientSchema } from '@aws-amplify/backend';
import { aiFn } from '../functions/ai/resource';
import { joinSpace } from '../functions/join-space/resource';
import { notify } from '../functions/notify/resource';
import { leaveSpace } from '../functions/leave-space/resource';
import { trash } from '../functions/trash/resource';

/**
 * Soft-delete stamp shared by Task and Comment. Members can read it (so the app can hide deleted rows)
 * but never write it: deleting goes through the softDelete mutation, and only admins can restore.
 * Functions with allow.resource access (trash) bypass these rules.
 */
const deletedField = () =>
  a.datetime().authorization((allow) => [allow.ownersDefinedIn('members').to(['read']), allow.group('admins')]);
const deletedByField = () =>
  a.string().authorization((allow) => [allow.ownersDefinedIn('members').to(['read']), allow.group('admins')]);

/**
 * Admins: anyone whose token carries the Cognito group "admins" (added at sign-in by the admin-claims
 * trigger) can read and change every family, task and comment, including deleted ones.
 *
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
      .authorization((allow) => [allow.ownersDefinedIn('members').to(['create', 'read', 'update']), allow.group('admins')]),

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
        deletedAt: deletedField(), // set = in the trash; hidden from members, restorable by admins
        deletedBy: deletedByField(), // email of whoever deleted it
      })
      .secondaryIndexes((index) => [index('spaceId')])
      // No delete for members: they move tasks to the trash with softDelete.
      .authorization((allow) => [allow.ownersDefinedIn('members').to(['create', 'read', 'update']), allow.group('admins')]),

    /** A comment on a task. Every member of the space sees it in the task and in the Feed. */
    Comment: a
      .model({
        spaceId: a.id().required(),
        taskId: a.id().required(),
        body: a.string().required(),
        authorEmail: a.string(),
        mentions: a.string().array(), // emails of @mentioned members
        members: a.string().array(),
        deletedAt: deletedField(),
        deletedBy: deletedByField(),
      })
      .secondaryIndexes((index) => [index('spaceId'), index('taskId')])
      .authorization((allow) => [allow.ownersDefinedIn('members').to(['create', 'read', 'update']), allow.group('admins')]),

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

    /**
     * Moves a task (with its subtasks and comments) or a comment to the trash. Members of its family
     * and admins only; checked in the function. kind: "task" | "comment".
     */
    softDelete: a
      .mutation()
      .arguments({ kind: a.string().required(), id: a.id().required(), email: a.string() })
      .returns(a.string())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(trash)),

    /** Takes a task (with what was deleted along with it) or a comment out of the trash. Admins only. */
    restore: a
      .mutation()
      .arguments({ kind: a.string().required(), id: a.id().required() })
      .returns(a.string())
      .authorization((allow) => [allow.group('admins')])
      .handler(a.handler.function(trash)),

    /** mode: parse | breakdown | prioritize | ask. input: JSON string. Returns JSON string. */
    ai: a
      .query()
      .arguments({ mode: a.string().required(), input: a.string().required() })
      .returns(a.string())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(aiFn)),
  })
  .authorization((allow) => [
    allow.resource(joinSpace),
    allow.resource(leaveSpace),
    allow.resource(notify),
    allow.resource(trash),
  ]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
});
