// Shared setup for the integration tests (roles, places). They drive the real API handlers against Firestore.
//
// By default they refuse to run unless FIRESTORE_EMULATOR_HOST points at the local Firestore emulator, so a
// stray run can never write to the production project (aifuels-labs). `npm run test:int:emu` starts the
// emulator, runs them, and stops it. To run against a real project on purpose, set INT_ALLOW_REAL_FIRESTORE=1
// and GCP_SA_JSON for that project.
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Firestore } from '@google-cloud/firestore';
import { fs } from '../../api/_lib/accounts';

export const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
if (!EMULATOR && process.env.INT_ALLOW_REAL_FIRESTORE !== '1') {
  throw new Error('Integration tests need the Firestore emulator (npm run test:int:emu). Set INT_ALLOW_REAL_FIRESTORE=1 to run them against a real project.');
}
if (EMULATOR) {
  // fs() uses GCP_SA_JSON when it is set; drop it so the emulator is always the target, under a demo project id.
  delete process.env.GCP_SA_JSON;
  process.env.GCP_PROJECT = process.env.GCLOUD_PROJECT || 'demo-stockbolo';
}

// The Firestore the tests hand to the API handlers. fs() builds a REST client (preferRest), which still asks
// for Google credentials under the emulator; the default gRPC client honours FIRESTORE_EMULATOR_HOST without any.
export const testDb = (): Firestore => EMULATOR ? new Firestore({ projectId: process.env.GCP_PROJECT }) : fs();

export const run = Date.now().toString(36);
export type Who = { email: string; name: string; picture: string; sub: string };
export const who = (n: string): Who => ({ email: `${n}.${run}@test.stockbolo.invalid`, name: `Test ${n}`, picture: '', sub: n });

// A minimal req/res pair for the handlers' exported `handle` functions.
export function exchange(url: string, body?: any) {
  let out = '';
  const res: any = { statusCode: 200, setHeader() {}, end(s: string) { out = s; } };
  const req = { url, method: body ? 'POST' : 'GET', headers: {}, body: body || {} };
  return { req, res, result: () => ({ status: res.statusCode as number, ...JSON.parse(out || '{}') }) };
}

// One check = one reported sub-test, so a failure names the rule that broke.
export const check = (t: TestContext, label: string, fn: () => unknown) => t.test(label, async () => { await fn(); });
export const status = (t: TestContext, label: string, got: { status: number; error?: string }, want: number) =>
  check(t, label, () => assert.equal(got.status, want, got.error));
