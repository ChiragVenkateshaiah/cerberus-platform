// Latency test of the rules fraud API (ADR 0032 Decision 7, task 18.7). Signs every
// request with SigV4 (sigv4.js) and posts one payment body to POST /score.
//
// Environment (-e or the process environment): API_URL (https://<host>, no path; http
// only for 127.0.0.1 or localhost, for the offline test), PHASE (warm or cold, default
// warm), AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN (optional),
// AWS_REGION (default ca-central-1), RATE (requests a second, default 50, at most 100:
// the stage throttle), DURATION (default 5m), WARMUP (default 60s), PAYLOADS_FILE (a
// JSON list of request bodies), SUMMARY_OUT (a file; default stdout).
//
// warm: scenario warmup (constant arrival rate, tag phase:warmup, no threshold), then
// scenario measure from WARMUP on (tag phase:measure). cold: one request, tag phase:cold.
// The summary is counts and client percentiles only. The script never logs a
// credential, the URL, a body or a response.
import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';
import { SharedArray } from 'k6/data';
import { Counter } from 'k6/metrics';
import { signRequest, CONTENT_TYPE } from './sigv4.js';

const phase = __ENV.PHASE || 'warm';
if (phase !== 'warm' && phase !== 'cold') throw new Error('PHASE must be warm or cold');

const apiUrl = __ENV.API_URL || '';
const m = /^(https?):\/\/([^/?#]+)\/?$/.exec(apiUrl);
if (!m) throw new Error('API_URL must be https://<host> with no path');
const scheme = m[1];
const host = m[2];
if (scheme !== 'https' && !(scheme === 'http' && /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host))) {
  throw new Error('API_URL must be https (http only for a local test server)');
}
const base = `${scheme}://${host}`;
const PATH = '/score';

const accessKey = __ENV.AWS_ACCESS_KEY_ID;
const secretKey = __ENV.AWS_SECRET_ACCESS_KEY;
const sessionToken = __ENV.AWS_SESSION_TOKEN || '';
if (!accessKey || !secretKey) throw new Error('AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are required');
const region = __ENV.AWS_REGION || 'ca-central-1';

const rate = Number(__ENV.RATE || 50);
if (!Number.isInteger(rate) || rate < 1 || rate > 100) throw new Error('RATE must be an integer from 1 to 100');
const duration = __ENV.DURATION || '5m';
const warmup = __ENV.WARMUP || '60s';
for (const d of [duration, warmup]) {
  if (!/^[1-9]\d*[smh]$/.test(d)) throw new Error('DURATION and WARMUP must look like 90s, 5m or 1h');
}

const bodies = new SharedArray('bodies', function () {
  const list = JSON.parse(open(__ENV.PAYLOADS_FILE));
  if (!Array.isArray(list) || list.length === 0) throw new Error('PAYLOADS_FILE must be a non-empty JSON list');
  return list.map((b) => (typeof b === 'string' ? b : JSON.stringify(b)));
});

const KEYS = ['end_to_end_id', 'score', 'decision', 'reasons', 'rules_version', 'snapshot_id'];
const badBody = new Counter('bad_body'); // a 200 whose body lacks a key

const shape = { executor: 'constant-arrival-rate', rate, timeUnit: '1s', preAllocatedVUs: 20, maxVUs: 100 };
const scenarios = phase === 'cold'
  ? { cold: { executor: 'shared-iterations', vus: 1, iterations: 1, maxDuration: '60s', tags: { phase: 'cold' } } }
  : {
      warmup: { ...shape, duration: warmup, tags: { phase: 'warmup' } },
      measure: { ...shape, duration, startTime: warmup, tags: { phase: 'measure' } },
    };

// The one failure threshold is on the measure phase. The other entries always pass:
// k6 keeps a tagged sub-metric for the summary only when a threshold names it.
export const options = {
  scenarios,
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(50)', 'p(90)', 'p(95)', 'p(99)'],
  thresholds: {
    'http_req_failed{phase:measure}': ['rate<0.01'],
    'http_req_failed{phase:cold}': ['rate>=0'],
    'http_req_duration{phase:measure}': ['max>=0'],
    'http_req_duration{phase:cold}': ['max>=0'],
    'http_reqs{phase:measure}': ['count>=0'],
    'http_reqs{phase:cold}': ['count>=0'],
    'dropped_iterations{phase:measure}': ['count>=0'],
    'bad_body{phase:measure}': ['count>=0'],
    'bad_body{phase:cold}': ['count>=0'],
  },
};

export default function () {
  const body = bodies[exec.scenario.iterationInTest % bodies.length];
  const signed = signRequest({
    method: 'POST', host, path: PATH, body, region, service: 'execute-api',
    accessKey, secretKey, sessionToken, now: Date.now(),
  });
  const res = http.post(`${base}${PATH}`, body, {
    headers: { 'content-type': CONTENT_TYPE, ...signed },
    tags: { name: 'POST /score' },
  });
  const ok = check(res, { 'status 200': (r) => r.status === 200 });
  if (ok) {
    const good = check(res, {
      'has the six keys': (r) => {
        try {
          const o = r.json();
          return KEYS.every((k) => Object.prototype.hasOwnProperty.call(o, k));
        } catch (e) {
          return false;
        }
      },
    });
    if (!good) badBody.add(1);
  }
}

function sub(data, name, phaseTag) {
  const entry = data.metrics[`${name}{phase:${phaseTag}}`];
  return entry ? entry.values : null;
}

export function handleSummary(data) {
  const tag = phase === 'cold' ? 'cold' : 'measure';
  const dur = sub(data, 'http_req_duration', tag);
  const failed = sub(data, 'http_req_failed', tag);
  const reqs = sub(data, 'http_reqs', tag);
  const dropped = sub(data, 'dropped_iterations', tag);
  const bad = sub(data, 'bad_body', tag);
  const out = {
    phase,
    requests: reqs ? reqs.count : 0,
    failures: (failed ? failed.passes : 0) + (bad ? bad.count : 0),
    dropped_iterations: dropped ? dropped.count : 0,
    client_p50_ms: dur ? dur['p(50)'] : null,
    client_p95_ms: dur ? dur['p(95)'] : null,
    client_p99_ms: dur ? dur['p(99)'] : null,
  };
  const text = JSON.stringify(out, null, 2) + '\n';
  return __ENV.SUMMARY_OUT ? { [__ENV.SUMMARY_OUT]: text } : { stdout: text };
}
