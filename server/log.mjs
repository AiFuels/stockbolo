// @ts-check
// Structured logs for Cloud Logging: one JSON object per line, with a severity Cloud Logging can
// filter on and the request's trace id, so every line of one request groups together.
// Errors carry the Error Reporting event type and their stack, so Error Reporting groups them.

const PROJECT = process.env.GCP_PROJECT || 'aifuels-labs';
const ERROR_TYPE = 'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent';

/** @typedef {'DEBUG' | 'INFO' | 'NOTICE' | 'WARNING' | 'ERROR' | 'CRITICAL'} Severity */

/**
 * The Cloud Trace id from the x-cloud-trace-context header ("TRACE/SPAN;o=1"), in the form Logging expects.
 * @param {import('node:http').IncomingMessage | undefined} req
 * @returns {Record<string, string>}
 */
export function traceFields(req) {
  const h = req?.headers?.['x-cloud-trace-context'];
  const trace = typeof h === 'string' ? h.split('/')[0] : '';
  return /^[0-9a-f]{16,32}$/i.test(trace) ? { 'logging.googleapis.com/trace': `projects/${PROJECT}/traces/${trace}` } : {};
}

/**
 * Write one log line.
 * @param {Severity} severity
 * @param {string} message
 * @param {Record<string, unknown>} [fields]
 * @param {import('node:http').IncomingMessage} [req]
 */
export function log(severity, message, fields = {}, req) {
  const line = JSON.stringify({ severity, message, time: new Date().toISOString(), ...traceFields(req), ...fields });
  (severity === 'ERROR' || severity === 'CRITICAL' ? process.stderr : process.stdout).write(`${line}\n`);
}

/**
 * Log an error so Error Reporting picks it up: the stack is the message, and the ReportedErrorEvent type marks it.
 * @param {unknown} err
 * @param {string} where  a short label for the code path, e.g. 'request' or 'live.upstream'
 * @param {Record<string, unknown>} [fields]
 * @param {import('node:http').IncomingMessage} [req]
 */
export function logError(err, where, fields = {}, req) {
  const e = err instanceof Error ? err : new Error(String(err));
  const context = req ? { httpRequest: { method: req.method, url: req.url } } : undefined;
  log('ERROR', e.stack || e.message, { '@type': ERROR_TYPE, where, ...(context ? { context } : {}), ...fields }, req);
}

/** Wait for stdout and stderr to drain (used at shutdown so the last lines are not lost). */
export function flushLogs() {
  return Promise.all([process.stdout, process.stderr].map((s) => new Promise((ok) => (s.writableNeedDrain ? s.once('drain', ok) : ok(undefined)))));
}
