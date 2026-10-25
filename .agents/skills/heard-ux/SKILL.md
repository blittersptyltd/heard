---
name: heard-ux
description: Design, implement and review responsive Heard interfaces and their Storybook examples. Use for Heard pages, navigation, forms and reusable UI components.
---

# Heard UX

Preserve Heard’s quiet visual identity: neutral surfaces, rounded cards, restrained colour, sentence-case copy. Start from the person’s task and keep encryption or agent implementation details out of ordinary flows unless needed for a decision.

## Reuse the product components

- Signed-in account pages use `apps/web/src/components/settings-shell.tsx`. It supplies the existing AppHeader and the presentational WorkspaceLayout. Use SettingsSection for grouped controls.
- AuthShell is for signup/login/recovery flows, not a default container for signed-in pages.
- Shared styles and responsive tokens live in `apps/web/src/app/globals.css`; extend existing primitives before adding a parallel style system.
- Keep domain and authorization logic in core and existing hooks. Layout changes must preserve privacy, navigation targets, encryption and save behaviour.

## Adapt to available space

- Begin with a 390px phone layout and check 320px for overflow. Use 44px minimum touch targets and 16px form input text. Keep primary actions reachable and account for bottom navigation and safe areas.
- Settings sections scroll horizontally on phones and become a persistent side navigation from 768px. Use links with aria-current for route navigation, not ARIA tabs unless they actually switch panels in place.
- At tablet widths, keep content flexible and forms readable. At desktop widths, use the available space for related sections, without stretching text fields across the screen. Current workspace maximum is 80rem; form maximum is 44rem.
- Avoid fixed-height page containers, clipped controls and horizontal document scrolling. Long handles, device names, errors and translated-length labels must fit.
- Keep public profile pages visitor-oriented. Editing and account administration belong in the signed-in workspace.

## Cover real states

Use visible field labels, keyboard focus, semantic headings and understandable validation. Provide loading, empty, error, saving and success states where applicable. Do not use colour alone for status. Check light/dark themes, reduced motion, keyboard-only navigation and 200% zoom. Decorative media should not hide content or cause layout jumps.

## Verify the same UI people use

Storybook lives in `apps/web/.storybook`; launch with `pnpm --filter web storybook`, build with `pnpm --filter web build-storybook`. Use production components with local fixture data, never credentials or live private content. Keep telemetry disabled.

Add stories beside components for meaningful states and phone/tablet/desktop examples. Verify the actual routes with Playwright at 390, 820, 1180 and 1440px, including navigation and an affected user action. Inspect screenshots rather than relying only on successful builds. Preserve onboarding checks when changing profile editing.

Report the pages changed, sizes checked, any remaining gaps, and whether the work is deployed. This skill does not authorize commits or deployment.
