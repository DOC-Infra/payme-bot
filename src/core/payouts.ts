import { randomUUID } from 'node:crypto';
import {
	clearTreasuryPayment,
	insertPayout,
	recordTreasuryPayment,
	recordTreasuryTransaction,
	replaceOpenPayout,
	selectOpenPayout,
	selectPayout,
	selectPayoutsInState,
	settlePayout
} from '../storage/payouts';
import { markSharesPaid, selectUnpaidShares } from '../storage/projects';
import type { Actor } from './actor';
import { overSpentWarning, overTargetWarning } from './appropriation';
import { notice, type Card, type Effect } from './effects';
import { getEmployee } from './employees';
import { changeState } from './lifecycle';
import { getJob } from './jobs';
import { payoutLabel, payoutStateName, payoutTone, requestLabel, shareLabel, type PayoutState } from './labels';
import type { PayMeError } from './errors';
import { fail, succeed, type Outcome } from './outcome';
import type { PayMe } from './payme';
import { requireLeadership } from './permissions';
import { getProject, type Share } from './projects';
import { formatAmount, plainAmount } from './rates';
import { updateReviewCopies, type PaymentRequest } from './requests';
import { employeePayId } from './spending-categories';
import { requestedDisbursementsEffect } from './disbursements';
import { getTask } from './tasks';

export interface PayoutLine {
	requestNumber: number;
	taskId: number;
	jobId: number;
	rate: number;
}

/** A Share frozen into a Payout. */
export interface PayoutShareLine {
	shareId: number;
	projectId: number;
	jobId: number;
	amount: number;
}

export interface Payout {
	number: number;
	employeeUserId: string;
	minecraftName: string;
	total: number;
	state: PayoutState;
	/** 1 when generated, and one more each time it is updated while Open. */
	revision: number;
	lines: PayoutLine[];
	shares: PayoutShareLine[];
	generatedBy: string;
	generatedAt: string;
	settledBy: string | null;
	settledAt: string | null;
	/** The Idempotency-Key of its payment through the Treasury, from just before it was sent. */
	treasuryKey: string | null;
	treasuryPlayerUuid: string | null;
	/** The Treasury's transaction for the payment, when it paid the Payout and said which. */
	treasuryTxnId: number | null;
}

export interface Owed {
	unpaidRequestNumbers: number[];
	estimatedTotal: number;
	unpaidShareIds: number[];
	/** Shares are fixed amounts, so unlike requests their total is exact. */
	sharesTotal: number;
	openPayout: Payout | null;
}

export function getPayout(payMe: PayMe, number: number): Payout | null {
	return selectPayout(payMe.storage, number);
}

export function paidPayouts(payMe: PayMe): Payout[] {
	return selectPayoutsInState(payMe.storage, 'paid');
}

interface Owing {
	approved: PaymentRequest[];
	unpaid: PaymentRequest[];
	openPayouts: Payout[];
	rates: ReadonlyMap<number, number>;
	/** Every Share not yet paid, including those locked in an Open Payout. */
	shares: Share[];
	unpaidShares: Share[];
}

function loadOwing(payMe: PayMe, employeeUserId?: string): Owing {
	const approved = payMe.requests.loadMany({ employeeUserId, states: ['approved'] });
	const openPayouts = loadOpenPayouts(payMe, employeeUserId);
	const unpaid = unpaidRequests(approved, openPayouts);
	const shares = selectUnpaidShares(payMe.storage, employeeUserId);
	const lockedShares = new Set(openPayouts.flatMap((payout) => payout.shares.map((line) => line.shareId)));
	const unpaidShares = shares.filter((share) => !lockedShares.has(share.id));
	return { approved, unpaid, openPayouts, rates: currentRates(payMe, approved), shares, unpaidShares };
}

function loadOpenPayouts(payMe: PayMe, employeeUserId?: string): Payout[] {
	if (employeeUserId === undefined) return selectPayoutsInState(payMe.storage, 'open');
	const open = selectOpenPayout(payMe.storage, employeeUserId);
	return open ? [open] : [];
}

/** A request is unpaid when it is Approved and not locked in an Open Payout. */
function unpaidRequests(requests: readonly PaymentRequest[], openPayouts: readonly Payout[]): PaymentRequest[] {
	const locked = new Set(openPayouts.flatMap((payout) => payout.lines.map((line) => line.requestNumber)));
	return requests.filter((request) => request.state === 'approved' && !locked.has(request.number));
}

