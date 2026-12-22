// Test driver: signs every case of VECTOR_FILE with launch/k6/sigv4.js and prints the
// results as JSON on stdout. One iteration, no request. Used by test_fraud_k6.py.
import { signRequest } from '../../k6/sigv4.js';

const vector = JSON.parse(open(__ENV.VECTOR_FILE));

export const options = { vus: 1, iterations: 1 };

export default function () {}

export function handleSummary() {
  const out = {};
  for (const c of vector.cases) out[c.name] = signRequest(c.input);
  return { stdout: JSON.stringify(out) };
}
