// Publishing step. Postiz (self-hosted) will be connected here in the next phase.
// Until then, approving a reel marks it ready and tells you where the files are.

export function publishConfigured() {
  return Boolean(process.env.POSTIZ_URL && process.env.POSTIZ_API_KEY);
}

export async function publish(job) {
  if (!publishConfigured()) {
    return { configured: false };
  }
  throw new Error('Postiz publishing is not implemented yet');
}
