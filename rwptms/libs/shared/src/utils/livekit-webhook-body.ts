/** LiveKit posts webhooks with this Content-Type so parsers verify before JSON decode. */
export const LIVEKIT_WEBHOOK_CONTENT_TYPE = 'application/webhook+json';

type BodyParserApp = {
  useBodyParser: (
    parser: 'json',
    options?: { type?: string | string[] },
  ) => unknown;
};

/**
 * Nest `rawBody: true` only captures `application/json`. Register LiveKit's
 * webhook Content-Type so signature verification can read the raw POST body.
 */
export function registerLivekitWebhookBodyParser(app: BodyParserApp): void {
  app.useBodyParser('json', { type: LIVEKIT_WEBHOOK_CONTENT_TYPE });
}
