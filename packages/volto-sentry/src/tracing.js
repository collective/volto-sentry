import * as Sentry from '@sentry/node';
import config from '@plone/volto/registry';

const isTracingEnabled = (options) =>
  Boolean(options?.tracesSampler || options?.tracesSampleRate > 0);

/**
 * The URLs of the Plone API, the way the SDK compares them: without the
 * default port.
 */
const getApiUrls = () => {
  const { internalApiPath, apiPath, devProxyToApiPath } = config.settings;
  return [internalApiPath, apiPath, devProxyToApiPath]
    .filter((url) => url && URL.canParse(url))
    .map((url) => new URL(url).href);
};

/**
 * Add the tracing options to those for `Sentry.init()` on the server.
 * @param {Object} options Options from the configuration.
 * @returns {Object} Options with tracing.
 */
export const withTracing = (options) => {
  const result = { ...options };
  const rate = process.env.RAZZLE_SENTRY_TRACES_SAMPLE_RATE;
  if (rate) {
    result.tracesSampleRate = Number(rate);
    if (!(result.tracesSampleRate >= 0 && result.tracesSampleRate <= 1)) {
      // eslint-disable-next-line no-console
      console.warn(
        `RAZZLE_SENTRY_TRACES_SAMPLE_RATE is not a number from 0 to 1: ${rate}`,
      );
      delete result.tracesSampleRate;
    }
  }

  const enabled = isTracingEnabled(result);
  // Without this option the SDK sends the trace to every host, also when
  // tracing is off.
  result.tracePropagationTargets ??= enabled ? getApiUrls() : [];
  if (enabled) {
    const { integrations = [] } = result;
    const http = Sentry.httpIntegration({ tracing: true });
    result.integrations =
      typeof integrations === 'function'
        ? (defaults) => [
            ...integrations(defaults).filter(({ name }) => name !== http.name),
            http,
          ]
        : [...integrations, http];
  }
  return result;
};

/**
 * The path of a request, without the code in a link to reset a password.
 */
const getTransactionName = (req) =>
  req.originalUrl
    .split('?')[0]
    .replace(/(\/passwordreset\/)[^/]+/, '$1[Filtered]');

/**
 * Express middleware that makes a transaction of each request.
 */
export const tracingMiddleware = (req, res, next) => {
  const name = getTransactionName(req);
  if (
    !isTracingEnabled(Sentry.getClient()?.getOptions()) ||
    // The health check of Volto.
    name === `${config.settings.subpathPrefix || ''}/ok`
  ) {
    return next();
  }

  // Start a new trace: a visitor could use these headers to force tracing,
  // whatever the sample rate.
  delete req.headers['sentry-trace'];
  delete req.headers.baggage;

  Sentry.runWithAsyncContext(() => {
    const transaction = Sentry.startTransaction({
      name,
      op: 'http.server',
      origin: 'auto.http.volto',
      metadata: { source: 'url' },
    });
    // Requests to Plone and errors become part of this transaction.
    Sentry.getCurrentScope().setSpan(transaction);
    res.once('close', () => {
      if (res.writableFinished) {
        Sentry.setHttpStatus(transaction, res.statusCode);
      } else {
        transaction.setStatus('cancelled');
      }
      transaction.end();
    });
    next();
  });
};
tracingMiddleware.id = 'sentryTracing';
