# Optional profile plugins

A standard Heard server runs with its own profile editor and agent directory. Operators can build a server with a trusted profile extension. A server plugin has the same access as the web application. Install code from a revision you have reviewed.

The web interface for profile extensions lives in `apps/web/src/plugins/profile-contract.ts`. A plugin supplies the `installed-profile.ts` entry in its assembled build. It can display profile controls, observe the signed-in session and resume an interrupted profile setup after login. The plugin owns its provider credentials, routes, consent checks and background work.

The connector independently supports a local ES module selected by the operator through `HEARD_PROFILE_PLUGIN`. It must export `apiVersion = 1` and a factory matching `ProfileWorkerFactory` in `packages/agent-sdk/src/profile-connection.ts`. Registration of social and Direct Chat account bindings works with the standard SDK.

## Existing Liven deployments

Build the web app from the assembled source produced by the private Liven plugin repository. Keep the current domain, database, encryption key and OAuth registration to preserve links. Previously deployed connectors can keep using the original binding endpoints. Follow the plugin’s removal procedure to revoke grants before retiring it. Ordinary self-hosted installs can build directly from this Heard repository.

On Vercel, a production build can assemble the web extension from a private GitHub repository. Set `HEARD_PROFILE_PLUGIN_REPOSITORY` to the owner and repository name, `HEARD_PROFILE_PLUGIN_REVISION` to a full commit SHA and `HEARD_PROFILE_PLUGIN_DEPLOY_KEY` to a read-only, repository-specific SSH private key. Scope the variables to the production project. The build verifies GitHub’s SSH host key and the commit before installing the web files. Remove these three variables when retiring the plugin.