/** A Payout line belongs to the lowest-numbered Job the request is eligible under. */
function lineJobId(request: PaymentRequest): number {
	if (request.eligibleJobIds.length === 0) throw new Error(`${requestLabel(request.number)} is eligible under no Job, so it has no Payout line`);
	return Math.min(...request.eligibleJobIds);
}

function currentRates(payMe: PayMe, requests: readonly PaymentRequest[]): Map<number, number> {
	const taskIds = new Set(requests.map((request) => request.taskId));
	return new Map([...taskIds].map((taskId) => [taskId, getTask(payMe, taskId)!.rate]));
}

function rateOf(owing: Owing, request: PaymentRequest): number {
	return owing.rates.get(request.taskId)!;
}

function sumOfRates(lines: readonly { rate: number }[]): number {
	return lines.reduce((sum, line) => sum + line.rate, 0);
}

function sumOfAmounts(lines: readonly { amount: number }[]): number {
	return lines.reduce((sum, line) => sum + line.amount, 0);
}

// Unpaid requests are estimated at current Rates; an Open Payout keeps its frozen total (ADR 0001).
function owedFrom(owing: Owing, employeeUserId: string): Owed {
	const unpaid = owing.unpaid.filter((request) => request.employeeUserId === employeeUserId);
	const shares = owing.unpaidShares.filter((share) => share.employeeUserId === employeeUserId);
	return {
		unpaidRequestNumbers: unpaid.map((request) => request.number),
		estimatedTotal: unpaid.reduce((sum, request) => sum + rateOf(owing, request), 0),
		unpaidShareIds: shares.map((share) => share.id),
		sharesTotal: sumOfAmounts(shares),
		openPayout: owing.openPayouts.find((payout) => payout.employeeUserId === employeeUserId) ?? null
	};
}

/** What everyone is owed together, for the dashboard. */
export interface OwedSummary {
	/** How many Employees are owed requests or Shares not yet in an Open Payout. */
	employees: number;
	/** Unpaid Approved requests at current Rates, plus unpaid Shares, not yet in an Open Payout. */
	total: number;
	/** The part of `total` that is Approved requests at current Rates, and so only an estimate (ADR 0001). */
	estimated: number;
	/** The same, by the Job each would be paid under. A request eligible under no Job counts only in `total`. */
	byJob: ReadonlyMap<number, number>;
	openPayouts: Payout[];
}

export function owedSummary(payMe: PayMe): OwedSummary {
	const owing = loadOwing(payMe);
	const byJob = new Map<number, number>();
	const add = (jobId: number, amount: number) => byJob.set(jobId, (byJob.get(jobId) ?? 0) + amount);
	for (const request of owing.unpaid) if (request.eligibleJobIds.length > 0) add(lineJobId(request), rateOf(owing, request));
	for (const share of owing.unpaidShares) add(share.jobId, share.amount);
	const items = [...owing.unpaid, ...owing.unpaidShares];
	const estimated = owing.unpaid.reduce((sum, request) => sum + rateOf(owing, request), 0);
	return {
		employees: new Set(items.map((item) => item.employeeUserId)).size,
		total: estimated + sumOfAmounts(owing.unpaidShares),
		estimated,
		byJob,
		openPayouts: owing.openPayouts
	};
}

export function owedTo(payMe: PayMe, employeeUserId: string): Owed {
	return owedFrom(loadOwing(payMe, employeeUserId), employeeUserId);
}

export function totalOwed(owed: Owed): number {
	return owed.estimatedTotal + owed.sharesTotal + (owed.openPayout?.total ?? 0);
}

export function generatePayout(payMe: PayMe, actor: Actor, employeeUserId: string): Outcome<Payout> {
	const refused = requireLeadership(payMe, actor);
	if (refused) return refused;
	if (employeeUserId === actor.userId) return fail({ code: 'own-payout' });

	const { storage } = payMe;
	return storage.transaction(() => {
		if (!getEmployee(payMe, employeeUserId)) return fail({ code: 'employee-not-found' });
		const payout = writePayout(payMe, actor, loadOwing(payMe, employeeUserId), employeeUserId);
		if (!payout) return fail({ code: 'nothing-owed' });
		return succeed([payoutEffect(payMe, payout)], payout);
	});
}

