/** What the service worker shows. Kept separate so it can be unit tested. */
export function buildPayload(
  c: { taskId: string; spaceId?: string; body: string; authorEmail?: string | null },
  taskTitle: string | null,
  mentioned = false,
) {
  const local = (c.authorEmail ?? '').split('@')[0] || 'Someone';
  const name = local.charAt(0).toUpperCase() + local.slice(1);
  const body = c.body.replace(/\s+/g, ' ').trim();
  return {
    title: mentioned
      ? `${name} mentioned you${taskTitle ? ` on “${clip(taskTitle, 50)}”` : ''}`
      : taskTitle
        ? `${name} on “${clip(taskTitle, 60)}”`
        : `${name} commented`,
    body: clip(body, 160),
    tag: `task-${c.taskId}`,
    url: `/?task=${encodeURIComponent(c.taskId)}${c.spaceId ? `&space=${encodeURIComponent(c.spaceId)}` : ''}`,
    taskId: c.taskId,
    spaceId: c.spaceId,
  };
}

function clip(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
