export function getPushConfig() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  if (!publicKey && !privateKey && !subject) return null;
  if (!publicKey || !privateKey || !subject || !/^[A-Za-z0-9_-]+$/.test(publicKey) ||
    !/^[A-Za-z0-9_-]+$/.test(privateKey) || Buffer.from(publicKey, "base64url").length !== 65 ||
    Buffer.from(privateKey, "base64url").length !== 32 || !/^(mailto:|https:\/\/)/.test(subject)) {
    throw new Error("Configure valid VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT together.");
  }
  return { publicKey, privateKey, subject };
}

// Push endpoints are server-side network destinations. Restrict them to
// browser push services to prevent subscriptions targeting internal hosts.
export function isAllowedPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash &&
      (host === "fcm.googleapis.com" || host === "updates.push.services.mozilla.com" ||
        host === "web.push.apple.com" || host.endsWith(".notify.windows.com"));
  } catch { return false; }
}