/**
 * Generates a Payout for every Employee who is owed something, then shows them all so Leadership can run each Pay Command and
 * mark it paid. An Employee's Open Payout is updated in place to take in everything they are owed now.
 *
 * What the actor is owed themself is left out: their own Payout is neither generated nor shown, so someone else in Leadership pays it.
 */
export function generateAllPayouts(payMe: PayMe, actor: Actor): Outcome<Payout[]> {
	const refused = requireLeadership(payMe, actor);
	if (refused) return refused;

	return payMe.storage.transaction(() => {
		const owing = loadOwing(payMe);
		const owedUserIds = new Set([...owing.approved, ...owing.shares].map((item) => item.employeeUserId));
		const own = owedUserIds.delete(actor.userId) ? 'What you are owed is left for someone else in Leadership to pay.' : '';
		const payouts = [...owedUserIds]
			.flatMap((userId) => writePayout(payMe, actor, owingOf(owing, userId), userId) ?? [])
			.sort((a, b) => a.number - b.number);
		const disbursements = requestedDisbursementsEffect(payMe);
		if (payouts.length === 0) {
			const nobody = own
				? 'Nobody else is owed anything.'
				: disbursements.length
					? 'No Employee is owed anything.'
					: 'Nobody is owed anything.';
			const text = [nobody, own, disbursements.length ? 'Open each Disbursement below for its Pay Command.' : ''].filter(Boolean).join(' ');
			return succeed([{ type: 'private-reply', card: notice(text, 'neutral') }, ...disbursements], payouts);
		}

		const updated = owing.openPayouts.filter((payout) => payout.employeeUserId !== actor.userId).length;
		const generated = payouts.length - updated;
		const total = payouts.reduce((sum, payout) => sum + payout.total, 0);
		const counts = [
			generated ? `generated ${generated} ${generated === 1 ? 'Payout' : 'Payouts'}` : '',
			updated ? `updated ${updated} Open ${updated === 1 ? 'Payout' : 'Payouts'}` : ''
		].filter(Boolean);
		const done = counts.join(' and ');
		const todo = `${formatAmount(total)} to pay in all; run each Pay Command below, then mark it paid.`;
		const summary = [`${done[0].toUpperCase()}${done.slice(1)}.`, todo, own].filter(Boolean).join(' ');
		return succeed(
			[{ type: 'private-reply', card: notice(summary, 'info') }, ...payouts.map((payout) => payoutEffect(payMe, payout)), ...disbursements],
			payouts
		);
	});
}

/** What `loadOwing` found, narrowed to one Employee. */
function owingOf(owing: Owing, employeeUserId: string): Owing {
	const mine = <T extends { employeeUserId: string }>(items: readonly T[]) => items.filter((item) => item.employeeUserId === employeeUserId);
	return {
		...owing,
		approved: mine(owing.approved),
		unpaid: mine(owing.unpaid),
		openPayouts: mine(owing.openPayouts),
		shares: mine(owing.shares),
		unpaidShares: mine(owing.unpaidShares)
	};
}

/**
 * Freezes everything the Employee is owed now, at current Rates, into their Open Payout, or a new one when they have none.
 * Returns null when they are owed nothing.
 */
function writePayout(payMe: PayMe, actor: Actor, owing: Owing, employeeUserId: string): Payout | null {
	const lines = owing.approved.map((request): PayoutLine => ({
		requestNumber: request.number,
		taskId: request.taskId,
		jobId: lineJobId(request),
		rate: rateOf(owing, request)
	}));
	const shares = owing.shares.map(({ id, projectId, jobId, amount }): PayoutShareLine => ({ shareId: id, projectId, jobId, amount }));
	if (lines.length === 0 && shares.length === 0) return null;
	const { minecraftName } = getEmployee(payMe, employeeUserId)!;
	const payout = { employeeUserId, minecraftName, generatedBy: actor.userId, total: sumOfRates(lines) + sumOfAmounts(shares), lines, shares };
	const [open] = owing.openPayouts;
	if (!open) return getPayout(payMe, insertPayout(payMe.storage, payout))!;
	// The Treasury may have paid what it holds now, so it stays as it is until that is settled.
	if (payMe.payingPayouts.has(open.number) || open.treasuryKey) return open;
	// Nothing settles a Payout outside this transaction, so an Open one staying Open is guaranteed. Throwing rolls everything back.
	if (!replaceOpenPayout(payMe.storage, open.number, payout)) throw new Error(`${payoutLabel(open.number)} is no longer Open`);
	return getPayout(payMe, open.number)!;
}

