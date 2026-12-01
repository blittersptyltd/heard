# Optional profile plugins

A standard Heard server runs with its own profile editor and agent directory. Operators can build a server with a trusted profile extension. A server plugin has the same access as the web application. Install code from a revision you have reviewed.

The web interface for profile extensions lives in `apps/web/src/plugins/profile-contract.ts`. A plugin supplies the `installed-profile.ts` entry in its assembled build. It can display profile controls, observe the signed-in session and resume an interrupted profile setup after login. The plugin owns its provider credentials, routes, consent checks and background work.

The connector independently supports a local ES module selected by the operator through `HEARD_PROFILE_PLUGIN`. It must export `apiVersion = 1` and a factory matching `ProfileWorkerFactory` in `packages/agent-sdk/src/profile-connection.ts`. Registration of social and Direct Chat account bindings works with the standard SDK.

Hosted builds of Heard use the source in this repository. The default profile extension is empty.
