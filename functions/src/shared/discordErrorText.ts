/**
 * What Discord said went wrong, as plain text that is safe to log.
 *
 * Never log a raw axios error from a Discord call: it carries the whole request,
 * including the client secret or the bot token.
 */
export function discordErrorText(error: unknown): string {
  const err = error as { response?: { data?: unknown }; message?: string } | null | undefined;
  return err?.response?.data ? JSON.stringify(err.response.data) : err?.message || 'unknown';
}
