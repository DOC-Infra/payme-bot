import type { PayMeError, Treasury, TreasuryPayment } from '../core';

type Fetch = typeof fetch;

const baseUrl = 'https://api.democracycraft.net/economy';
const timeoutMs = 15_000;
const maxReasonLength = 300;
/** Answers that leave it unknown whether the payment went through: a timeout, a conflict with one in progress, or too early. */
const uncertainStatuses = new Set([408, 409, 425]);

/** The Treasury REST API's government payroll, authenticated with a key issued in-game with /treasuryapi. */
export function createTreasury(apiKey: string, fetcher: Fetch = fetch): Treasury {
	return { pay: (payment) => pay(apiKey, payment, fetcher) };
}

async function pay(apiKey: string, payment: TreasuryPayment, fetcher: Fetch): Promise<PayMeError | null> {
	const { number, playerUuid, amount, idempotencyKey } = payment;
	let response: Response;
	try {
		response = await fetcher(`${baseUrl}/api/v1/government/payroll/${encodeURIComponent(playerUuid)}/pay`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
			body: JSON.stringify({ amount }),
			signal: AbortSignal.timeout(timeoutMs),
			// A redirect would send the key somewhere else.
			redirect: 'error'
		});
	} catch (error) {
		return { code: 'treasury-unreachable', number, detail: failureDetail(error) };
	}
	if (response.ok) return null;
	if (response.status === 429) return { code: 'treasury-rate-limited', number, retryAfterSeconds: retryAfter(response) };
	if (response.status >= 500 || uncertainStatuses.has(response.status) || response.status < 400) {
		return { code: 'treasury-unreachable', number, detail: `HTTP ${response.status}: ${await bodyText(response)}` };
	}
	return { code: 'treasury-refused', number, reason: await refusalReason(response) };
}

/** Why fetch failed: Node puts the network error, like ECONNRESET, in its cause. */
function failureDetail(error: unknown): string {
	const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : '';
	return `${String(error)}${cause}`;
}

async function bodyText(response: Response): Promise<string> {
	const text = await response.text().catch(() => '');
	return text.length > maxReasonLength ? `${text.slice(0, maxReasonLength)}…` : text;
}

function retryAfter(response: Response): number | null {
	const seconds = Number(response.headers.get('Retry-After'));
	return Number.isInteger(seconds) && seconds > 0 ? seconds : null;
}

/** Errors come as `{ "error": "SNAKE_CASE_CODE", "message": "..." }`. */
async function refusalReason(response: Response): Promise<string> {
	const body = (await response.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
	const message = typeof body?.message === 'string' && body.message.trim() ? body.message.trim() : null;
	const code = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
	const reason = message ? `${message} (${code})` : code;
	return `${reason.length > maxReasonLength ? `${reason.slice(0, maxReasonLength)}…` : reason}.`;
}
