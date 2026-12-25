/** Prompt building and output parsing for the AI function. No AWS imports, so it can be unit-tested. */

export type AiMode = 'parse' | 'breakdown' | 'prioritize' | 'ask';

export interface PromptSpec {
  system: string;
  user: string;
  smart: boolean; // use the slightly larger model
  maxTokens: number;
}

const MAX_INPUT_CHARS = 12_000;

const JSON_ONLY = 'Reply with a single JSON object and nothing else. No markdown fences.';

export function buildPrompt(mode: string, rawInput: string): PromptSpec {
  if (rawInput.length > MAX_INPUT_CHARS) throw new Error('Input too long');
  let input: Record<string, unknown>;
  try {
    input = JSON.parse(rawInput);
  } catch {
    throw new Error('Input must be JSON');
  }
  const today = String(input.today ?? '');
  const weekday = String(input.weekday ?? '');
  const members = Array.isArray(input.members) ? input.members.join(', ') : '';

  switch (mode) {
    case 'parse':
      return {
        smart: false,
        maxTokens: 1200,
        system: [
          'You turn messy notes or dictated speech into a clean to-do list.',
          `Today is ${weekday} ${today}. Resolve relative dates ("tomorrow", "next Friday") to YYYY-MM-DD.`,
          members ? `Household members (emails): ${members}. Set "assignee" only if the text clearly names one of them.` : '',
          'Split separate actions into separate tasks. Keep titles short and start with a verb.',
          'Ignore filler and corrections ("actually, make that Thursday" means use Thursday).',
          'First decide "sharedDue": the one date the whole list has to be done by, if the text gives one. A deadline, event or day',
          'mentioned once for the list covers every task in it: "before we leave tonight", "for the party Saturday", "today I need to".',
          'Words like "today", "tonight", "this morning" and "before bed" mean today\'s date. If nothing covers the whole list, sharedDue is null.',
          'Then give a task its own "due" only if the text says that this action happens on a different date.',
          'A date inside a request or message is a detail of it, not when to do it: "ask Sam to feed the cat on Friday" means asking Sam now,',
          'so keep "on Friday" in the title and do not use Friday as the due date.',
          'Never invent dates or spread tasks over several days. If the text gives no date for a task, leave due out.',
          'Fields: title (required), due (YYYY-MM-DD, optional), priority (1 high, 2 medium, 3 low, 4 very low; omit unless the text signals importance),',
          'durationMin (integer estimate, optional), notes (optional), assignee (optional),',
          'someday (true only if the text says a task has no deadline, e.g. "someday", "no rush", "whenever"; otherwise omit),',
          'tags (optional array of lowercase words, only from #hashtags in the text; remove the hashtags from the title).',
          'Example, if today were 2030-03-04: "Before guests arrive tonight we need to vacuum, buy ice, and ask Lee if he can drive Ana on Thursday" gives',
          '{"sharedDue":"2030-03-04","tasks":[{"title":"Vacuum"},{"title":"Buy ice"},{"title":"Ask Lee if he can drive Ana on Thursday"}]}',
          `Output shape: {"sharedDue":"YYYY-MM-DD or null","tasks":[{"title":"..."}]}. ${JSON_ONLY}`,
        ].filter(Boolean).join('\n'),
        user: String(input.text ?? ''),
      };
    case 'breakdown':
      return {
        smart: false,
        maxTokens: 800,
        system: [
          'You break a task into 3-8 concrete, ordered subtasks a person can check off.',
          'Each subtask: title (starts with a verb, short) and durationMin (realistic integer).',
          `Output shape: {"subtasks":[{"title":"...","durationMin":15}]}. ${JSON_ONLY}`,
        ].join('\n'),
        user: JSON.stringify({ task: input.task, notes: input.notes ?? '' }),
      };
    case 'prioritize':
      return {
        smart: false,
        maxTokens: 2000,
        system: [
          `Today is ${weekday} ${today}. You rank a to-do list by what should be done first.`,
          'Weigh deadlines, stated priority (1 high .. 4 very low), effort, and whether something blocks other things.',
          'Give every task an id-matched score from 0 (can wait) to 100 (do now) and a reason under 12 words.',
          `Output shape: {"ranking":[{"id":"...","score":80,"reason":"..."}]}. ${JSON_ONLY}`,
        ].join('\n'),
        user: JSON.stringify(input.tasks ?? []),
      };
    case 'ask':
      return {
        smart: true,
        maxTokens: 900,
        system: [
          `Today is ${weekday} ${today}. You answer questions about a household's shared to-do list.`,
          'Use only the tasks provided. Be brief and specific; name tasks by title.',
          'If the answer is not in the tasks, say so.',
          `Output shape: {"answer":"..."}. ${JSON_ONLY}`,
        ].join('\n'),
        user: JSON.stringify({ question: input.question, tasks: input.tasks ?? [] }),
      };
    default:
      throw new Error(`Unknown mode: ${mode}`);
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Give each parsed task the list's shared date unless it has its own or has no deadline ("someday").
 * Done in code because small models find one shared date reliably but forget to repeat it on every task.
 */
export function applySharedDue(parsed: unknown): unknown {
  if (!parsed || typeof parsed !== 'object') return parsed;
  const { sharedDue, ...rest } = parsed as { sharedDue?: unknown; tasks?: unknown };
  if (!Array.isArray(rest.tasks)) return rest;
  const shared = typeof sharedDue === 'string' && ISO_DATE.test(sharedDue) ? sharedDue : undefined;
  const tasks = rest.tasks.map((t) => {
    if (!t || typeof t !== 'object') return t;
    const { due, ...task } = t as { due?: unknown; someday?: unknown };
    const own = typeof due === 'string' && ISO_DATE.test(due) ? due : undefined;
    const date = own ?? (task.someday === true ? undefined : shared);
    return date ? { ...task, due: date } : task;
  });
  return { ...rest, tasks };
}

/** Pull the first JSON object out of model text, tolerating fences or stray prose. */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error('Model did not return JSON');
  }
}
