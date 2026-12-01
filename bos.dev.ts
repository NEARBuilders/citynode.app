import type { AppDescriptor } from "everything-dev/descriptor";

/**
 * Dev overlay for the everything.dev runtime (bos.app.ts) — merged
 * child-wins over the resolved config when the environment is development.
 * Never published. Overrides live here, commented in/out per developer —
 * `bos dev`/typecheck resolution honors this file (development only).
 *
 * Auth is the published @everything-dev/auth-plugin (server + UI) inherited
 * from the extends chain. Social sign-in turns on locally when a developer
 * sets GITHUB_CLIENT_ID / GOOGLE_CLIENT_ID (plus the matching secrets) in .env.
 */
export default {
  api: {
    variables: {
      platformStationsAccount: "stations.citynode.testnet",
      sharddogEnabled: true,
    },
  },
  auth: {
    variables: {
      socialProviders: {
        github: oauthClient(process.env.GITHUB_CLIENT_ID),
        google: oauthClient(process.env.GOOGLE_CLIENT_ID),
      },
    },
  },
} satisfies Partial<AppDescriptor>;

function oauthClient(clientId: string | undefined) {
  return clientId ? { clientId } : {};
}
