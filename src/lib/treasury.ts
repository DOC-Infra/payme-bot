import type { PayMeError, Treasury, TreasuryAnswer, TreasuryPayment } from '../core';

type Fetch = typeof fetch;

const transferUrl = 'https://api.democracycraft.net/economy/api/v1/transfers/to-player';
const timeoutMs = 15_000;
const maxReasonLength = 300;
/**
 * Refusals the Treasury only gives after looking for an earlier transfer with the same Idempotency-Key and finding none, as
 * `status error`. A refusal that is not among them, like a rejected key or a player without an account, comes before that look and
 * says nothing about an earlier transfer.
 */
const rulesOutEarlier = new Set(['422 INSUFFICIENT_FUNDS', '403 SPENDING_LIMIT_EXCEEDED', '403 AUTHORIZATION_REQUIRED']);

/**
 * The Treasury REST API's transfer to a player, which pays from the account of the key: a government key issued in-game with
 * /treasuryapi pays from its department account.
 */
export function createTreasury(apiKey: string, fetcher: Fetch = fetch): Treasury {
	return { pay: (payment) => pay(apiKey, payment, fetcher) };
}

async function pay(apiKey: string, payment: TreasuryPayment, fetcher: Fetch): Promise<TreasuryAnswer> {
	const { number, playerUuid, amount, memo, idempotencyKey } = payment;
	let response: Response;
	try {
		response = await fetcher(transferUrl, {
			method: 'POST',
			headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
			body: JSON.stringify({ toPlayerUuid: playerUuid, amount, memo }),
			signal: AbortSignal.timeout(timeoutMs),
			// A redirect would send the key somewhere else.
			redirect: 'error'
		});
	} catch (error) {
		// Node puts the network error, like ECONNRESET, in the cause.
		const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : '';
		return unknown(number, `${String(error)}${cause}`);
	}
	if (response.ok) return { outcome: 'paid', txnId: await transactionId(response) };
	if (isRefusal(response.status)) return refusal(number, response);
	return unknown(number, `HTTP ${response.status}: ${truncate(await response.text().catch(() => ''))}`);
}

/** A 4xx is the Treasury saying no before any money moves, except a timeout (408) or too early (425), which say nothing. */
function isRefusal(status: number): boolean {
	return status >= 400 && status < 500 && status !== 408 && status !== 425;
}

function unknown(number: number, detail: string): TreasuryAnswer {
	return { outcome: 'unknown', error: { code: 'treasury-unreachable', number, detail } };
}

/** Errors come as `{ "error": "SNAKE_CASE_CODE", "message": "..." }`. */
async function refusal(number: number, response: Response): Promise<TreasuryAnswer> {
	if (response.status === 429) {
		const seconds = Number(response.headers.get('Retry-After'));
		const retryAfterSeconds = Number.isInteger(seconds) && seconds > 0 ? seconds : null;
		return { outcome: 'refused', error: { code: 'treasury-rate-limited', number, retryAfterSeconds }, rulesOutEarlier: false };
	}
	const body = (await response.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
	const message = typeof body?.message === 'string' && body.message.trim() ? body.message.trim() : null;
	const code = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
	const error: PayMeError = { code: 'treasury-refused', number, reason: `${truncate(message ? `${message} (${code})` : code)}.` };
	return { outcome: 'refused', error, rulesOutEarlier: rulesOutEarlier.has(`${response.status} ${code}`) };
}

/** A transfer answers `{ "txnId": 123, ... }`. */
async function transactionId(response: Response): Promise<number | null> {
	const body = (await response.json().catch(() => null)) as { txnId?: unknown } | null;
	return typeof body?.txnId === 'number' && Number.isSafeInteger(body.txnId) ? body.txnId : null;
}

function truncate(text: string): string {
	return text.length > maxReasonLength ? `${text.slice(0, maxReasonLength)}…` : text;
}