/** The Treasury's transfer to a player, which pays from the account of PayMe's Treasury API key. */
export interface Treasury {
	/** Paying again with the same `idempotencyKey` does not pay twice: the Treasury answers with the first payment. */
	pay(payment: TreasuryPayment): Promise<TreasuryAnswer>;
}

export type TreasuryAnswer =
	| { outcome: 'paid'; txnId: number | null }
	/**
	 * This request paid nothing. With `rulesOutEarlier`, the Treasury also looked for an earlier payment with the same
	 * `idempotencyKey` and found none.
	 */
	| { outcome: 'refused'; error: PayMeError; rulesOutEarlier: boolean }
	/** There was no clear answer, so the player may or may not have been paid. */
	| { outcome: 'unknown'; error: PayMeError };

export interface TreasuryPayment {
	number: number;
	playerUuid: string;
	/** A decimal string, like 500.25. */
	amount: string;
	/** What the Treasury's ledger shows the transfer was for. A retry must repeat it exactly. */
	memo: string;
	idempotencyKey: string;
}

/** Who an Open Payout would be paid to through the Treasury, for Leadership to confirm. */
export interface TreasuryPlan {
	payout: Payout;
	playerUuid: string;
	/** Whether this retries a payment that got no answer, which goes to the same player with the same Idempotency-Key. */
	retry: boolean;
}

/**
 * Starts the Idempotency-Key of every payment sent as a transfer. PayMe first paid through the Treasury's payroll, which keeps
 * its keys apart from transfers, so repeating one of those payments as a transfer could pay twice.
 */
const transferKeyPrefix = 'PayMe-transfer-';

/** Checks that the Payout can be paid through the Treasury as shown at `revision`, and to whom. Nothing is paid. */
export function checkTreasuryPayment(payMe: PayMe, actor: Actor, number: number, revision: number, treasury: Treasury | null): Outcome<TreasuryPlan> {
	const refused = requireLeadership(payMe, actor);
	if (refused) return refused;
	if (!treasury) return fail({ code: 'treasury-not-set-up' });
	const stale = staleRevision(payMe, number, revision);
	if (stale) return stale;
	const payout = getPayout(payMe, number);
	if (payout?.state !== 'open') return notOpen(payMe, number);
	if (payout.employeeUserId === actor.userId) return fail({ code: 'own-payout' });
	if (payout.treasuryKey && !payout.treasuryKey.startsWith(transferKeyPrefix)) return fail({ code: 'treasury-payment-outdated', number });
	if (payout.treasuryPlayerUuid) return succeed([], { payout, playerUuid: payout.treasuryPlayerUuid, retry: true });

	const employee = getEmployee(payMe, payout.employeeUserId);
	if (!employee?.minecraftUuid || !isUuid(employee.minecraftUuid)) return fail({ code: 'no-minecraft-uuid', name: payout.minecraftName });
	if (employee.minecraftName !== payout.minecraftName) return fail({ code: 'payout-recipient-changed', number });
	if (payout.total <= 0) return fail({ code: 'nothing-owed' });
	return succeed([], { payout, playerUuid: employee.minecraftUuid, retry: false });
}

/**
 * Pays an Open Payout through the Treasury, then marks it paid. `treasury` is null when PayMe has no Treasury API key.
 *
 * The payment is recorded on the Payout before it is sent. Until the Treasury answers that it paid or refused, the Payout can't be
 * updated or discarded, and paying it again retries the same payment with the same Idempotency-Key, so it is never paid twice: not
 * even when PayMe stops before hearing back.
 */
