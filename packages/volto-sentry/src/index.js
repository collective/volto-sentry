import loadable from '@loadable/component';
import initSentry from './sentry';
import crashReporter from './crashReporter';

const sentryLibraries = {
  Sentry: loadable.lib(
    () => import(/* webpackChunkName: "s_entry-browser" */ '@sentry/browser'),
  ),
  SentryIntegrations: loadable.lib(() => import('@sentry/integrations')),
};

const loadSentry = () => {
  const loaders = Object.entries(sentryLibraries).map(
    ([name, Lib]) =>
      new Promise((resolve) => Lib.load().then((mod) => resolve([name, mod]))),
  );
  Promise.all(loaders).then((libs) => {
    const libraries = Object.assign(
      {},
      ...libs.map(([name, lib]) => ({ [name]: lib })),
    );
    initSentry(libraries);
  });
};

const Sentry = loadable.lib(
  () => import(/* webpackChunkName: "s_entry-browser" */ '@sentry/browser'), // chunk name avoids ad blockers
);

/**
 * Initialise the SSR client after the current tick. Add-ons listed after this
 * one replace `settings.sentryOptions` while their own config is applied, so
 * initialising earlier creates a client with the placeholder options and the
 * server loses `ignoreErrors`, `beforeSend` and the custom tags.
 * @param {Function} apply Server initialiser exported by `./server`.
 * @returns {void}
 */
export const initServerSentry = (apply) => {
  setImmediate(apply);
};

const applyConfig = (config) => {
  const errorHandler = (error) =>
    Sentry.load().then((mod) => mod.captureException(error));

  if (__CLIENT__ && window?.env?.RAZZLE_SENTRY_DSN) {
    config.settings.errorHandlers.push(errorHandler);
  }
  config.settings.sentryOptions = (libraries) => {
    return {
      // dsn: 'https://key@sentry.io/1',
      // environment: 'production',
      // release: '1.2.3',
      // serverName: 'volto',
      // tags: {
      //   site: 'foo.bar',
      //   app: 'test_app',
      //   logger: 'volto',
      // },
      // extras: {
      //   key: 'value',
      // },
      // integrations: [
      //   new CaptureConsole({
      //     levels: ['error'],
      //   }),
      // ],
    };
  };
  config.settings.storeExtenders = [
    ...(config.settings.storeExtenders || []),
    (stack) => [crashReporter, ...stack],
  ];

  if (__SERVER__) {
    config.settings.expressMiddleware = [
      require('./tracing').tracingMiddleware,
      ...(config.settings.expressMiddleware || []),
    ];
    initServerSentry(require('./server').default);
  }

  if (__CLIENT__ && window?.env?.RAZZLE_SENTRY_DSN) {
    loadSentry();
  }

  // check if we have __SENTRY__ otherwise we break storybook
  if (typeof __SENTRY__ !== 'undefined' && __SENTRY__.SENTRY_DSN) {
    loadSentry();
  }

  return config;
};

export default applyConfig;
