import { addDays, isoDate, weekdayIndex } from './dates';
import { extractTags } from './tags';

export interface QuickTask {
  title: string;
  due?: string;
  priority?: number;
  durationMin?: number;
  tags?: string[];
  /** "someday" / "nodate" / "no date" was typed: keep this task without a due date. */
  someday?: boolean;
}

/**
 * Free, local (no AI) quick-add parsing. Recognizes:
 *   #words            -> tags
 *   p1..p4 or !1..!4  -> priority (1 high .. 4 very low)
 *   !high !med !low   -> priority
 *   today / tomorrow / tmrw / mon..sun / next friday / YYYY-MM-DD -> due
 *   30m / 1h / 1.5h / 90min -> duration
 *   someday / nodate / no date -> no due date (otherwise Capture gives new tasks a default one)
 */
export function quickParse(input: string, now = new Date()): QuickTask {
  const tagged = extractTags(input);
  let text = ` ${tagged.text} `;
  const out: QuickTask = { title: '' };
  if (tagged.tags.length) out.tags = tagged.tags;

  text = text.replace(/\s!(high|hi|med|medium|low|lo|verylow|vlow)(?=\s)/i, (_, w: string) => {
    const k = w.toLowerCase();
    out.priority = k.startsWith('h') ? 1 : k.startsWith('m') ? 2 : k.startsWith('v') ? 4 : 3;
    return ' ';
  });

  text = text.replace(/\s[p!]([1-4])(?=\s)/i, (m: string, p: string) => {
    if (out.priority) return m;
    out.priority = Number(p);
    return ' ';
  });

  text = text.replace(/\s(\d+(?:\.\d+)?)\s?(m|min|mins|h|hr|hrs)(?=\s)/i, (_, n, unit) => {
    const v = parseFloat(n);
    out.durationMin = Math.round(unit.toLowerCase().startsWith('h') ? v * 60 : v);
    return ' ';
  });

  text = text.replace(/\s(\d{4}-\d{2}-\d{2})(?=\s)/, (_, d) => {
    out.due = d;
    return ' ';
  });

  if (!out.due) {
    text = text.replace(/\s(today|tonight|tomorrow|tmrw|tmr)(?=\s)/i, (_, w: string) => {
      const lower = w.toLowerCase();
      out.due = isoDate(lower === 'today' || lower === 'tonight' ? now : addDays(now, 1));
      return ' ';
    });
  }

  if (!out.due) {
    text = text.replace(
      /\s(?:(?:on|by)\s)?(next\s)?(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|urday)?(?=\s)/i,
      (match, next: string | undefined, day: string) => {
        const idx = weekdayIndex(day.slice(0, 3));
        if (idx < 0) return match;
        let delta = (idx - now.getDay() + 7) % 7;
        if (delta === 0) delta = 7;
        if (next) delta += delta < 7 ? 7 : 0;
        out.due = isoDate(addDays(now, delta));
        return ' ';
      },
    );
  }

  if (!out.due) {
    text = text.replace(/\s(someday|nodate|no[\s-]date)(?=\s)/i, () => {
      out.someday = true;
      return ' ';
    });
  }

  out.title = text.replace(/\s+/g, ' ').trim();
  return out;
}