export async function payThroughTreasury(
	payMe: PayMe,
	actor: Actor,
	number: number,
	revision: number,
	treasury: Treasury | null
): Promise<Outcome<Payout>> {
	const plan = checkTreasuryPayment(payMe, actor, number, revision, treasury);
	if (!plan.ok) return plan;
	if (!treasury) return fail({ code: 'treasury-not-set-up' });
	const { payout, playerUuid, retry } = plan.value;
	// A random part keeps a key from being reused if Payout numbers start again, such as with a new database.
	const idempotencyKey = payout.treasuryKey ?? `${transferKeyPrefix}${payoutLabel(number)}-r${revision}-${randomUUID()}`;
	const payment = { number, playerUuid, amount: plainAmount(payout.total), memo: `PayMe ${payoutLabel(number)}`, idempotencyKey };
	if (!payout.treasuryKey && !recordTreasuryPayment(payMe.storage, number, idempotencyKey, playerUuid)) return notOpen(payMe, number);

	payMe.payingPayouts.add(number);
	let answer: TreasuryAnswer;
	try {
		answer = await treasury.pay(payment);
	} catch (thrown) {
		answer = { outcome: 'unknown', error: { code: 'treasury-unreachable', number, detail: String(thrown) } };
	} finally {
		payMe.payingPayouts.delete(number);
	}
	if (answer.outcome === 'paid') return settlePaid(payMe, actor, number, revision, { txnId: answer.txnId });
	if (answer.outcome === 'unknown') return fail(answer.error);
	// A refused retry only settles the earlier payment that got no answer when the Treasury looked for it and found none.
	if (retry && !answer.rulesOutEarlier) return fail(stillUnresolved(answer.error));
	clearTreasuryPayment(payMe.storage, number);
	return fail(answer.error);
}

function stillUnresolved(error: PayMeError): PayMeError {
	return error.code === 'treasury-refused' ? { ...error, unresolved: true } : error;
}

function isUuid(text: string): boolean {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text);
}

/** `revision` is the version of the Payout that was shown, so an older Pay Command can't be marked paid as the latest one. */
export function markPayoutPaid(payMe: PayMe, actor: Actor, number: number, revision: number): Outcome<Payout> {
	const refused = requireLeadership(payMe, actor);
	if (refused) return refused;
	return settlePaid(payMe, actor, number, revision, null);
}

/** `treasury` is the Treasury's answer when it paid the Payout, or null when Leadership marks it paid. */
function settlePaid(payMe: PayMe, actor: Actor, number: number, revision: number, treasury: { txnId: number | null } | null): Outcome<Payout> {
	const { storage } = payMe;
	return storage.transaction(() => {
		const stale = staleRevision(payMe, number, revision);
		if (stale) return stale;
		if (!settlePayout(storage, number, 'paid', actor.userId)) return notOpen(payMe, number);
		if (treasury?.txnId) recordTreasuryTransaction(storage, number, treasury.txnId);
		const transaction = treasury?.txnId ? `, transaction ${treasury.txnId}` : '';
		const how = treasury ? ` through the Treasury${transaction}` : '';

		const payout = getPayout(payMe, number)!;
		const effects: Effect[] = payout.lines.map((line) => {
			const paid = changeState(payMe, actor, line.requestNumber, 'pay');
			// Nothing changes a request while it is in an Open Payout, so a refusal is a bug. Throwing rolls the Payout back too.
			if (!paid.ok) throw new Error(`Cannot pay ${requestLabel(line.requestNumber)} in ${payoutLabel(number)}: ${paid.error.code}`);
			return updateReviewCopies(payMe, paid.value);
		});
		const shareIds = payout.shares.map((line) => line.shareId);
		// Nothing else pays a Share in an Open Payout, so a mismatch is a bug. Throwing rolls the Payout back too.
		if (markSharesPaid(storage, shareIds) !== shareIds.length) throw new Error(`Cannot pay every Share in ${payoutLabel(number)}`);
		const log: Card = {
			tone: 'success',
			title: `${payoutLabel(number)} paid`,
			description: [
				`Paid by <@${actor.userId}>${how}: **${formatAmount(payout.total)}** to ${payout.minecraftName}`,
				...payout.lines.map((line) => `- ${lineText(payMe, line)}`),
				...payout.shares.map((line) => `- ${shareLineText(payMe, line)}`)
			].join('\n')
		};
		effects.push(
			{ type: 'post-to-requests-thread', employeeUserId: payout.employeeUserId, card: log, ping: false },
			payoutEffect(payMe, payout),
			...overSpentWarning(payMe),
			...overTargetWarning(payMe, employeePayId)
		);
		return succeed(effects, payout);
	});
}

