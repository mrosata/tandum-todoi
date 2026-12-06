/** What the service worker shows. Kept separate so it can be unit tested. */
export function buildPayload(
  c: { taskId: string; body: string; authorEmail?: string | null },
  taskTitle: string | null,
) {
  const local = (c.authorEmail ?? '').split('@')[0] || 'Someone';
  const name = local.charAt(0).toUpperCase() + local.slice(1);
  const body = c.body.replace(/\s+/g, ' ').trim();
  return {
    title: taskTitle ? `${name} on “${clip(taskTitle, 60)}”` : `${name} commented`,
    body: clip(body, 160),
    tag: `task-${c.taskId}`,
    url: `/?task=${encodeURIComponent(c.taskId)}`,
    taskId: c.taskId,
  };
}

function clip(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
