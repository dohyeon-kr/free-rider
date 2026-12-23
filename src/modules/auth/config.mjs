// The OAuth 2.0 part of an authConfig. The page, requests and MCP all use this.
//
// The client secret is kept in `password`, where Basic Auth keeps its own. That
// place is already emptied in exports and Git and hidden from AI tools, also by
// versions that do not know OAuth. Tokens are never in here (see oauth.cjs).
export const GRANTS = ["authorization_code", "client_credentials"];
export const OAUTH_FIELDS = ["grantType", "authUrl", "tokenUrl", "callbackUrl", "clientId", "scope", "audience", "clientAuth"];
export const AUTH_FIELDS = ["type", "token", "username", "password", ...OAUTH_FIELDS];
export const DEFAULT_CALLBACK = "http://127.0.0.1/callback";

// Where OAuth settings send something: [part, field], in the order it happens.
export const oauthAddresses = (auth) => auth?.type !== "oauth2" ? []
  : [...((auth.grantType || GRANTS[0]) === "authorization_code" ? [["login", auth.authUrl]] : []), ["token", auth.tokenUrl]];

// Whose `password` it is: settings with a grantType hold a client secret.
const isOAuth = (auth) => auth?.grantType !== undefined;
// Whether going to `type` would hand a password to a use it was not typed for.
export const changesSecret = (auth, type) => !!auth?.password &&
  ((type === "oauth2" && !isOAuth(auth)) || (type === "basic" && isOAuth(auth)));

// The settings after another type was chosen. What was typed for the old type
// stays, except that a password never turns into a client secret or back: it
// would be sent to a server it was not meant for.
export function switchAuth(auth, type) {
  const next = { ...auth, type };
  if (type === "oauth2" && !isOAuth(auth)) {
    delete next.password;
    next.grantType = GRANTS[0];
  }
  if (type === "basic" && isOAuth(auth)) for (const name of ["password", ...OAUTH_FIELDS]) delete next[name];
  return next;
}
export function mergeAuth(auth, patch) {
  const base = patch.type && patch.type !== auth?.type ? switchAuth(auth, patch.type) : { ...auth };
  const next = { ...base, ...patch };
  // Otherwise a Basic password would count as a client secret from then on.
  if (next.type !== "oauth2" && !isOAuth(base)) for (const name of OAUTH_FIELDS) delete next[name];
  return next;
}
