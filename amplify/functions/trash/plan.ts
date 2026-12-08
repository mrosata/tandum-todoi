/** Pure helpers for soft deletes, shared by the trash function and its tests. */

export interface Trashable {
  id: string;
  deletedAt?: string | null;
}

/** Rows to stamp when trashing: anything not already in the trash (those keep their own stamp). */
export function toTrash<T extends Trashable>(rows: T[]): T[] {
  return rows.filter((r) => !r.deletedAt);
}

/**
 * Rows to bring back with a restored task: the ones deleted in the same action (same stamp).
 * Things deleted earlier, on their own, stay in the trash.
 */
export function toRestore<T extends Trashable>(stamp: string, rows: T[]): T[] {
  return rows.filter((r) => r.deletedAt === stamp);
}

export function canChange(members: (string | null)[] | null | undefined, me: string, isAdmin: boolean): boolean {
  return isAdmin || (members ?? []).includes(me);
}
