# Appearance settings

Heard offers Light, Dark and Auto in Settings and the shared authentication screens.
Auto is the default and follows the device immediately when its appearance changes.
An explicit Light or Dark selection overrides the device. The choice belongs to this
browser, persists across sign-ins and reloads, and synchronizes between its open tabs.

The existing dark palette and warm post surfaces are retained. A root class controls
both Tailwind utilities and custom CSS, so the same preference applies throughout
the app. Native inputs and the browser toolbar use the resolved appearance too.
A small head script applies the stored preference before content paints; a client
listener handles later changes. Blocked storage still permits an in-session choice.

The selector uses labelled native radio buttons, visible keyboard focus and touch
targets of at least 44 pixels. No account schema, authentication flow or additional
theme dependency is needed. Account-wide synchronization and new colour palettes
are outside this change.

Browser checks cover overrides, persistence, navigation, Auto updates, cross-tab
updates, blocked storage, pre-hydration appearance, keyboard selection and mobile
and desktop layout. Existing security UI contracts are also checked because the
shared auth shell gains a selector.
