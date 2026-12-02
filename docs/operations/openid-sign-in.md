# Sign in to a Heard instance with OpenID Connect

Heard supports optional browser sign-in for existing, linked human accounts through the instance's Matrix homeserver. Users can still sign in locally. The instance's operator, service and agent accounts use their existing sign-in paths. Matrix device approval and the recovery key continue to protect encrypted history.

## Get an issuer URL and client ID

You can host an OpenID Connect provider such as Keycloak on your own domain. In Keycloak, create a realm such as `heard`, then create an **OpenID Connect** client such as `heard-web`. Enable client authentication and the standard authorization code flow. Select PKCE S256. Register exactly this callback, substituting your Matrix hostname and client ID:

```text
https://matrix.example.org/_tuwunel/sso/callback/heard-web
```

Open the realm's **OpenID Endpoint Configuration**. Copy the exact `issuer` value, typically `https://id.example.org/realms/heard`. The client ID is the value you chose when registering the client. The client secret is under the client's **Credentials** tab. Store the secret privately on the server. Keep the issuer and client ID stable for the lifetime of the account links. [Keycloak server administration](https://www.keycloak.org/docs/latest/server_admin/) · [Tuwunel provider configuration](https://matrix-construct.github.io/tuwunel/authentication/providers.html)

Configure passkeys in the provider if desired. For Keycloak's passwordless WebAuthn policy, require user verification and enroll a credential on the provider's HTTPS domain. Heard separately enforces any local TOTP or SMS second factor. Email codes continue to verify addresses and support recovery.

## Enable on a self-hosted instance

1. Use a Tuwunel release with existing-user association and the provider callback above. The integration was tested with v2.1.0. Apply the Heard database migrations, including `20261202090000_openid_login_challenges.sql`. Configure the existing scheduler and its cron secret to revoke abandoned sign-ins.
2. In a separate, private Compose interpolation file set:

   ```dotenv
   HEARD_OPENID_PROVIDER=heard-web
   HEARD_OPENID_ISSUER=https://id.example.org/realms/heard
   HEARD_OPENID_SECRET=<client secret>
   ```

3. Start the self-hosted stack with its usual options and the OpenID overlay. Use absolute paths for both private files.

   ```sh
   docker compose --env-file /private/heard.env --env-file /private/openid.env \
     -f deploy/compose.yaml -f deploy/compose.openid.yaml up -d
   ```

4. Have the user set up Matrix recovery using their existing Heard login. Verify ownership of both the existing Heard account and the provider identity. In Tuwunel's admin console associate the issuer's stable subject with that user's full Matrix ID:

   ```text
   !admin query oauth associate heard-web @alice:example.org --claim sub=<verified subject>
   ```

   Complete the first sign-in while the approval is valid. The overlay disables provider-based registration and automatic username matching. Each identity must be explicitly associated.
5. From **Log in**, choose **Continue with OpenID**, sign in at the provider and complete Heard's verification. Verify the resulting device and restore encrypted history using an existing trusted device or recovery key.

The example uses Keycloak. For another compatible provider, configure its discovery URL and Tuwunel brand as described in Tuwunel's guide, then verify the flow in staging. To disable new OpenID logins, redeploy using only the base Compose file. Existing Matrix sessions can be signed out in **Settings → Devices**. Signing out at the provider alone does not revoke a Matrix device.

The browser receives a Matrix device session for Heard. Third-party plugins still require a separate design for scoped OAuth grants.
