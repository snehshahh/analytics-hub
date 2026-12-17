import "server-only";

/**
 * Which integrations are configured. Reports only whether a variable is set: never a value.
 * Every secret is read on the server only; nothing here is ever sent to the browser except these booleans and names.
 */

export type ServiceAccount = { email: string; key: string };

/** The GCP service account: GOOGLE_SERVICE_ACCOUNT_JSON_BASE64, or GOOGLE_SERVICE_ACCOUNT_EMAIL + _PRIVATE_KEY. */
export function serviceAccount(): ServiceAccount | null {
  const e = process.env;
  if (e.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64) {
    try {
      const json = JSON.parse(Buffer.from(e.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64, "base64").toString("utf8"));
      if (typeof json.client_email === "string" && typeof json.private_key === "string") {
        return { email: json.client_email, key: json.private_key };
      }
    } catch {
      // fall through: reported as not configured
    }
    return null;
  }
  if (e.GOOGLE_SERVICE_ACCOUNT_EMAIL && e.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY) {
    // Env vars often hold the PEM with literal "\n": turn those back into newlines.
    return { email: e.GOOGLE_SERVICE_ACCOUNT_EMAIL, key: e.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, "\n") };
  }
  return null;
}

export function posthogConfig(): { host: string; key: string } | null {
  const host = process.env.POSTHOG_HOST?.trim().replace(/\/+$/, "");
  const key = process.env.POSTHOG_PERSONAL_API_KEY?.trim();
  if (!host || !key) return null;
  // Only PostHog Cloud (or a self-hosted https host): the personal key is never sent over plain http.
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(host)) return null;
  return { host, key };
}

export type EnvStatus = {
  auth: boolean;
  gsc: boolean;
  gscBadJson: boolean;
  posthog: boolean;
  posthogBadHost: boolean;
  serviceAccountEmail: string | null;
};

export function envStatus(): EnvStatus {
  const e = process.env;
  const sa = serviceAccount();
  return {
    auth: Boolean(e.ADMIN_PASSWORD),
    gsc: Boolean(sa),
    gscBadJson: Boolean(e.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64) && !sa,
    posthog: Boolean(posthogConfig()),
    posthogBadHost: Boolean(e.POSTHOG_HOST && e.POSTHOG_PERSONAL_API_KEY) && !posthogConfig(),
    // The service account's email isn't a secret: you need it to grant access in Search Console.
    serviceAccountEmail: sa?.email ?? null,
  };
}
