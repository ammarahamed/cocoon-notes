/* Cocoon Notes: the ten built-in note templates.
 *
 * Each template is a markdown skeleton. The model fills it in and must keep
 * its headings, order and formatting; text in [square brackets] is guidance
 * that gets replaced. The same file ships in the desktop app (cocoon-notes
 * repo, src/shared/templates.js): change both together.
 *
 * `focus` tells the model what kind of meeting it was and what to listen for.
 */
export const NOTE_TEMPLATES = [
  {
    id: 'general',
    name: 'General meeting',
    blurb: 'Summary, key points, decisions, action items, open questions.',
    focus: 'a general meeting',
    skeleton: `# [Meeting title]
**Date:** [date] · **Attendees:** [names mentioned]

## Summary
[3-5 sentences: why the meeting happened and what came out of it]

## Key points
- [point]

## Decisions
- [decision]

## Action items
- [ ] [task], [owner] ([deadline])

## Open questions
- [question]`,
  },
  {
    id: 'client',
    name: 'Client or sales call',
    blurb: 'Needs, objections, what we promised, pricing and next steps.',
    focus: 'a client or sales call; listen for the client\'s needs, objections, commitments made to the client, and agreed pricing or scope',
    skeleton: `# [Client name], [purpose of the call]
**Date:** [date] · **Client side:** [names and roles] · **Our side:** [names]

## Snapshot
[2-3 sentences: where the deal or relationship stands after this call]

## What the client needs
- [need or pain point, in their words where possible]

## Objections and concerns
- [objection]. **Our answer:** [how it was answered]

## What we promised
- [commitment made to the client]

## Pricing, scope and timeline
- [figures, scope and dates discussed]

## Next steps
- [ ] [task], [owner] ([deadline])`,
  },
  {
    id: 'team',
    name: 'Team meeting or stand-up',
    blurb: 'Headlines, a table of updates by person, decisions, actions.',
    focus: 'an internal team meeting or stand-up; listen for who did what, what is next, blockers, decisions and owners',
    skeleton: `# [Team name] meeting, [date]

## Headlines
- [one of the 2-4 things everyone should know]

## Updates by person
| Person | Done | Next | Blocked by |
|---|---|---|---|
| [name] | [what they finished] | [what they will do next] | [blocker, or "Nothing"] |

## Decisions
- [decision]

## Action items
- [ ] [task], [owner] ([deadline])`,
  },
  {
    id: 'oneonone',
    name: 'One-to-one',
    blurb: 'How it is going, wins, concerns, feedback both ways, growth.',
    focus: 'a one-to-one between a manager and a team member; listen for wins, worries, feedback in both directions and development goals',
    skeleton: `# One-to-one: [manager] and [team member], [date]

## How things are going
[2-3 sentences on workload, mood and progress]

## Wins
- [win]

## Concerns and blockers
- [concern]

## Feedback
- **Given:** [feedback the manager gave]
- **Received:** [feedback the team member gave]

## Growth and goals
- [goal or development point]

## Agreed actions
- [ ] [task], [owner] ([deadline])`,
  },
  {
    id: 'interview',
    name: 'Job interview',
    blurb: 'Background, strengths and concerns with evidence, quotes.',
    focus: 'a job interview; listen for the candidate\'s background, evidence of strengths, concerns, and notable answers',
    skeleton: `# Interview: [candidate], [role]
**Date:** [date] · **Interviewers:** [names]

## Summary
[3-4 sentences of overall impression, strictly from what was said]

## Background
- [experience, education or current role]

## Strengths shown
- [strength]. **Evidence:** [what they said or showed]

## Concerns or gaps
- [concern]. **Evidence:** [what they said]

## Notable answers
> "[the candidate's exact words]"

## Questions the candidate asked
- [question]

## Next steps
- [ ] [task], [owner] ([deadline])`,
  },
  {
    id: 'lecture',
    name: 'Lecture or class',
    blurb: 'Key concepts, a definitions table, examples, what to revise.',
    focus: 'a lecture, class or training session; listen for concepts, definitions, examples, and anything the speaker stressed or said will be tested',
    skeleton: `# [Topic], [speaker or course]

## In one paragraph
[what the session taught]

## Key concepts
- **[concept]:** [plain explanation]

## Definitions
| Term | Meaning |
|---|---|
| [term] | [definition as given] |

## Examples given
- [example]

## Flagged as important
- [anything the speaker stressed, or said will be tested]

## Questions to follow up
- [question]`,
  },
  {
    id: 'kickoff',
    name: 'Project kick-off',
    blurb: 'Goal, scope in and out, roles, milestones, risks.',
    focus: 'a project kick-off; listen for the goal, scope, who owns what, dates, risks and dependencies',
    skeleton: `# Kick-off: [project name]
**Date:** [date] · **People:** [names and roles]

## Goal
[1-2 sentences: what success looks like]

## Scope
- **In:** [what is included]
- **Out:** [what is excluded]

## Roles
| Person | Responsible for |
|---|---|
| [name] | [responsibility] |

## Milestones
| Milestone | Date | Owner |
|---|---|---|
| [milestone] | [date] | [owner] |

## Risks and dependencies
- [risk or dependency]

## Next steps
- [ ] [task], [owner] ([deadline])`,
  },
  {
    id: 'minutes',
    name: 'Formal minutes',
    blurb: 'Board or committee minutes: present, items, resolutions, actions.',
    focus: 'a formal board, committee or official meeting; write neutral third-person minutes and listen for who was present, each agenda item, resolutions and responsibilities',
    skeleton: `# Minutes: [meeting name]
**Date:** [date] · **Chair:** [name] · **Minutes by:** [name]
**Present:** [names] · **Apologies:** [names]

## 1. Opening
[who opened the meeting, and approval of previous minutes if mentioned]

## 2. Matters discussed
### 2.1 [agenda item]
[the discussion in brief, neutral third person]
**Resolved:** [the resolution, or "No resolution"]

## 3. Action items
| No. | Action | Responsible | Due |
|---|---|---|---|
| 1 | [action] | [name] | [date] |

## 4. Any other business
- [item]

## 5. Next meeting
[date, time and place, if stated]`,
  },
  {
    id: 'brainstorm',
    name: 'Brainstorm or workshop',
    blurb: 'The question, every idea, themes, a shortlist, what was parked.',
    focus: 'a brainstorm or workshop; capture every idea raised, who raised it, how ideas group together, and what was chosen or parked',
    skeleton: `# Workshop: [topic]

## The question we worked on
[the problem or question, in one or two sentences]

## Ideas raised
- [idea], from [name, if said]

## Themes
- **[theme]:** [the ideas that belong to it]

## Shortlist
1. [chosen idea]. **Why:** [reason given]

## Parked for later
- [idea]

## Next steps
- [ ] [task], [owner] ([deadline])`,
  },
  {
    id: 'discovery',
    name: 'Customer discovery',
    blurb: 'Their context, jobs, pains, current tools, quotes, insights.',
    focus: 'a customer or user research interview; listen for how they work today, what they are trying to get done, pains, workarounds and memorable quotes',
    skeleton: `# Discovery: [person], [company or segment]
**Date:** [date]

## Context
[who they are, their role, and how they work today]

## What they are trying to get done
- [job or goal]

## Pain points
- [pain]. **How often or how bad:** [detail]

## What they use now
- [tool or workaround]: [what they think of it]

## In their words
> "[their exact words]"

## Insights
- [what this tells us]

## Follow-ups
- [ ] [task], [owner] ([deadline])`,
  },
];

