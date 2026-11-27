/**
 * Anmeldung über den zentralen Login-Dienst per OpenID Connect (1.5.2, 11.3).
 * Der Dienst authentifiziert nur; Mitgliedschaften und Rollen liegen in der App-Datenbank.
 * Zuordnung: Claim `sub` → user_account.oidc_subject. Unbekannte Konten werden abgewiesen (keine Selbstregistrierung).
 */
import * as client from 'openid-client';
import type { Config } from './config';

export interface OidcFlow {
  authorizationUrl(): Promise<{ url: string; state: string; codeVerifier: string }>;
  callback(callbackUrl: URL, expected: { state: string; codeVerifier: string }): Promise<{ subject: string }>;
}

export function createOidcFlow(config: Config): OidcFlow {
  let discovered: Promise<client.Configuration> | null = null;
  const getConfig = () => {
    discovered ??= client.discovery(new URL(config.OIDC_ISSUER!), config.OIDC_CLIENT_ID!, config.OIDC_CLIENT_SECRET);
    return discovered;
  };

  return {
    async authorizationUrl() {
      const oidc = await getConfig();
      const codeVerifier = client.randomPKCECodeVerifier();
      const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
      const state = client.randomState();
      const url = client.buildAuthorizationUrl(oidc, {
        redirect_uri: config.OIDC_REDIRECT_URI!,
        scope: 'openid profile email',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state,
      });
      return { url: url.href, state, codeVerifier };
    },
    async callback(callbackUrl, expected) {
      const oidc = await getConfig();
      const tokens = await client.authorizationCodeGrant(oidc, callbackUrl, {
        pkceCodeVerifier: expected.codeVerifier,
        expectedState: expected.state,
      });
      const claims = tokens.claims();
      if (!claims?.sub) throw new Error('OIDC-Antwort ohne sub-Claim');
      return { subject: claims.sub };
    },
  };
}
