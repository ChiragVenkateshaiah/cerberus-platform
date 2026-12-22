// AWS Signature Version 4 for one POST with a body and an empty query string, written
// from the AWS specification (no third-party code, no network import). It uses only
// k6/crypto (HMAC-SHA256 and SHA-256).
//
// signRequest({method, host, path, body, region, service, accessKey, secretKey,
//              sessionToken, now}) returns the headers to send: x-amz-date,
// x-amz-security-token (only when a session token is set) and authorization.
// content-type is signed too, so the caller must send "application/json".
// Signed headers: content-type, host, x-amz-date, x-amz-security-token (when set).
// `now` is a Date or epoch milliseconds, so a test can fix the clock.
// Nothing here logs or returns the secret key.
import crypto from 'k6/crypto';

export const CONTENT_TYPE = 'application/json';

function pad(n) {
  return n < 10 ? `0${n}` : `${n}`;
}

// 20150830T123600Z and 20150830
export function amzDates(now) {
  const d = now instanceof Date ? now : new Date(now);
  const day = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
  const time = `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  return { amzDate: `${day}T${time}Z`, day };
}

function hmac(key, data) {
  return crypto.hmac('sha256', key, data, 'binary'); // an ArrayBuffer, usable as the next key
}

export function signingKey(secretKey, day, region, service) {
  const kDate = hmac(`AWS4${secretKey}`, day);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

export function signRequest(p) {
  const { amzDate, day } = amzDates(p.now === undefined ? new Date() : p.now);
  const body = p.body || '';
  const headers = { 'content-type': CONTENT_TYPE, host: p.host, 'x-amz-date': amzDate };
  if (p.sessionToken) headers['x-amz-security-token'] = p.sessionToken;
  const names = Object.keys(headers).sort(); // lower case already; sorted by name
  const canonicalHeaders = names.map((n) => `${n}:${String(headers[n]).trim()}\n`).join('');
  const signedHeaders = names.join(';');
  const canonical = [
    p.method,
    p.path, // already URI-encoded; /score needs no encoding
    '', // empty canonical query string
    canonicalHeaders,
    signedHeaders,
    crypto.sha256(body, 'hex'),
  ].join('\n');
  const scope = `${day}/${p.region}/${p.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, crypto.sha256(canonical, 'hex')].join('\n');
  const signature = crypto.hmac(
    'sha256', signingKey(p.secretKey, day, p.region, p.service), toSign, 'hex');
  const out = {
    'x-amz-date': amzDate,
    authorization:
      `AWS4-HMAC-SHA256 Credential=${p.accessKey}/${scope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (p.sessionToken) out['x-amz-security-token'] = p.sessionToken;
  return out;
}
