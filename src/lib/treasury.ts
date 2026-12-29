import type { PayMeError, Treasury, TreasuryAnswer, TreasuryPayment } from '../core';

type Fetch = typeof fetch;
type Refused = Extract<TreasuryAnswer, { outcome: 'refused' }>;

const baseUrl = 'https://api.democracycraft.net/economy';
const timeoutMs = 15_000;
const maxReasonLength = 300;
/**
 * Refusals the Treasury only gives after looking for an earlier payment with the same Idempotency-Key and finding none, as
 * `status error`. A refusal that is not among them, like a rejected key, says nothing about an earlier payment.
 */
const rulesOutEarlier = new Set([
	'409 CONFLICT',
	'422 INSUFFICIENT_FUNDS',
	'403 SPENDING_LIMIT_EXCEEDED',
	'403 AUTHORIZATION_REQUIRED',
	'404 ACCOUNT_NOT_FOUND'
]);

/** The Treasury REST API's government payroll, authenticated with a government key issued in-game with /treasuryapi. */
export function createTreasury(apiKey: string, fetcher: Fetch = fetch): Treasury {
	return { pay: async (payment) => (await setRosterAmount(apiKey, payment, fetcher)) ?? sendPayment(apiKey, payment, fetcher) };
}

/**
 * The Treasury only pays a player the amount its payroll roster holds for them, so that is set to this payment's amount first. It
 * moves no money, and nothing pays from the roster on its own. Null once it is set.
 */
async function setRosterAmount(apiKey: string, { number, playerUuid, amount }: TreasuryPayment, fetcher: Fetch): Promise<Refused | null> {
	const response = await send(apiKey, fetcher, 'PUT', playerUuid, amount);
	if (typeof response !== 'string' && response.ok) return null;
	if (typeof response !== 'string' && isRefusal(response.status)) return { ...(await refusal(number, response)), rulesOutEarlier: false };
	const detail = typeof response === 'string' ? response : `HTTP ${response.status}: ${await bodyText(response)}`;
	return { outcome: 'refused', error: { code: 'treasury-not-ready', number, detail }, rulesOutEarlier: false };
}

async function sendPayment(apiKey: string, payment: TreasuryPayment, fetcher: Fetch): Promise<TreasuryAnswer> {
	const { number, playerUuid, amount, idempotencyKey } = payment;
	const response = await send(apiKey, fetcher, 'POST', `${playerUuid}/pay`, amount, { 'Idempotency-Key': idempotencyKey });
	if (typeof response === 'string') return unknown(number, response);
	if (response.ok) return { outcome: 'paid', txnId: await transactionId(response) };
	if (isRefusal(response.status)) return refusal(number, response);
	return unknown(number, `HTTP ${response.status}: ${await bodyText(response)}`);
}

/** The response, or why there is none. */
async function send(
	apiKey: string,
	fetcher: Fetch,
	method: 'PUT' | 'POST',
	path: string,
	amount: string,
	headers: Record<string, string> = {}
): Promise<Response | string> {
	try {
		return await fetcher(`${baseUrl}/api/v1/government/payroll/${path}`, {
			method,
			headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...headers },
			body: JSON.stringify({ amount }),
			signal: AbortSignal.timeout(timeoutMs),
			// A redirect would send the key somewhere else.
			redirect: 'error'
		});
	} catch (error) {
		// Node puts the network error, like ECONNRESET, in the cause.
		const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : '';
		return `${String(error)}${cause}`;
	}
}

/** A 4xx is the Treasury saying no before any money moves, except a timeout (408) or too early (425), which say nothing. */
function isRefusal(status: number): boolean {
	return status >= 400 && status < 500 && status !== 408 && status !== 425;
}

function unknown(number: number, detail: string): TreasuryAnswer {
	return { outcome: 'unknown', error: { code: 'treasury-unreachable', number, detail } };
}

/** Errors come as `{ "error": "SNAKE_CASE_CODE", "message": "..." }`. */
async function refusal(number: number, response: Response): Promise<Refused> {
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

/** A payment answers `{ "txnId": 123 }`. */
async function transactionId(response: Response): Promise<number | null> {
	const body = (await response.json().catch(() => null)) as { txnId?: unknown } | null;
	return typeof body?.txnId === 'number' && Number.isSafeInteger(body.txnId) ? body.txnId : null;
}

async function bodyText(response: Response): Promise<string> {
	return truncate(await response.text().catch(() => ''));
}

function truncate(text: string): string {
	return text.length > maxReasonLength ? `${text.slice(0, maxReasonLength)}…` : text;
}
