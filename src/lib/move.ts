/**
 * Moving a task to another family (admin console). The task, its subtasks and all their comments
 * go together, and each takes the new family's member list, which is what decides who can see it.
 * Deleted subtasks and comments move too, so a later restore lands in the right family.
 */

interface SpaceLike {
  id: string;
  members?: (string | null)[] | null;
  memberEmails?: (string | null)[] | null;
}
interface TaskLike {
  id: string;
  assignee?: string | null;
}
interface CommentLike {
  id: string;
}

export interface TaskPatch {
  id: string;
  spaceId: string;
  members: string[];
  /** Present (null) only when the assignee isn't in the new family. */
  assignee?: null;
}
export interface CommentPatch {
  id: string;
  spaceId: string;
  members: string[];
}

export interface MovePlan {
  /** Children first, the task itself last, so a half-finished move can simply be run again. */
  tasks: TaskPatch[];
  comments: CommentPatch[];
  /** Assignees who aren't in the new family, so their tasks become unassigned. */
  unassigned: string[];
}

export function planMove(task: TaskLike, subtasks: TaskLike[], comments: CommentLike[], target: SpaceLike): MovePlan {
  const members = (target.members ?? []).filter((m): m is string => !!m);
  const emails = new Set((target.memberEmails ?? []).filter(Boolean));
  const unassigned = new Set<string>();
  const patch = (t: TaskLike): TaskPatch => {
    const p: TaskPatch = { id: t.id, spaceId: target.id, members };
    if (t.assignee && !emails.has(t.assignee)) {
      p.assignee = null;
      unassigned.add(t.assignee);
    }
    return p;
  };
  return {
    tasks: [...subtasks.map(patch), patch(task)],
    comments: comments.map((c) => ({ id: c.id, spaceId: target.id, members })),
    unassigned: [...unassigned],
  };
}
