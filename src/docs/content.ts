import welcome from './welcome.md?raw';
import families from './families.md?raw';
import addingTasks from './adding-tasks.md?raw';
import organizing from './organizing.md?raw';
import taskDetails from './task-details.md?raw';
import comments from './comments.md?raw';
import notifications from './notifications.md?raw';
import moments from './moments.md?raw';
import voice from './voice.md?raw';
import planning from './planning.md?raw';
import ai from './ai.md?raw';
import claude from './claude.md?raw';
import privacy from './privacy.md?raw';
import changelog from './changelog.md?raw';

export { latestChange } from './latest';

export interface DocPage {
  slug: string;
  title: string;
  group: string;
  md: string;
}

/**
 * The guide's table of contents. To document a new feature, edit the matching .md file
 * (or add one here), and add a line to changelog.md under today's date.
 */
export const PAGES: DocPage[] = [
  { slug: 'welcome', title: 'Welcome', group: 'Getting started', md: welcome },
  { slug: 'families', title: 'Families', group: 'Getting started', md: families },
  { slug: 'adding-tasks', title: 'Adding tasks', group: 'Tasks', md: addingTasks },
  { slug: 'organizing', title: 'Priorities, tags & views', group: 'Tasks', md: organizing },
  { slug: 'task-details', title: 'Notes & subtasks', group: 'Tasks', md: taskDetails },
  { slug: 'comments', title: 'Comments & Feed', group: 'Together', md: comments },
  { slug: 'notifications', title: 'Notifications', group: 'Together', md: notifications },
  { slug: 'moments', title: 'Moments', group: 'Together', md: moments },
  { slug: 'voice', title: 'Voice input', group: 'Together', md: voice },
  { slug: 'planning', title: 'Planning your week', group: 'Planning & AI', md: planning },
  { slug: 'ai', title: 'AI features', group: 'Planning & AI', md: ai },
  { slug: 'claude', title: 'Connect Claude', group: 'Planning & AI', md: claude },
  { slug: 'privacy', title: 'Privacy & data', group: 'More', md: privacy },
  { slug: 'changelog', title: "What's new", group: 'More', md: changelog },
];
