import { describe, expect, it } from 'vitest';
import { createTreasury } from '../../src/lib/treasury';

const payment = { number: 3, playerUuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', amount: '1500.25', idempotencyKey: 'payme-guild-P-3-r1' };

function answering(status: number, body: string | null, headers: Record<string, string> = {}) {
	const calls: { url: string; init: RequestInit | undefined }[] = [];
	const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(url), init });
		return new Response(body, { status, headers });
	};
	return { calls, treasury: createTreasury('jwt-key', fetcher as typeof fetch) };
}

describe('Paying through the Treasury', () => {
	it("posts the amount as a decimal string to the player's payroll pay endpoint, with the key and Idempotency-Key", async () => {
		const { calls, treasury } = answering(200, '{"transactionId":42}');

		expect(await treasury.pay(payment)).toBeNull();
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe('https://api.democracycraft.net/economy/api/v1/government/payroll/069a79f4-44e9-4726-a5be-fca90e38aaf5/pay');
		expect(calls[0].init).toMatchObject({
			method: 'POST',
			headers: { Authorization: 'Bearer jwt-key', 'Content-Type': 'application/json', 'Idempotency-Key': 'payme-guild-P-3-r1' },
			body: '{"amount":"1500.25"}',
			redirect: 'error'
		});
	});

	it("gives the Treasury's reason when it refuses", async () => {
		const { treasury } = answering(400, '{"error":"INSUFFICIENT_FUNDS","message":"Not enough money"}');

		expect(await treasury.pay(payment)).toEqual({ code: 'treasury-refused', number: 3, reason: 'Not enough money (INSUFFICIENT_FUNDS).' });
	});

	it('falls back to the status when a refusal has no error envelope', async () => {
		const { treasury } = answering(403, 'Forbidden');

		expect(await treasury.pay(payment)).toEqual({ code: 'treasury-refused', number: 3, reason: 'HTTP 403.' });
	});

	it('cuts a long reason short', async () => {
		const { treasury } = answering(400, JSON.stringify({ error: 'BAD', message: 'x'.repeat(1000) }));

		const answer = await treasury.pay(payment);
		expect(answer?.code === 'treasury-refused' && answer.reason.length).toBe(302);
	});

	it('says how long to wait when rate limited', async () => {
		const { treasury } = answering(429, '{"error":"RATE_LIMITED","message":"Slow down"}', { 'Retry-After': '20' });

		expect(await treasury.pay(payment)).toEqual({ code: 'treasury-rate-limited', number: 3, retryAfterSeconds: 20 });
	});

	it('treats a server error, timeout, conflict, redirect or no answer as unknown, since the payment may have gone through', async () => {
		const failing = (async () => {
			throw new TypeError('fetch failed');
		}) as typeof fetch;

		for (const status of [502, 408, 409, 425, 302]) {
			expect(await answering(status, 'busy').treasury.pay(payment)).toEqual({
				code: 'treasury-unreachable',
				number: 3,
				detail: `HTTP ${status}: busy`
			});
		}
		expect(await createTreasury('jwt-key', failing).pay(payment)).toEqual({
			code: 'treasury-unreachable',
			number: 3,
			detail: 'TypeError: fetch failed'
		});
	});
});
