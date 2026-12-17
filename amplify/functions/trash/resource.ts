import { defineFunction } from '@aws-amplify/backend';

/**
 * Soft deletes. Handles two mutations:
 * - softDelete: a member (or admin) moves a task, with its subtasks and comments, a comment, or a moment to the trash.
 * - restore: an admin brings it back.
 * Deleted rows keep their data, stamped with deletedAt/deletedBy, which members can't change.
 */
export const trash = defineFunction({
  name: 'trash',
  entry: './handler.ts',
  timeoutSeconds: 30,
});
