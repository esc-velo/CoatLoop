import { setAuthTokenProvider } from '../composer/composerApi';

/**
 * Minimal Cognito email + password sign-in (no extra dependency).
 * Uses the user pool's public InitiateAuth endpoint, which is what the
 * AWS SDKs call too. The ID token is sent as `Authorization: Bearer <jwt>`
 * and verified by the API Gateway JWT authorizer, never by the browser.
 *
 * Needs on the Cognito app client: no client secret, and the
 * ALLOW_USER_PASSWORD_AUTH flow enabled.
 */
const REGION = (import.meta.env.VITE_COGNITO_REGION as string | undefined) || 'ap-south-1';
const CLIENT_ID = (import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined) || '';
const TOKEN_KEY = 'coatloop:idToken';

interface Claims {
  sub?: string;
  exp?: number;
  name?: string;
  email?: string;
}

function decode(token: string): Claims {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)) as Claims;
  } catch {
    return {};
  }
}

/** Returns the stored ID token, or null when missing or expired. */
export function getIdToken(): string | null {
  try {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) return null;
    const { exp } = decode(token);
    if (!exp || exp * 1000 <= Date.now() + 30_000) {
      sessionStorage.removeItem(TOKEN_KEY);
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

/** Only used to namespace browser-side UI progress. Never used for authorization. */
export function currentUserId(): string {
  const token = getIdToken();
  return (token && decode(token).sub) || 'local';
}

export function currentUserLabel(): string {
  const token = getIdToken();
  const claims = token ? decode(token) : {};
  return claims.name || claims.email || '';
}

export function signOut() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export async function signIn(email: string, password: string): Promise<void> {
  if (!CLIENT_ID) {
    throw new Error('Sign-in is not configured (VITE_COGNITO_CLIENT_ID is missing).');
  }

  const res = await fetch(`https://cognito-idp.${REGION}.amazonaws.com/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
    },
    body: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: CLIENT_ID,
      AuthParameters: { USERNAME: email.trim(), PASSWORD: password },
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    __type?: string;
    ChallengeName?: string;
    AuthenticationResult?: { IdToken?: string };
  };

  if (data.ChallengeName === 'NEW_PASSWORD_REQUIRED') {
    throw new Error('This account still has a temporary password. Ask the admin to set a permanent one.');
  }
  if (!res.ok || !data.AuthenticationResult?.IdToken) {
    throw new Error(
      data.__type === 'UserNotConfirmedException'
        ? 'Please confirm your email first.'
        : 'Incorrect email or password.'
    );
  }

  sessionStorage.setItem(TOKEN_KEY, data.AuthenticationResult.IdToken);
}

// Every feature (matching, composer, reveal) reads the token through this one provider.
setAuthTokenProvider(async () => getIdToken());
