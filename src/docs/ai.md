# AI features ✨

Tandem uses AI only when you tap a button marked ✨. Nothing runs in the background. This keeps costs tiny and means nothing is sent to an AI model without you asking.

| Button | Where | What it does |
| --- | --- | --- |
| **✨ Turn into tasks** | Add box | Splits rambling text or dictation into clean tasks with dates, priorities, and tags. Shows a preview first. |
| **✨ Break into subtasks** | Open task | Suggests 3–8 steps with time estimates. You pick which to add. |
| **✨ Prioritize** | Task list | Ranks your open tasks and gives a short reason for each. Switch to **Sort: AI rank** to use it. |
| **Ask** | Ask tab | Answers questions like *"What's overdue?"* or *"What can I do in 15 minutes?"* about your list. |

## What gets sent

Only what that feature needs:

- **Turn into tasks**: the text you typed, plus your family members' email addresses so it can assign tasks.
- **Break into subtasks**: that task's title and notes.
- **Prioritize** and **Ask**: a compact version of your tasks (title, due date, priority, time estimate, who it's assigned to, tags, and the first part of the notes). Comments and moments are never sent.

The models are Amazon Nova, run through Amazon Bedrock in the same AWS account that hosts Tandem. AWS states that Bedrock doesn't use your prompts to train models.

AI can make mistakes, so check what it suggests before adding it.
