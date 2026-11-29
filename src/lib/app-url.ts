// The single public origin for production links, auth callbacks, and canonical metadata.
// Do not derive auth redirect URLs from window.location.origin: preview and deployment
// aliases must always return users to the verified public application domain.
export const APP_ORIGIN = "https://plagishieldai.vercel.app";

export const APP_URLS = Object.freeze({
  home: `${APP_ORIGIN}/`,
  authCallback: `${APP_ORIGIN}/auth/callback`,
  passwordReset: `${APP_ORIGIN}/reset-password`,
});
