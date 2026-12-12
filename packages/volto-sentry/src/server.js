import * as Sentry from '@sentry/node';
import * as SentryIntegrations from '@sentry/integrations';

import initSentry from './sentry';
import { withTracing } from './tracing';

export default function apply() {
  initSentry({ Sentry, SentryIntegrations }, withTracing);

  // Enhanced error handling for SSR
  if (process.env.RAZZLE_SENTRY_DSN || __SENTRY__?.SENTRY_DSN) {
    // Capture unhandled promise rejections
    process.on('unhandledRejection', (reason, promise) => {
      Sentry.withScope((scope) => {
        scope.setTag('errorType', 'unhandledRejection');
        scope.setLevel('error');
        scope.setContext('promise', {
          promise: promise.toString(),
        });
        if (reason instanceof Error) {
          Sentry.captureException(reason);
        } else {
          Sentry.captureMessage(
            `Unhandled Rejection: ${String(reason)}`,
            'error',
          );
        }
      });
    });

    // Capture uncaught exceptions
    process.on('uncaughtException', (error) => {
      Sentry.withScope((scope) => {
        scope.setTag('errorType', 'uncaughtException');
        scope.setLevel('fatal');
        Sentry.captureException(error);
      });
    });

    // Capture all SSR console errors
    const captureConsoleError = (...args) => {
      Sentry.withScope((scope) => {
        scope.setTag('errorType', 'ssrConsoleError');
        scope.setLevel('error');
        scope.setContext('ssrErrorDetails', {
          originalArgs: args,
          timestamp: new Date().toISOString(),
        });

        const errorObj = args.find((arg) => arg instanceof Error);
        if (errorObj) {
          Sentry.captureException(errorObj);
        } else {
          const errorMessage = args.join(' ');
          Sentry.captureMessage(`SSR Console Error: ${errorMessage}`, 'error');
        }
      });
    };

    // Override console.error to capture SSR errors
    // eslint-disable-next-line no-console
    const originalConsoleError = console.error;
    // eslint-disable-next-line no-console
    console.error = function (...args) {
      originalConsoleError.apply(console, args);
      captureConsoleError(...args);
    };
  }
}
