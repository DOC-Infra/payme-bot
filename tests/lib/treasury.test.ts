import { describe, expect, it } from 'vitest';
import { createTreasury } from '../../src/lib/treasury';

const uuid = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const roster = `https://api.democracycraft.net/economy/api/v1/government/payroll/${uuid}`;
const payment = { number: 3, playerUuid: uuid, amount: '1500.25', idempotencyKey: 'PayMe-P-3-r1-abc' };

interface Answer {
	status: number;
	body?: string | null;
	headers?: Record<string, string>;
}

const rosterSet: Answer = { status: 204 };

/** A Treasury whose API gives each of `answers` in turn: the first to setting the roster amount, the second to the payment. */
function answering(...answers: (Answer | Error)[]) {
	const calls: { method: string | undefined; url: string; init: RequestInit | undefined }[] = [];
	const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
		const answer = answers[calls.length];
		calls.push({ method: init?.method, url: String(url), init });
		if (answer instanceof Error) throw answer;
		return new Response(answer.body ?? null, { status: answer.status, headers: answer.headers });
	};
	return { calls, treasury: createTreasury('jwt-key', fetcher as typeof fetch) };
}

describe('Paying through the Treasury', () => {
	it("sets the player's roster amount to the payment's, then pays it with the Idempotency-Key, giving the transaction", async () => {
		const { calls, treasury } = answering(rosterSet, { status: 200, body: '{"txnId":42}' });

		expect(await treasury.pay(payment)).toEqual({ outcome: 'paid', txnId: 42 });
		expect(calls.map(({ method, url }) => [method, url])).toEqual([
			['PUT', roster],
			['POST', `${roster}/pay`]
		]);
		const common = { body: '{"amount":"1500.25"}', redirect: 'error' };
		expect(calls[0].init).toMatchObject({ ...common, headers: { Authorization: 'Bearer jwt-key', 'Content-Type': 'application/json' } });
		expect(calls[0].init?.headers).not.toHaveProperty('Idempotency-Key');
		expect(calls[1].init).toMatchObject({
			...common,
			headers: { Authorization: 'Bearer jwt-key', 'Content-Type': 'application/json', 'Idempotency-Key': 'PayMe-P-3-r1-abc' }
		});
	});

	it('counts as paid without a transaction when the answer names none', async () => {
		expect(await answering(rosterSet, { status: 200, body: 'ok' }).treasury.pay(payment)).toEqual({ outcome: 'paid', txnId: null });
	});

	it('sends no payment when the roster amount cannot be set, which never rules out an earlier payment', async () => {
		const refused = answering({ status: 404, body: '{"error":"NOT_FOUND","message":"Record not found."}' });
		const down = answering({ status: 502, body: 'Bad Gateway' });
		const failing = answering(new TypeError('fetch failed', { cause: new Error('ECONNRESET') }));

		expect(await refused.treasury.pay(payment)).toEqual({
			outcome: 'refused',
			error: { code: 'treasury-refused', number: 3, reason: 'Record not found. (NOT_FOUND).' },
			rulesOutEarlier: false
		});
		expect(await down.treasury.pay(payment)).toEqual({
			outcome: 'refused',
			error: { code: 'treasury-not-ready', number: 3, detail: 'HTTP 502: Bad Gateway' },
			rulesOutEarlier: false
		});
		expect(await failing.treasury.pay(payment)).toEqual({
			outcome: 'refused',
			error: { code: 'treasury-not-ready', number: 3, detail: 'TypeError: fetch failed: ECONNRESET' },
			rulesOutEarlier: false
		});
		expect([refused.calls.length, down.calls.length, failing.calls.length]).toEqual([1, 1, 1]);
	});

	it('takes a conflict or a shortfall on the payment as a refusal that rules out an earlier payment with the key', async () => {
		const refusals: [number, string, string][] = [
			[409, 'CONFLICT', 'Check the current state and request key.'],
			[422, 'INSUFFICIENT_FUNDS', 'Source account has insufficient funds.'],
			[403, 'SPENDING_LIMIT_EXCEEDED', 'Over the limit.'],
			[403, 'AUTHORIZATION_REQUIRED', 'Needs an authorizer.'],
			[404, 'ACCOUNT_NOT_FOUND', 'Destination account not found.']
		];
		for (const [status, error, message] of refusals) {
			const { treasury } = answering(rosterSet, { status, body: JSON.stringify({ error, message }) });

			expect(await treasury.pay(payment)).toEqual({
				outcome: 'refused',
				error: { code: 'treasury-refused', number: 3, reason: `${message} (${error}).` },
				rulesOutEarlier: true
			});
		}
	});

	it('takes any other refusal of the payment as saying nothing about an earlier one', async () => {
		const forbidden = answering(rosterSet, { status: 403, body: '{"error":"FORBIDDEN","message":"This key cannot perform that operation."}' });
		const bare = answering(rosterSet, { status: 403, body: 'Forbidden' });
		const limited = answering(rosterSet, { status: 429, body: '{"error":"RATE_LIMITED"}', headers: { 'Retry-After': '20' } });

		expect(await forbidden.treasury.pay(payment)).toEqual({
			outcome: 'refused',
			error: { code: 'treasury-refused', number: 3, reason: 'This key cannot perform that operation. (FORBIDDEN).' },
			rulesOutEarlier: false
		});
		expect(await bare.treasury.pay(payment)).toEqual({
			outcome: 'refused',
			error: { code: 'treasury-refused', number: 3, reason: 'HTTP 403.' },
			rulesOutEarlier: false
		});
		expect(await limited.treasury.pay(payment)).toEqual({
			outcome: 'refused',
			error: { code: 'treasury-rate-limited', number: 3, retryAfterSeconds: 20 },
			rulesOutEarlier: false
		});
	});

	it('cuts a long reason short', async () => {
		const { treasury } = answering(rosterSet, { status: 400, body: JSON.stringify({ error: 'BAD', message: 'x'.repeat(1000) }) });

		const answer = await treasury.pay(payment);
		expect(answer.outcome === 'refused' && answer.error.code === 'treasury-refused' && answer.error.reason.length).toBe(302);
	});

	it('treats a server error, timeout or no answer to the payment as unknown, since it may have gone through', async () => {
		for (const status of [500, 502, 408, 425]) {
			expect(await answering(rosterSet, { status, body: 'busy' }).treasury.pay(payment)).toEqual({
				outcome: 'unknown',
				error: { code: 'treasury-unreachable', number: 3, detail: `HTTP ${status}: busy` }
			});
		}
		expect(await answering(rosterSet, new TypeError('fetch failed')).treasury.pay(payment)).toEqual({
			outcome: 'unknown',
			error: { code: 'treasury-unreachable', number: 3, detail: 'TypeError: fetch failed' }
		});
	});
});
