# Mobile crypto decision (T4, BLI-1005)

**Status:** Decided 2026-09-19 with Brad: **web-first.** Native spike deferred, not cancelled.

## Decision

Brad tests on iPhone. An iOS development build cannot be produced on this Linux machine; it needs EAS Build in the cloud, an Expo login and an Apple Developer Program membership for device installs. Rather than block Phase 1 on that, heard ships first as a **mobile-optimised installable web app** (PWA) that runs on iPhone Safari with the same web crypto path as desktop. The Expo app stays in the monorepo as a shell. The native crypto spike below runs when EAS and Apple credentials are in place, before T21.

Consequences: T5 onward treat iPhone Safari as the primary device (viewport, touch targets, safe areas, home-screen install, Web Push for installed PWAs on iOS 16.4+). T21 and T22 (Expo shell, native push) move behind the spike.

## The problem

`packages/core` wraps matrix-js-sdk, whose encryption is the Rust `matrix-sdk-crypto` compiled to WebAssembly. Hermes, the React Native engine, has no WebAssembly, so that path cannot run in the Expo app. Mobile needs a native binding to the same Rust crypto.

## Candidates (researched 2026-09-19)

|                          | `linagora/react-native-matrix-crypto`                                                                                                                                                  | `unomed-dev/react-native-matrix-sdk`                                                                                                                           |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What it is               | Crypto-only bridge to `matrix-sdk-crypto` (the crate Element uses). Networking, login and sync stay with the app.                                                                      | FFI bindings to the full `matrix-rust-sdk` client in a Turbo Module. Client, sync and crypto in one.                                                           |
| Fit with `packages/core` | Best. matrix-js-sdk keeps doing transport and sync; this replaces only the WebAssembly crypto. It does not implement matrix-js-sdk's `CryptoApi`, so a small adapter is ours to write. | Poor. It is a different client, so mobile would not share the matrix-js-sdk core with web. `packages/core` would become an interface with two implementations. |
| Expo                     | Needs a development build (`expo prebuild` + `expo run`), not Expo Go.                                                                                                                 | Same. No documented Expo config plugin.                                                                                                                        |
| Requirements             | **React Native 0.87+ with the New Architecture, React 19.2+.** Our Expo 57 ships RN 0.86.3, so this needs Expo 58 or an RN bump.                                                       | Not documented.                                                                                                                                                |
| Platforms                | iOS 13+ (arm64), Android API 24+ (all ABIs).                                                                                                                                           | Android and iOS.                                                                                                                                               |
| Activity                 | 695 commits, active, Linagora-backed.                                                                                                                                                  | 141 commits, smaller.                                                                                                                                          |
| Listed limits            | No retroactive verification, permanent history sharing, attachments held whole in memory.                                                                                              | None listed.                                                                                                                                                   |

**Leaning:** Linagora's crypto-only bridge, because it keeps one core for web and mobile and mirrors how matrix-js-sdk already splits transport from crypto. The cost is an adapter from matrix-js-sdk's crypto interface to its API, and an Expo 58 / RN 0.87 upgrade. The unomed full-client binding is the fallback if the adapter turns out to be a deep hole.

**Fallback if both fail:** web-first. The Expo app wraps the PWA in a web view until a native crypto path is proven. The plan already allows this.

## Spike plan

1. Upgrade `apps/mobile` to the Expo SDK that ships RN 0.87+ (check `expo upgrade` at spike time).
2. Add `react-native-matrix-crypto`, `expo prebuild`, build a development client for Android.
3. Minimal screen: log in as bob with password, sync, join the round-trip room, decrypt alice's message sent from the T3 test, show the plaintext.
4. If decrypt works, measure: cold start with crypto init, bundle size, whether cross-signing and key backup APIs exist for T6 and T20.
5. Record go / no-go here with a screenshot on BLI-1005.

## What the spike needs (blocked on Brad)

- A physical Android phone or iPhone connected for a development build, or an Expo account logged in on this machine so EAS Build can produce the dev client in the cloud. This machine has no Android SDK, no `adb`, no EAS CLI login, and `expo whoami` is not logged in.
- Installing the Android SDK locally is possible but is a multi-gigabyte system change. Say which route: local SDK plus USB device, or EAS Build.