export function discardPayout(payMe: PayMe, actor: Actor, number: number, revision: number): Outcome<Payout> {
	const refused = requireLeadership(payMe, actor);
	if (refused) return refused;

	const { storage } = payMe;
	return storage.transaction(() => {
		const stale = staleRevision(payMe, number, revision);
		if (stale) return stale;
		if (getPayout(payMe, number)?.treasuryKey) return fail({ code: 'treasury-payment-unresolved', number });
		if (!settlePayout(storage, number, 'discarded', actor.userId)) return notOpen(payMe, number);

		const payout = getPayout(payMe, number)!;
		return succeed([payoutEffect(payMe, payout)], payout);
	});
}

/** Refuses an Open Payout that has been updated since `revision` was shown, or that the Treasury is paying. */
function staleRevision(payMe: PayMe, number: number, revision: number) {
	if (payMe.payingPayouts.has(number)) return fail({ code: 'payout-being-paid', number });
	const payout = getPayout(payMe, number);
	if (!payout || payout.state !== 'open' || payout.revision === revision) return null;
	return fail({ code: 'payout-updated', number });
}

function notOpen(payMe: PayMe, number: number) {
	const payout = getPayout(payMe, number);
	if (!payout) return fail({ code: 'payout-not-found' });
	return fail({ code: 'payout-not-open', number, state: payout.state });
}

export function payCommand(payout: Payout): string {
	return `/gov payout GovCommerce ${payout.minecraftName} ${plainAmount(payout.total)} PayMe ${payoutLabel(payout.number)}`;
}

/** The private Payout message. Once settled, it shows who settled it in place of the Pay Command. */
function payoutEffect(payMe: PayMe, payout: Payout): Effect {
	const open = payout.state === 'open';
	const status = open ? payoutStateName(payout.state) : `**${payoutStateName(payout.state)}** by <@${payout.settledBy}>`;
	const requests = [...payout.lines.map((line) => requestLabel(line.requestNumber)), ...payout.shares.map((line) => shareLabel(line.shareId))].join(
		', '
	);
	return {
		type: 'show-payout',
		payoutNumber: payout.number,
		revision: payout.revision,
		settleButtons: open,
		card: {
			tone: payoutTone(payout.state),
			title: `${payoutLabel(payout.number)} · ${payout.minecraftName}`,
			description: [`For <@${payout.employeeUserId}>`, '', ...breakdown(payMe, payout)].join('\n'),
			fields: [
				{ name: 'Total', value: `**${formatAmount(payout.total)}**`, inline: true },
				{ name: 'Status', value: status, inline: true },
				...(open ? [payField(payout)] : [])
			],
			footer: payout.state === 'discarded' ? `${requests} can be paid in a new Payout.` : undefined
		}
	};
}

/** Running the Pay Command while a payment through the Treasury may have gone through could pay twice, so it is withheld then. */
function payField(payout: Payout) {
	if (!payout.treasuryKey) return { name: 'Pay Command', value: ['```', payCommand(payout), '```'].join('\n') };
	return {
		name: 'Paying through the Treasury',
		value: "A payment through the Treasury got no answer, so it may have gone through. Don't run the Pay Command. Press Pay through Treasury to retry that same payment, or Mark paid if the Treasury shows it was paid."
	};
}

function breakdown(payMe: PayMe, payout: Payout): string[] {
	const jobIds = [...new Set([...payout.lines, ...payout.shares].map((line) => line.jobId))];
	return jobIds.flatMap((jobId) => {
		const lines = payout.lines.filter((line) => line.jobId === jobId);
		const shares = payout.shares.filter((line) => line.jobId === jobId);
		return [
			`**${getJob(payMe, jobId)!.name}**: ${formatAmount(sumOfRates(lines) + sumOfAmounts(shares))}`,
			...lines.map((line) => `- ${lineText(payMe, line)}`),
			...shares.map((line) => `- ${shareLineText(payMe, line)}`)
		];
	});
}

function shareLineText(payMe: PayMe, line: PayoutShareLine): string {
	return `**${shareLabel(line.shareId)}** ${getProject(payMe, line.projectId)!.name} Project: ${formatAmount(line.amount)}`;
}

function lineText(payMe: PayMe, line: PayoutLine): string {
	return `**${requestLabel(line.requestNumber)}** ${getTask(payMe, line.taskId)!.name}: ${formatAmount(line.rate)}`;
}
