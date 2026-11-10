---
name: premium-ui-design
description: "Design or refine StudyHub visual interfaces, tokens, responsive layout, typography and interaction states while preserving the existing React and CSS system."
---

# Premium UI design

Use for creating or substantially refining a screen, not for an unrelated backend task or automatic redesign of existing pages.

1. Identify the role, task, real content and existing components/tokens in frontend/src. Inspect the actual screen or supplied reference when available. Keep the established StudyHub identity unless a redesign is requested.
2. Choose a concise visual direction: content hierarchy, primary action, type scale, semantic colors, spacing, surfaces and reading width. Reuse CSS variables; introduce only missing tokens. Use the existing React/TypeScript/plain CSS stack; do not add Tailwind, shadcn, fonts from remote CDNs or motion libraries without need and authorization.
3. Build useful loading, empty, error and success states. Avoid invented statistics, inactive controls, repeated cards for unrelated content and multiple equal-weight primary actions. Keep public navigation, course navigation, document controls and teacher actions distinct.
4. Adapt mobile/tablet/desktop to the task. Preserve a generous PDF reading area; use drawers/panels rather than squeezing every column onto mobile. Avoid viewport-fixed heights that hide controls.
5. Use semantic HTML, labeled controls, visible focus, readable contrast, non-color status cues and reduced-motion support. Animation should explain a state change; dark mode is optional, not an automatic scope increase.
6. Inspect affected screens at relevant widths, long Vietnamese labels and zoom. Use the existing test workflow only for changed behavior. Report visual checks actually performed and remaining gaps.

Output the implemented screen or requested prototype, the few meaningful token/layout decisions, verification and limitations. For greenfield visual exploration, frontend-design is an optional upstream reference; it does not override the established product design.
