---
name: ux-experience-review
description: "Review StudyHub navigation, user flows, responsive interactions and accessibility; produce concrete prioritized UX findings without automatically changing the app."
---

# UX experience review

Use for evaluating an existing journey or interface; premium-ui-design handles visual implementation. Default to findings when the user asks for discussion or review.

Trace one representative task for the relevant guest/student/teacher role. Establish the starting state and expected destination, then inspect navigation, labels, action hierarchy, feedback, recovery and keyboard behavior. Record what was observed versus inferred from code.

Check especially:
- Global versus course navigation, deep URLs, Back/Forward and a clear return from PDF citations.
- Draft/quiz persistence, save failures, retry, loading races, pending admissions and destructive confirmation.
- Focus entry/return in dialogs and drawers, reachable labels, touch alternatives, mobile overflow and sticky controls obscuring content.
- Empty states that explain the next action, real/synthetic labels and AI limitations without technical clutter.

Use web-design-guidelines only as an additional checklist for requested web/accessibility reviews. Its external guideline fetch is read-only; if unavailable, disclose that limitation and use local evidence. Project conventions and task scope take precedence over stylistic checklist preferences.

Rank findings by user impact and reproducibility, with screen/file:line, trigger, consequence and smallest practical correction. Do not label a heuristic as a confirmed bug or claim WCAG certification from a small check. Preserve auth/ACL and activity semantics; do not log study activity merely to inspect the real app. Finish with a short ordered plan; implement only when requested.
