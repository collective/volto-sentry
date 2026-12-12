import http from 'http';
import * as Sentry from '@sentry/node';
import config from '@plone/volto/registry';
import { tracingMiddleware, withTracing } from './tracing';

const DSN = 'http://key@localhost/1';
const VISITOR_TRACE = '771a43a4192642f0b136d5159a501700';

const listen = (handler) =>
  new Promise((resolve) => {
    const server = http.createServer(handler).listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}` });
    });
  });

const get = (url, headers = {}) =>
  new Promise((resolve, reject) => {
    http
      .get(url, { headers }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      })
      .on('error', reject);
  });

describe('withTracing', () => {
  beforeEach(() => {
    config.settings = {
      internalApiPath: 'http://backend:80/Plone',
      apiPath: 'https://example.org',
    };
  });

  afterEach(() => {
    delete process.env.RAZZLE_SENTRY_TRACES_SAMPLE_RATE;
    vi.restoreAllMocks();
  });

  it('is off by default and sends the trace to no host', () => {
    expect(withTracing({ dsn: DSN })).toEqual({
      dsn: DSN,
      tracePropagationTargets: [],
    });
  });

  it('takes the sample rate from the environment', () => {
    process.env.RAZZLE_SENTRY_TRACES_SAMPLE_RATE = '0.25';
    const options = withTracing({ tracesSampleRate: 1 });
    expect(options.tracesSampleRate).toBe(0.25);
    expect(options.tracePropagationTargets).toEqual([
      'http://backend/Plone',
      'https://example.org/',
    ]);
  });

  it('is off with a malformed sample rate', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const rate of ['abc', '1.5', '-1']) {
      process.env.RAZZLE_SENTRY_TRACES_SAMPLE_RATE = rate;
      expect(withTracing({})).toEqual({ tracePropagationTargets: [] });
    }
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('keeps the options of the project', () => {
    const own = { name: 'Own' };
    const options = {
      tracesSampler: () => 1,
      tracePropagationTargets: ['other'],
    };
    const result = withTracing({ ...options, integrations: [own] });
    expect(result.tracePropagationTargets).toEqual(['other']);
    expect(result.integrations.map(({ name }) => name)).toEqual([
      'Own',
      'Http',
    ]);
    const { integrations } = withTracing({
      ...options,
      integrations: (defaults) => [...defaults, own],
    });
    expect(
      integrations([{ name: 'Http' }, { name: 'A' }]).map(({ name }) => name),
    ).toEqual(['A', 'Own', 'Http']);
  });
});

describe('tracingMiddleware', () => {
  const received = [];
  let events = [];
  let plone, other, volto;

  beforeAll(async () => {
    plone = await listen((req, res) => {
      received.push({ host: 'plone', headers: req.headers });
      res.end('{}');
    });
    other = await listen((req, res) => {
      received.push({ host: 'other', headers: req.headers });
      res.end('{}');
    });
    config.settings = { internalApiPath: `${plone.url}/Plone` };
    Sentry.init(
      withTracing({
        dsn: DSN,
        tracesSampleRate: 1,
        beforeSend: (event) => {
          events.push(event);
          return null;
        },
        beforeSendTransaction: (event) => {
          events.push(event);
          return null;
        },
      }),
    );
    const render = async (req, res) => {
      const path = req.url.split('?')[0];
      if (path !== '/ok') {
        await get(`${plone.url}/Plone${path}`);
        await get(`${other.url}/api`);
      }
      if (path === '/broken') {
        Sentry.captureException(new Error('broken'));
        res.statusCode = 500;
      }
      res.end('page');
    };
    volto = await listen((req, res) => {
      // As Express does.
      req.originalUrl = req.url;
      tracingMiddleware(req, res, () => render(req, res));
    });
  });

  afterAll(async () => {
    [plone, other, volto].forEach(({ server }) => server.close());
    await Sentry.close();
  });

  beforeEach(() => {
    received.length = 0;
    events = [];
  });

  // The request of the test itself is not part of a transaction.
  const visit = async (path, headers) => {
    const status = await get(`${volto.url}${path}`, headers);
    await Sentry.flush();
    return status;
  };

  it('continues the trace in Plone only', async () => {
    await visit('/news?a=b');
    const [event] = events;
    expect(event.type).toBe('transaction');
    expect(event.transaction).toBe('/news');
    expect(event.contexts.trace).toMatchObject({
      op: 'http.server',
      status: 'ok',
    });
    const spans = JSON.parse(JSON.stringify(event.spans));
    expect(spans.map((span) => span.description)).toEqual([
      `GET ${plone.url}/Plone/news`,
      `GET ${other.url}/api`,
    ]);
    const [toPlone, toOther] = received;
    expect(toPlone.headers['sentry-trace']).toBe(
      `${event.contexts.trace.trace_id}-${spans[0].span_id}-1`,
    );
    expect(toPlone.headers.baggage).toContain('sentry-sampled=true');
    expect(toOther.headers).not.toHaveProperty('sentry-trace');
    expect(toOther.headers).not.toHaveProperty('baggage');
  });

  it('does not follow the trace of a visitor', async () => {
    await visit('/news', {
      'sentry-trace': `${VISITOR_TRACE}-b72fa28504b07285-1`,
      baggage: `sentry-trace_id=${VISITOR_TRACE}`,
    });
    expect(events[0].contexts.trace.trace_id).not.toBe(VISITOR_TRACE);
    expect(JSON.stringify(received)).not.toContain(VISITOR_TRACE);
  });

  it('keeps simultaneous requests apart', async () => {
    await Promise.all(['/a', '/b', '/c'].map((path) => visit(path)));
    expect(events.map(({ transaction }) => transaction).sort()).toEqual([
      '/a',
      '/b',
      '/c',
    ]);
    for (const { transaction, spans } of events) {
      expect(JSON.parse(JSON.stringify(spans[0])).description).toBe(
        `GET ${plone.url}/Plone${transaction}`,
      );
    }
  });

  it('has errors in the same trace', async () => {
    expect(await visit('/broken')).toBe(500);
    const error = events.find(({ type }) => !type);
    const transaction = events.find(({ type }) => type === 'transaction');
    expect(transaction.contexts.trace.status).toBe('internal_error');
    expect(error.contexts.trace.trace_id).toBe(
      transaction.contexts.trace.trace_id,
    );
  });

  it('leaves out the code in a password reset link', async () => {
    await visit('/nl/passwordreset/0123456789abcdef?userid=jane');
    expect(events[0].transaction).toBe('/nl/passwordreset/[Filtered]');
  });

  it('skips the health check', async () => {
    expect(await visit('/ok')).toBe(200);
    expect(events).toEqual([]);
  });
});
