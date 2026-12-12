# volto-sentry

## Features

A Volto add-on that provides [Sentry.io](https://sentry.io/welcome/) integration.

## Prerequisites
  
  1. In Sentry create a new organization, and add a project to it.
  2. Create an API Token: on the top left corner, click on your name -> API keys and create a new token, "project:write" scope should be selected.

## Buildtime and Runtime
The configuration is done using environment variables:

  * `SENTRY_DSN` - required to enable the feature
  * `SENTRY_URL` - the URL of Sentry
  * `SENTRY_AUTH_TOKEN` - the authentication token for Sentry
  * `SENTRY_ORG` - the name of the organization in Sentry
  * `SENTRY_PROJECT` -the name of the project in Sentry
  * `SENTRY_RELEASE` - release number
  
If these environment variables are configured, when the app is built or starts locally, a new release will be created in Sentry.
The source code and source maps will be uploaded to Sentry, too.
After starting the application, if an error occurs, the errors will be sent to Sentry, and will be linked to the specified release.

## Performance monitoring

Set `RAZZLE_SENTRY_TRACES_SAMPLE_RATE` when Volto starts to the share of requests to trace, from 0 to 1.
Without it (or `tracesSampleRate` or `tracesSampler` in the Sentry options) tracing is off.

  * Each request to the Volto server is a transaction, named after its path, with the requests to the Plone API as
    spans. Errors during the request are part of the same trace.
  * The requests to the Plone API carry the `sentry-trace` and `baggage` headers. With
    [collective.sentry](https://github.com/collective/collective.sentry) 2 in the backend, Plone continues the trace.
    Volto then decides which of these requests are sampled, not the sample rate of the backend.
  * Other hosts do not get these headers. Set `tracePropagationTargets` in the Sentry options to change that.
  * A `sentry-trace` header of a visitor is not followed, as it could force tracing whatever the sample rate.
  * The health check `/ok` is not traced. Requests of the browser are not traced either.

The Sentry SDK never traces requests to the host of the DSN, whatever the port: when you try this on one machine, use
different host names for Sentry and Plone, such as `localhost` and `127.0.0.1`.

## Upgrade

### 2.0.0

Developed and tested against `@plone/volto` 19 (React 18). The add-on API is unchanged: the
`sentryOptions` callback and the SSR helpers (`withSentrySSRErrorHandling`,
`sentrySSRErrorMiddleware`, `captureSSRError`) keep their signatures, so an upgrade needs no code
changes.

- the repository became a pnpm monorepo and the add-on moved to `packages/volto-sentry`, so the
  development workflow is `pnpm install`, `pnpm start`, `pnpm test` and `pnpm build`;
- the Yarn and npm lock files were replaced by `pnpm-lock.yaml` and `pnpm-workspace.yaml`
  (`packageManager: pnpm@10.20.0`).

### 1.x

This version requires `@plone/volto >= 16.0.0.alpha.45` (`sentry` removed from Volto Core).

## Installing the addon

1. If you already have a Volto project, update `package.json`:

   ```json
   "addons": [
      "@plone-collective/volto-sentry"
   ],

   "dependencies": {
      "@plone-collective/volto-sentry": "*"
   }
   ```

1. If not, create one:

   ```
   npm install -g yo @plone/generator-volto
   yo @plone/volto my-volto-project --addon @plone-collective/volto-sentry
   cd my-volto-project
   ```


1. Install new add-ons and restart Volto:

   ```
   yarn
   yarn start
   ```

1. Go to http://localhost:3000

1. Happy editing!