export const TEMPLATE_BY_ID = Object.fromEntries(NOTE_TEMPLATES.map((t) => [t.id, t]));

/* The rules that make a model fill a template instead of writing its own
 * notes. Shared by every engine, so a template comes out the same whichever
 * model writes it. */
export function templateRules({ custom, notesLangName, translate }) {
  return [
    'Write the notes by filling in the TEMPLATE below, and follow it exactly:',
    '- Keep every heading word for word' + (translate ? ' (translated into ' + notesLangName + ')' : '') + ', in the same order and at the same level (#, ##, ###). Add no sections the template does not have and drop none.',
    '- Keep the format of each section: bullets stay bullets, numbered lists stay numbered, checkboxes stay "- [ ]", tables keep their columns and header row, quotes stay "> " quotes, and bold labels such as **Date:** stay as they are.',
    '- Text in [square brackets] is guidance for you: replace it with what was said, and never leave brackets in the notes.' +
      (custom ? ' The template came from the user and may mark the blanks another way ({{name}}, <name>, ____, "e.g. ...", or example text): treat those as blanks to fill too. Any other guidance in it (such as "three bullets at most") is about format: follow it.' : ''),
    '- A repeating pattern (a bullet, a table row, a numbered sub-section like "2.1") repeats as many times as the meeting needs.',
    '- If the meeting gave nothing for a section, write "None recorded" under it. If a label\'s value was not said, write "Not stated". Translate those two phrases when writing in another language.',
    '- Use only what is in the transcript. Never invent names, owners, numbers, dates or commitments. Quotes are the speaker\'s exact words, in the language they said them.',
    '- Output only the filled-in template in markdown, with nothing before or after it.',
  ].join('\n');
}
