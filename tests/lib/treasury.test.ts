import { describe, expect, it } from 'vitest';
import { createTreasury } from '../../src/lib/treasury';

const uuid = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const payment = { number: 3, playerUuid: uuid, amount: '1500.25', memo: 'PayMe P-3', idempotencyKey: 'PayMe-transfer-P-3-r1-abc' };

/** A Treasury whose API gives this answer, or fails to answer with this error. */
function answering(answer: { status: number; body?: string; headers?: Record<string, string> } | Error) {
	const calls: { url: string; init: RequestInit | undefined }[] = [];
	const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(url), init });
		if (answer instanceof Error) throw answer;
		return new Response(answer.body ?? null, { status: answer.status, headers: answer.headers });
	};
	return { calls, treasury: createTreasury('jwt-key', fetcher as typeof fetch) };
}

function refusing(status: number, error: string, message: string) {
	return answering({ status, body: JSON.stringify({ error, message }) }).treasury.pay(payment);
}

describe('Paying through the Treasury', () => {
	it("transfers the amount to the player's UUID with the memo and Idempotency-Key in one request, giving the transaction", async () => {
		const { calls, treasury } = answering({ status: 200, body: '{"txnId":42,"fromAccountId":7,"toAccountId":9,"amount":"1500.25"}' });

		expect(await treasury.pay(payment)).toEqual({ outcome: 'paid', txnId: 42 });
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe('https://api.democracycraft.net/economy/api/v1/transfers/to-player');
		expect(calls[0].init).toMatchObject({
			method: 'POST',
			headers: { Authorization: 'Bearer jwt-key', 'Content-Type': 'application/json', 'Idempotency-Key': 'PayMe-transfer-P-3-r1-abc' },
			redirect: 'error'
		});
		expect(JSON.parse(String(calls[0].init?.body))).toEqual({ toPlayerUuid: uuid, amount: '1500.25', memo: 'PayMe P-3' });
	});

	it('counts as paid without a transaction when the answer names none', async () => {
		expect(await answering({ status: 200, body: 'ok' }).treasury.pay(payment)).toEqual({ outcome: 'paid', txnId: null });
	});

	it('takes a shortfall, a spending limit or a needed authorizer as a refusal that rules out an earlier transfer with the key', async () => {
		const refusals: [number, string, string][] = [
			[422, 'INSUFFICIENT_FUNDS', 'Source account has insufficient funds.'],
			[403, 'SPENDING_LIMIT_EXCEEDED', 'Over the limit.'],
			[403, 'AUTHORIZATION_REQUIRED', 'Needs an authorizer.']
		];
		for (const [status, error, message] of refusals) {
			expect(await refusing(status, error, message)).toEqual({
				outcome: 'refused',
				error: { code: 'treasury-refused', number: 3, reason: `${message} (${error}).` },
				rulesOutEarlier: true
			});
		}
	});

	it('takes any other refusal as saying nothing about an earlier transfer', async () => {
		const refusals: [number, string, string][] = [
			[404, 'ACCOUNT_NOT_FOUND', 'The target player has no personal account.'],
			[409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key reused with a different request body.'],
			[403, 'FORBIDDEN', 'This key type cannot transfer through this endpoint.'],
			[401, 'TOKEN_EXPIRED', 'Token has expired.']
		];
		for (const [status, error, message] of refusals) {
			expect(await refusing(status, error, message)).toEqual({
				outcome: 'refused',
				error: { code: 'treasury-refused', number: 3, reason: `${message} (${error}).` },
				rulesOutEarlier: false
			});
		}
		expect(await answering({ status: 403, body: 'Forbidden' }).treasury.pay(payment)).toEqual({
			outcome: 'refused',
			error: { code: 'treasury-refused', number: 3, reason: 'HTTP 403.' },
			rulesOutEarlier: false
		});
		expect(await answering({ status: 429, body: '{"error":"RATE_LIMITED"}', headers: { 'Retry-After': '20' } }).treasury.pay(payment)).toEqual({
			outcome: 'refused',
			error: { code: 'treasury-rate-limited', number: 3, retryAfterSeconds: 20 },
			rulesOutEarlier: false
		});
	});

	it('cuts a long reason short', async () => {
		const answer = await refusing(400, 'BAD', 'x'.repeat(1000));

		expect(answer.outcome === 'refused' && answer.error.code === 'treasury-refused' && answer.error.reason.length).toBe(302);
	});

	it('treats a server error, timeout or no answer as unknown, since the transfer may have gone through', async () => {
		for (const status of [500, 502, 408, 425]) {
			expect(await answering({ status, body: 'busy' }).treasury.pay(payment)).toEqual({
				outcome: 'unknown',
				error: { code: 'treasury-unreachable', number: 3, detail: `HTTP ${status}: busy` }
			});
		}
		expect(await answering(new TypeError('fetch failed', { cause: new Error('ECONNRESET') })).treasury.pay(payment)).toEqual({
			outcome: 'unknown',
			error: { code: 'treasury-unreachable', number: 3, detail: 'TypeError: fetch failed: ECONNRESET' }
		});
	});
});
