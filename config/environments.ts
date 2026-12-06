/**
 * Every deployed environment is a git branch connected in Amplify Hosting.
 * Settings for each one live here, in the repo, so a new environment needs as few console
 * steps as possible. A branch that isn't listed still works, at its default
 * https://<branch>.<appId>.amplifyapp.com address.
 *
 * Used by the backend (sign-in redirect URLs, custom domain) and the frontend build
 * (forwarding from the default address).
 */
export interface EnvironmentConfig {
  /** Custom hostname, e.g. "tandem.rosata-panchanan.com". Its Route 53 zone must be in this AWS account. */
  domain?: string;
  /**
   * Create the Amplify custom-domain association (certificate + DNS) from code on deploy.
   * Set false to manage it in the console instead (Hosting → Custom domains).
   */
  manageDomain?: boolean;
  /** Send visitors from the default amplifyapp.com address to `domain`, once it responds. */
  redirectToDomain?: boolean;
}

export const ENVIRONMENTS: Record<string, EnvironmentConfig> = {
  // main's domain was connected in the Amplify console (Hosting → Custom domains), so it isn't
  // created from code. New environments can use manageDomain: true.
  main: { domain: 'tandem.rosata-panchanan.com', manageDomain: false, redirectToDomain: true },
  // Example test environment: push a "staging" branch and connect it in Amplify.
  // staging: { domain: 'staging.tandem.rosata-panchanan.com', manageDomain: true },
};

/** Local dev server (npm run dev). */
export const LOCAL_URL = 'http://localhost:5173/';

/**
 * Google OAuth client ID used by "Connect Google Calendar". It is public (it appears in the page),
 * so it belongs in the repo. Empty means fall back to the VITE_GOOGLE_CLIENT_ID environment variable.
 */
export const GOOGLE_CLIENT_ID = '207183724537-m4o5p8rui0ejm2684qbt6ofthdp796r3.apps.googleusercontent.com';

export function environmentFor(branch: string | undefined): EnvironmentConfig {
  return (branch && ENVIRONMENTS[branch]) || {};
}

/** Amplify's default address for a branch ("feature/x" becomes "feature-x"). */
export function defaultUrl(appId: string, branch: string): string {
  return `https://${branch.replace(/[^a-zA-Z0-9-]/g, '-')}.${appId}.amplifyapp.com/`;
}

/** Every URL a given environment is served from (for sign-in callbacks). */
export function appUrls(appId: string | undefined, branch: string | undefined): string[] {
  const urls = [LOCAL_URL];
  if (appId && branch) urls.push(defaultUrl(appId, branch));
  const { domain } = environmentFor(branch);
  if (domain) urls.push(`https://${domain}/`);
  return urls;
}

/** Shown on the privacy policy (/privacy) as the way to reach whoever runs this site. */
export const CONTACT_EMAIL = 'michael.rosata@gmail.com';
