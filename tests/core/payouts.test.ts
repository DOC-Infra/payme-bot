import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
	setManagerRoles,
	addTask,
	approveRequest,
	editTask,
	createJob,
	discardPayout,
	generateAllPayouts,
	generatePayout,
	getPayout,
	markPayoutPaid,
	owedTo,
	payCommand,
	payThroughTreasury,
	checkTreasuryPayment,
	createPayMe,
	describeError,
	hireEmployee,
	recordRequestsThread,
	retireJob,
	retireTask,
	submitRequest,
	totalOwed,
	type Outcome,
	type PayMe,
	type PayMeError,
	type Treasury,
	type TreasuryAnswer,
	type TreasuryPayment
} from '../../src/core';
import { createTestPayMe, leadership, member, minecraftAccount } from '../support/payme';

const screenshot = { name: 'proof.png', url: 'https://cdn.example/proof.png' };
const alex = member('user-alex', 'role-courier');

function created<T>(outcome: Outcome<T>): T {
	if (!outcome.ok) throw new Error(`Expected success, got ${outcome.error.code}`);
	return outcome.value;
}

function job(payMe: PayMe, name: string) {
	const slug = name.toLowerCase();
	const result = created(createJob(payMe, leadership(), { name, employeeRoleId: `role-${slug}`, reviewChannelId: `review-${slug}` }));
	setManagerRoles(payMe, leadership(), result.id, [`role-${slug}-manager`], []);
	return result;
}

function hire(payMe: PayMe, userId: string, minecraftName: string) {
	created(hireEmployee(payMe, leadership(), member(userId), minecraftAccount(minecraftName)));
	recordRequestsThread(payMe, userId, { channelId: `channel-${userId}`, pinnedMessageId: `pin-${userId}`, threadId: `thread-${userId}` });
}

function approved(payMe: PayMe, employee: ReturnType<typeof member>, taskId: number): number {
	const request = created(submitRequest(payMe, employee, { taskId, notes: 'Done', link: null, files: [screenshot] }));
	created(approveRequest(payMe, leadership(), request.number));
	return request.number;
}

/** A request filed before each request named one Job, so it is eligible under every Job listed. */
function legacyRequest(payMe: PayMe, employeeUserId: string, taskId: number, eligibleJobIds: number[]) {
	return payMe.requests.create(
		{ employeeUserId, taskId, eligibleJobIds, evidence: [{ kind: 'notes', text: 'Done' }] },
		{ state: 'pending', actorUserId: employeeUserId }
	);
}

/** Alex, a Courier with Minecraft Name Alex_42, can request Deliver Parcel (Rate 1000) and Sort Mail (Rate 500.25). */
function courierAlex() {
	const payMe = createTestPayMe();
	const courier = job(payMe, 'Courier');
	const parcel = created(addTask(payMe, leadership(), { name: 'Deliver Parcel', rate: '1000', jobIds: [courier.id] }));
	const mail = created(addTask(payMe, leadership(), { name: 'Sort Mail', rate: '500.25', jobIds: [courier.id] }));
	hire(payMe, 'user-alex', 'Alex_42');
	return { payMe, courier, parcel, mail };
}

describe('Generating a Payout', () => {
	it("freezes the Employee's Approved requests, their current Rates, Minecraft Name and total as P-1", () => {
		const { payMe, courier, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		approved(payMe, alex, mail.id);

		expect(generatePayout(payMe, leadership(), 'user-alex')).toMatchObject({
			ok: true,
			value: {
				number: 1,
				employeeUserId: 'user-alex',
				minecraftName: 'Alex_42',
				state: 'open',
				total: 150025,
				lines: [
					{ requestNumber: 1, taskId: parcel.id, jobId: courier.id, rate: 100000 },
					{ requestNumber: 2, taskId: mail.id, jobId: courier.id, rate: 50025 }
				]
			}
		});
	});
});

describe('What is owed', () => {
	it('leaves a request locked in an Open Payout out of the unpaid requests, owing it at its frozen Rate', () => {
		const { payMe, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		created(editTask(payMe, leadership(), parcel.id, { rate: '1100' }));
		approved(payMe, alex, mail.id);
		approved(payMe, alex, parcel.id);

		const owed = owedTo(payMe, 'user-alex');

		expect(owed).toMatchObject({ unpaidRequestNumbers: [2, 3], estimatedTotal: 160025, openPayout: { number: 1, total: 100000 } });
		expect(totalOwed(owed)).toBe(260025);
	});

	it('includes only the unpaid requests in the next Payout once the Open one is discarded', () => {
		const { payMe, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		approved(payMe, alex, mail.id);
		created(discardPayout(payMe, leadership(), 1, 1));

		expect(generatePayout(payMe, leadership(), 'user-alex')).toMatchObject({
			ok: true,
			value: { number: 2, total: 150025, lines: [{ requestNumber: 1 }, { requestNumber: 2 }] }
		});
	});

	it('attributes a Payout line to the lowest-numbered eligible Job when an older request is eligible under several', () => {
		const { payMe, courier } = courierAlex();
		const logistics = job(payMe, 'Logistics');
		const crate = created(addTask(payMe, leadership(), { name: 'Move Crate', rate: '300', jobIds: [logistics.id, courier.id] }));
		legacyRequest(payMe, 'user-alex', crate.id, [logistics.id, courier.id]);
		created(approveRequest(payMe, leadership(), 1));

		const payout = created(generatePayout(payMe, leadership(), 'user-alex'));

		expect(payout.lines).toEqual([{ requestNumber: 1, taskId: crate.id, jobId: courier.id, rate: 30000 }]);
	});
});

describe('The Pay Command', () => {
	it.each([
		[['1000', '500'], '1500'],
		[['1000', '500.5'], '1500.5'],
		[['1000', '500.25'], '1500.25'],
		[['999999.95', '0.05'], '1000000'],
		[['0.05'], '0.05']
	])('for Rates %j pays %s, with at most two decimal places, no trailing zeros and no thousands separators', (rates, amount) => {
		const payMe = createTestPayMe();
		const courier = job(payMe, 'Courier');
		hire(payMe, 'user-alex', 'Alex_42');
		rates.forEach((rate, index) => {
			const task = created(addTask(payMe, leadership(), { name: `Task ${index}`, rate, jobIds: [courier.id] }));
			approved(payMe, alex, task.id);
		});

		const payout = created(generatePayout(payMe, leadership(), 'user-alex'));

		expect(payCommand(payout)).toBe(`/gov payout GovCommerce Alex_42 ${amount} PayMe P-1`);
	});

	it('is shown to Leadership in a copyable code block with a breakdown grouped by Job', () => {
		const { payMe, courier, parcel, mail } = courierAlex();
		const logistics = job(payMe, 'Logistics');
		const cart = created(addTask(payMe, leadership(), { name: 'Load Cart', rate: '250', jobIds: [logistics.id] }));
		const both = member('user-alex', 'role-courier', 'role-logistics');
		approved(payMe, both, parcel.id);
		approved(payMe, both, cart.id);
		approved(payMe, both, mail.id);

		expect(generatePayout(payMe, leadership(), 'user-alex')).toMatchObject({
			effects: [
				{
					type: 'show-payout',
					payoutNumber: 1,
					card: {
						tone: 'info',
						title: 'P-1 · Alex_42',
						description: [
							'For <@user-alex>',
							'',
							`**${courier.name}**: $1,500.25`,
							'- **R-1** Deliver Parcel: $1,000',
							'- **R-3** Sort Mail: $500.25',
							`**${logistics.name}**: $250`,
							'- **R-2** Load Cart: $250'
						].join('\n'),
						fields: [
							{ name: 'Total', value: '**$1,750.25**', inline: true },
							{ name: 'Status', value: 'Open', inline: true },
							{ name: 'Pay Command', value: '```\n/gov payout GovCommerce Alex_42 1750.25 PayMe P-1\n```' }
						]
					}
				}
			]
		});
	});
});

describe('Generating every Payout at once', () => {
	it('generates one for each Employee owed something, updates an Open one with what is owed since, and shows them all', () => {
		const { payMe, parcel, mail } = courierAlex();
		const bo = member('user-bo', 'role-courier');
		const casey = member('user-casey', 'role-courier');
		hire(payMe, 'user-bo', 'Bo_7');
		hire(payMe, 'user-casey', 'Casey_9');
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		approved(payMe, alex, mail.id);
		approved(payMe, bo, mail.id);
		created(submitRequest(payMe, casey, { taskId: parcel.id, notes: 'Done', link: null, files: [screenshot] }));

		const outcome = generateAllPayouts(payMe, leadership());

		expect(outcome).toMatchObject({
			ok: true,
			value: [
				{ number: 1, employeeUserId: 'user-alex', total: 150025, lines: [{ requestNumber: 1 }, { requestNumber: 2 }] },
				{ number: 2, employeeUserId: 'user-bo', total: 50025 }
			],
			effects: [
				{
					type: 'private-reply',
					card: {
						description:
							'Generated 1 Payout and updated 1 Open Payout. $2,000.5 to pay in all; run each Pay Command below, then mark it paid.'
					}
				},
				{ type: 'show-payout', payoutNumber: 1, settleButtons: true },
				{ type: 'show-payout', payoutNumber: 2, settleButtons: true }
			]
		});
		expect(owedTo(payMe, 'user-alex')).toMatchObject({ unpaidRequestNumbers: [], openPayout: { number: 1, total: 150025 } });
	});

	it('leaves out what the actor is owed themself, neither generating nor showing their own Payout', () => {
		const { payMe, parcel, mail } = courierAlex();
		const leaderAlex = leadership('user-alex', 'role-courier');
		hire(payMe, 'user-bo', 'Bo_7');
		approved(payMe, alex, parcel.id);

		const alone = generateAllPayouts(payMe, leaderAlex);
		expect(alone).toMatchObject({
			ok: true,
			value: [],
			effects: [
				{
					type: 'private-reply',
					card: { description: 'Nobody else is owed anything. What you are owed is left for someone else in Leadership to pay.' }
				}
			]
		});
		expect(alone.ok && alone.effects).toHaveLength(1);
		expect(owedTo(payMe, 'user-alex')).toMatchObject({ unpaidRequestNumbers: [1], openPayout: null });

		approved(payMe, member('user-bo', 'role-courier'), mail.id);
		const withBo = generateAllPayouts(payMe, leaderAlex);
		expect(withBo).toMatchObject({
			value: [{ number: 1, employeeUserId: 'user-bo' }],
			effects: [
				{
					card: {
						description:
							'Generated 1 Payout. $500.25 to pay in all; run each Pay Command below, then mark it paid. What you are owed is left for someone else in Leadership to pay.'
					}
				},
				{ type: 'show-payout', payoutNumber: 1 }
			]
		});
		expect(withBo.ok && withBo.effects).toHaveLength(2);
		expect(generatePayout(payMe, leaderAlex, 'user-alex')).toEqual({ ok: false, error: { code: 'own-payout' } });
	});

	it("leaves the actor's own Open Payout as it is and out of what is shown, while someone else in Leadership gets it", () => {
		const { payMe, parcel, mail } = courierAlex();
		const leaderAlex = leadership('user-alex', 'role-courier');
		approved(payMe, alex, parcel.id);
		created(generateAllPayouts(payMe, leadership()));
		approved(payMe, alex, mail.id);

		expect(generateAllPayouts(payMe, leaderAlex)).toMatchObject({ ok: true, value: [] });
		expect(getPayout(payMe, 1)).toMatchObject({ revision: 1, total: 100000 });
		expect(generateAllPayouts(payMe, leadership())).toMatchObject({
			value: [{ number: 1, employeeUserId: 'user-alex', revision: 2, total: 150025 }],
			effects: [{ card: { description: expect.stringContaining('Updated 1 Open Payout.') } }, { type: 'show-payout', payoutNumber: 1 }]
		});
	});

	it('tells Leadership when nobody is owed anything, and refuses anyone else', () => {
		const { payMe } = courierAlex();

		expect(generateAllPayouts(payMe, leadership())).toMatchObject({
			ok: true,
			value: [],
			effects: [{ type: 'private-reply', card: { description: 'Nobody is owed anything.' } }]
		});
		expect(generateAllPayouts(payMe, member('user-casey', 'role-courier-manager'))).toEqual({ ok: false, error: { code: 'not-permitted' } });
	});
});

describe('Marking a Payout paid', () => {
	it('moves exactly the requests in the Payout to Paid, leaving requests approved after generation for the next Payout', () => {
		const { payMe, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		approved(payMe, alex, mail.id);

		expect(markPayoutPaid(payMe, leadership('user-lin'), 1, 1)).toMatchObject({ ok: true, value: { state: 'paid', settledBy: 'user-lin' } });
		expect(payMe.requests.load(1)?.state).toBe('paid');
		expect(payMe.requests.load(1)?.history.at(-1)).toMatchObject({ from: 'approved', to: 'paid', actorUserId: 'user-lin' });
		expect(payMe.requests.load(2)?.state).toBe('approved');
		expect(getPayout(payMe, 1)?.lines.map((line) => line.requestNumber)).toEqual([1]);
	});

	it('pays the Rates frozen at generation, even after a Rate change', () => {
		const { payMe, parcel } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		created(editTask(payMe, leadership(), parcel.id, { rate: '2000' }));

		const payout = created(markPayoutPaid(payMe, leadership(), 1, 1));

		expect(payout).toMatchObject({ total: 100000, lines: [{ rate: 100000 }] });
		expect(payCommand(payout)).toBe('/gov payout GovCommerce Alex_42 1000 PayMe P-1');
	});

	it("logs the Payout in the Employee's Requests Thread without a ping, and updates each request's review copies", () => {
		const { payMe, courier, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		approved(payMe, alex, mail.id);
		payMe.requests.recordMessage(1, { round: 1, jobId: null, channelId: 'thread-user-alex', messageId: 'entry-1' });
		payMe.requests.recordMessage(1, { round: 1, jobId: courier.id, channelId: 'review-courier', messageId: 'copy-1' });
		created(generatePayout(payMe, leadership(), 'user-alex'));

		expect(markPayoutPaid(payMe, leadership('user-lin'), 1, 1)).toMatchObject({
			effects: [
				{
					type: 'update-review-copies',
					requestNumber: 1,
					messages: [{ channelId: 'review-courier', messageId: 'copy-1' }],
					card: { fields: expect.arrayContaining([{ name: 'Status', value: '**Paid** by <@user-lin>' }]) }
				},
				{
					type: 'update-review-copies',
					requestNumber: 2,
					messages: [],
					card: { fields: expect.arrayContaining([{ name: 'Status', value: '**Paid** by <@user-lin>' }]) }
				},
				{
					type: 'post-to-requests-thread',
					employeeUserId: 'user-alex',
					card: {
						tone: 'success',
						title: 'P-1 paid',
						description: [
							'Paid by <@user-lin>: **$1,500.25** to Alex_42',
							'- **R-1** Deliver Parcel: $1,000',
							'- **R-2** Sort Mail: $500.25'
						].join('\n')
					},
					ping: false
				},
				{
					type: 'show-payout',
					payoutNumber: 1,
					card: {
						tone: 'success',
						fields: [
							{ name: 'Total', value: '**$1,500.25**', inline: true },
							{ name: 'Status', value: '**Paid** by <@user-lin>', inline: true }
						]
					}
				}
			]
		});
	});
});

describe('One Open Payout per Employee', () => {
	it('updates the Open Payout in place with requests approved since, instead of opening a second one', () => {
		const { payMe, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		approved(payMe, alex, mail.id);

		const outcome = generatePayout(payMe, leadership(), 'user-alex');

		expect(outcome).toMatchObject({
			ok: true,
			value: { number: 1, state: 'open', total: 150025, lines: [{ requestNumber: 1 }, { requestNumber: 2 }] }
		});
		expect(outcome.ok && payCommand(outcome.value)).toBe('/gov payout GovCommerce Alex_42 1500.25 PayMe P-1');
		expect(getPayout(payMe, 2)).toBeNull();
	});

	it('applies current Rates to the whole Payout when it is updated', () => {
		const { payMe, parcel } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		created(editTask(payMe, leadership(), parcel.id, { rate: '1200' }));

		expect(generatePayout(payMe, leadership(), 'user-alex')).toMatchObject({
			ok: true,
			value: { number: 1, total: 120000, lines: [{ rate: 120000 }] }
		});
	});

	it('pays exactly what the updated Payout holds when it is marked paid', () => {
		const { payMe, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		approved(payMe, alex, mail.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		created(markPayoutPaid(payMe, leadership(), 1, 2));

		expect(totalOwed(owedTo(payMe, 'user-alex'))).toBe(0);
	});

	it('refuses to mark paid or discard from a message showing the Payout before it was updated, and changes nothing', () => {
		const { payMe, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		approved(payMe, alex, mail.id);
		const updated = generatePayout(payMe, leadership(), 'user-alex');

		expect(updated).toMatchObject({ ok: true, value: { revision: 2 }, effects: [{ type: 'show-payout', payoutNumber: 1, revision: 2 }] });
		expect(markPayoutPaid(payMe, leadership(), 1, 1)).toEqual({ ok: false, error: { code: 'payout-updated', number: 1 } });
		expect(discardPayout(payMe, leadership(), 1, 1)).toEqual({ ok: false, error: { code: 'payout-updated', number: 1 } });
		expect(getPayout(payMe, 1)).toMatchObject({ state: 'open', revision: 2, total: 150025 });
	});

	it('allows the next Payout once the Open one is paid', () => {
		const { payMe, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		approved(payMe, alex, mail.id);
		created(markPayoutPaid(payMe, leadership(), 1, 1));

		expect(generatePayout(payMe, leadership(), 'user-alex')).toMatchObject({ ok: true, value: { number: 2, lines: [{ requestNumber: 2 }] } });
	});

	it('refuses a Payout for an Employee who is owed nothing, or for someone who is not an Employee', () => {
		const { payMe, parcel } = courierAlex();
		created(submitRequest(payMe, alex, { taskId: parcel.id, notes: 'Done', link: null, files: [screenshot] }));

		expect(generatePayout(payMe, leadership(), 'user-alex')).toEqual({ ok: false, error: { code: 'nothing-owed' } });
		expect(generatePayout(payMe, leadership(), 'user-nobody')).toEqual({ ok: false, error: { code: 'employee-not-found' } });
	});

	it('refuses to mark paid a Payout that is already Paid', () => {
		const { payMe, parcel } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		created(markPayoutPaid(payMe, leadership(), 1, 1));

		expect(markPayoutPaid(payMe, leadership(), 1, 1)).toEqual({ ok: false, error: { code: 'payout-not-open', number: 1, state: 'paid' } });
		expect(markPayoutPaid(payMe, leadership(), 9, 1)).toEqual({ ok: false, error: { code: 'payout-not-found' } });
	});
});

describe('Discarding a Payout', () => {
	it('returns its requests to Approved so a new Payout picks them up at the current Rates', () => {
		const { payMe, parcel } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		created(editTask(payMe, leadership(), parcel.id, { rate: '1200' }));

		expect(discardPayout(payMe, leadership('user-lin'), 1, 1)).toMatchObject({
			ok: true,
			value: { state: 'discarded', settledBy: 'user-lin' },
			effects: [
				{
					type: 'show-payout',
					payoutNumber: 1,
					card: {
						tone: 'neutral',
						fields: [
							{ name: 'Total', value: '**$1,000**', inline: true },
							{ name: 'Status', value: '**Discarded** by <@user-lin>', inline: true }
						],
						footer: 'R-1 can be paid in a new Payout.'
					}
				}
			]
		});
		expect(payMe.requests.load(1)?.state).toBe('approved');
		expect(generatePayout(payMe, leadership(), 'user-alex')).toMatchObject({ ok: true, value: { number: 2, total: 120000 } });
	});

	it('refuses to discard a Payout that is no longer Open', () => {
		const { payMe, parcel } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		created(markPayoutPaid(payMe, leadership(), 1, 1));

		expect(discardPayout(payMe, leadership(), 1, 1)).toEqual({ ok: false, error: { code: 'payout-not-open', number: 1, state: 'paid' } });
		expect(payMe.requests.load(1)?.state).toBe('paid');
	});
});

/** Null is paid as transaction 9001, no answer is unknown, and any other error a refusal that rules out an earlier payment. */
function toAnswer(answer: PayMeError | TreasuryAnswer | null): TreasuryAnswer {
	if (!answer) return { outcome: 'paid', txnId: 9001 };
	if ('outcome' in answer) return answer;
	if (answer.code === 'treasury-unreachable') return { outcome: 'unknown', error: answer };
	return { outcome: 'refused', error: answer, rulesOutEarlier: true };
}

/** A Treasury that keeps each payment it is asked for and answers with each of `answers` in turn, once `release` is called if held. */
function fakeTreasury(answers: (PayMeError | TreasuryAnswer | null)[] = [null], held = false) {
	const payments: TreasuryPayment[] = [];
	let release = () => {};
	const gate = held ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
	const treasury: Treasury = {
		pay: async (payment) => {
			payments.push(payment);
			await gate;
			return toAnswer(answers[Math.min(payments.length, answers.length) - 1]);
		}
	};
	return { treasury, payments, release: () => release() };
}

const unreachable: PayMeError = { code: 'treasury-unreachable', number: 1 };

/** Alex is owed Deliver Parcel in P-1. */
function alexInPayout() {
	const setup = courierAlex();
	approved(setup.payMe, alex, setup.parcel.id);
	created(generatePayout(setup.payMe, leadership(), 'user-alex'));
	return setup;
}

function payoutCard(outcome: Outcome<unknown>) {
	if (!outcome.ok) throw new Error(`Expected success, got ${outcome.error.code}`);
	const effect = outcome.effects.find((candidate) => candidate.type === 'show-payout');
	return effect?.type === 'show-payout' ? effect.card : null;
}

describe('Paying a Payout through the Treasury', () => {
	it("pays its total to the Employee's Minecraft UUID with a key recorded on the Payout before it is sent, then marks it paid", async () => {
		const { payMe, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		approved(payMe, alex, mail.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		const recordedKeys: (string | null)[] = [];
		const { treasury, payments } = fakeTreasury();

		const paid = await payThroughTreasury(payMe, leadership('user-lin'), 1, 1, {
			pay: (payment) => {
				recordedKeys.push(getPayout(payMe, 1)!.treasuryKey);
				return treasury.pay(payment);
			}
		});

		expect(payments).toEqual([
			{
				number: 1,
				playerUuid: minecraftAccount('Alex_42').uuid,
				amount: '1500.25',
				memo: 'PayMe P-1',
				idempotencyKey: expect.stringMatching(/^PayMe-transfer-P-1-r1-[0-9a-f-]{36}$/)
			}
		]);
		expect(recordedKeys).toEqual([payments[0].idempotencyKey]);
		expect(paid).toMatchObject({ ok: true, value: { state: 'paid', settledBy: 'user-lin', treasuryTxnId: 9001 } });
		expect(payMe.requests.load(1)?.state).toBe('paid');
		const log = paid.ok ? paid.effects.find((effect) => effect.type === 'post-to-requests-thread') : null;
		expect(log).toMatchObject({
			card: { description: expect.stringContaining('Paid by <@user-lin> through the Treasury, transaction 9001: **$1,500.25**') }
		});
	});

	it('uses a different key for every new payment, so a key is never reused if Payout numbers start again', async () => {
		const first = alexInPayout();
		const second = alexInPayout();
		const { treasury, payments } = fakeTreasury();

		created(await payThroughTreasury(first.payMe, leadership(), 1, 1, treasury));
		created(await payThroughTreasury(second.payMe, leadership(), 1, 1, treasury));

		expect(payments[0].idempotencyKey).not.toBe(payments[1].idempotencyKey);
	});

	it('only checks the payment to confirm, paying nothing', () => {
		const { payMe } = alexInPayout();
		const { treasury, payments } = fakeTreasury();

		expect(checkTreasuryPayment(payMe, leadership(), 1, 1, treasury)).toMatchObject({
			ok: true,
			value: { payout: { number: 1, total: 100000 }, playerUuid: minecraftAccount('Alex_42').uuid, retry: false }
		});
		expect(payments).toEqual([]);
		expect(getPayout(payMe, 1)?.treasuryKey).toBeNull();
	});

	it('leaves the Payout Open and changeable when the Treasury refuses', async () => {
		const { payMe, mail } = alexInPayout();
		const refusal: PayMeError = { code: 'treasury-refused', number: 1, reason: 'Insufficient funds (INSUFFICIENT_FUNDS).' };

		expect(await payThroughTreasury(payMe, leadership(), 1, 1, fakeTreasury([refusal]).treasury)).toEqual({ ok: false, error: refusal });
		expect(getPayout(payMe, 1)).toMatchObject({ state: 'open', treasuryKey: null });
		expect(payMe.requests.load(1)?.state).toBe('approved');
		approved(payMe, alex, mail.id);
		expect(generatePayout(payMe, leadership(), 'user-alex')).toMatchObject({ value: { number: 1, revision: 2 } });
	});

	it('leaves the Payout changeable after any refusal of a first payment, since nothing was sent before it', async () => {
		const { payMe } = alexInPayout();
		const refusal: PayMeError = { code: 'treasury-refused', number: 1, reason: 'Token has expired. (TOKEN_EXPIRED).' };
		const { treasury } = fakeTreasury([{ outcome: 'refused', error: refusal, rulesOutEarlier: false }]);

		expect(await payThroughTreasury(payMe, leadership(), 1, 1, treasury)).toEqual({ ok: false, error: refusal });
		expect(getPayout(payMe, 1)).toMatchObject({ state: 'open', treasuryKey: null });
	});

	it('marks the Payout paid without a transaction when the Treasury names none', async () => {
		const { payMe } = alexInPayout();

		const paid = await payThroughTreasury(payMe, leadership('user-lin'), 1, 1, fakeTreasury([{ outcome: 'paid', txnId: null }]).treasury);

		expect(paid).toMatchObject({ ok: true, value: { state: 'paid', treasuryTxnId: null } });
		const log = paid.ok ? paid.effects.find((effect) => effect.type === 'post-to-requests-thread') : null;
		expect(log).toMatchObject({ card: { description: expect.stringContaining('Paid by <@user-lin> through the Treasury: **$1,000**') } });
	});

	it('refuses Leadership paying their own Payout, a retry included, and lets someone else in Leadership pay it', async () => {
		const { payMe } = alexInPayout();
		const leaderAlex = leadership('user-alex');
		const { treasury, payments } = fakeTreasury([unreachable, null]);

		expect(checkTreasuryPayment(payMe, leaderAlex, 1, 1, treasury)).toEqual({ ok: false, error: { code: 'own-payout' } });
		expect(await payThroughTreasury(payMe, leaderAlex, 1, 1, treasury)).toEqual({ ok: false, error: { code: 'own-payout' } });
		expect(payments).toEqual([]);
		expect(getPayout(payMe, 1)?.treasuryKey).toBeNull();

		await payThroughTreasury(payMe, leadership('user-lin'), 1, 1, treasury);
		expect(await payThroughTreasury(payMe, leaderAlex, 1, 1, treasury)).toMatchObject({ error: { code: 'own-payout' } });
		expect(payments).toHaveLength(1);
		expect(await payThroughTreasury(payMe, leadership('user-lin'), 1, 1, treasury)).toMatchObject({ ok: true, value: { state: 'paid' } });
	});

	it('refuses without asking the Treasury when there is none, the Payout was updated, or the actor is not Leadership', async () => {
		const { payMe } = alexInPayout();
		created(generatePayout(payMe, leadership(), 'user-alex'));
		const { treasury, payments } = fakeTreasury();

		expect(await payThroughTreasury(payMe, leadership(), 1, 2, null)).toMatchObject({ error: { code: 'treasury-not-set-up' } });
		expect(await payThroughTreasury(payMe, leadership(), 1, 1, treasury)).toMatchObject({ error: { code: 'payout-updated' } });
		expect(await payThroughTreasury(payMe, alex, 1, 2, treasury)).toMatchObject({ error: { code: 'not-permitted' } });
		expect(payments).toEqual([]);
	});

	it("refuses an Employee whose Minecraft UUID PayMe doesn't know, or whose Minecraft Name changed since the Payout was generated", async () => {
		const { payMe } = alexInPayout();
		const { treasury, payments } = fakeTreasury();

		payMe.storage.db.run(sql`update employees set minecraft_uuid = null`);
		expect(await payThroughTreasury(payMe, leadership(), 1, 1, treasury)).toMatchObject({
			error: { code: 'no-minecraft-uuid', name: 'Alex_42' }
		});
		payMe.storage.db.run(sql`update employees set minecraft_uuid = 'not-a-uuid'`);
		expect(await payThroughTreasury(payMe, leadership(), 1, 1, treasury)).toMatchObject({ error: { code: 'no-minecraft-uuid' } });
		payMe.storage.db.run(sql.raw(`update employees set minecraft_uuid = '${minecraftAccount('Alex_99').uuid}', minecraft_name = 'Alex_99'`));
		expect(await payThroughTreasury(payMe, leadership(), 1, 1, treasury)).toMatchObject({
			error: { code: 'payout-recipient-changed', number: 1 }
		});
		expect(payments).toEqual([]);
	});

	it('keeps the Payout as it is while the Treasury is paying it', async () => {
		const { payMe, mail } = alexInPayout();
		approved(payMe, alex, mail.id);
		const { treasury, payments, release } = fakeTreasury([null], true);

		const paying = payThroughTreasury(payMe, leadership(), 1, 1, treasury);

		expect(markPayoutPaid(payMe, leadership(), 1, 1)).toMatchObject({ error: { code: 'payout-being-paid', number: 1 } });
		expect(discardPayout(payMe, leadership(), 1, 1)).toMatchObject({ error: { code: 'payout-being-paid', number: 1 } });
		expect(await payThroughTreasury(payMe, leadership(), 1, 1, treasury)).toMatchObject({ error: { code: 'payout-being-paid' } });
		expect(generatePayout(payMe, leadership(), 'user-alex')).toMatchObject({ value: { number: 1, revision: 1, total: 100000 } });
		release();
		expect(await paying).toMatchObject({ ok: true, value: { state: 'paid', total: 100000 } });
		expect(payments).toHaveLength(1);
		expect(payMe.requests.load(2)?.state).toBe('approved');
	});
});

describe('A payment through the Treasury that got no answer', () => {
	it("is not retried when it was sent through the Treasury's payroll, whose keys a transfer would not recognise", async () => {
		const { payMe } = alexInPayout();
		const uuid = minecraftAccount('Alex_42').uuid;
		payMe.storage.db.run(sql.raw(`update payouts set treasury_key = 'PayMe-P-1-r1-old', treasury_player_uuid = '${uuid}'`));
		const { treasury, payments } = fakeTreasury();

		const retried = await payThroughTreasury(payMe, leadership(), 1, 1, treasury);

		expect(retried).toEqual({ ok: false, error: { code: 'treasury-payment-outdated', number: 1 } });
		expect(payments).toEqual([]);
		expect(markPayoutPaid(payMe, leadership(), 1, 1)).toMatchObject({ ok: true, value: { state: 'paid' } });
	});

	it('locks the Payout: generating leaves it as it is, it cannot be discarded, and its Pay Command is withheld', async () => {
		const { payMe, mail } = alexInPayout();

		expect(await payThroughTreasury(payMe, leadership(), 1, 1, fakeTreasury([unreachable]).treasury)).toEqual({ ok: false, error: unreachable });
		approved(payMe, alex, mail.id);

		const regenerated = generatePayout(payMe, leadership(), 'user-alex');
		expect(regenerated).toMatchObject({ value: { number: 1, revision: 1, total: 100000 } });
		const card = payoutCard(regenerated);
		expect(card?.fields?.map((field) => field.name)).not.toContain('Pay Command');
		expect(card?.fields?.find((field) => field.name === 'Paying through the Treasury')?.value).toContain("Don't run the Pay Command");
		expect(discardPayout(payMe, leadership(), 1, 1)).toMatchObject({ error: { code: 'treasury-payment-unresolved', number: 1 } });
		expect(getPayout(payMe, 1)?.state).toBe('open');
	});

	it('is retried with the same key and player, even after PayMe restarts or the Employee is given another account', async () => {
		const { payMe } = alexInPayout();
		const { treasury, payments } = fakeTreasury([unreachable, null]);
		await payThroughTreasury(payMe, leadership(), 1, 1, treasury);
		payMe.storage.db.run(sql.raw(`update employees set minecraft_uuid = '${minecraftAccount('Alex_99').uuid}'`));
		const restarted = createPayMe(payMe.storage);

		expect(checkTreasuryPayment(restarted, leadership(), 1, 1, treasury)).toMatchObject({ value: { retry: true } });
		expect(await payThroughTreasury(restarted, leadership(), 1, 1, treasury)).toMatchObject({ ok: true, value: { state: 'paid' } });
		expect(payments).toHaveLength(2);
		expect(payments[1]).toEqual(payments[0]);
	});

	it('is also left unresolved when the Treasury itself throws', async () => {
		const { payMe } = alexInPayout();
		const throwing: Treasury = {
			pay: async () => {
				throw new Error('bug');
			}
		};

		expect(await payThroughTreasury(payMe, leadership(), 1, 1, throwing)).toEqual({ ok: false, error: { ...unreachable, detail: 'Error: bug' } });
		expect(getPayout(payMe, 1)?.treasuryKey).not.toBeNull();
	});

	it('can be marked paid once Leadership sees in the Treasury that it went through', async () => {
		const { payMe } = alexInPayout();
		await payThroughTreasury(payMe, leadership(), 1, 1, fakeTreasury([unreachable]).treasury);

		expect(markPayoutPaid(payMe, leadership(), 1, 1)).toMatchObject({ ok: true, value: { state: 'paid' } });
	});

	it('stays locked when a retry is refused without the Treasury having looked for the earlier payment', async () => {
		const { payMe } = alexInPayout();
		const refusal: PayMeError = { code: 'treasury-refused', number: 1, reason: 'Invalid token (INVALID_TOKEN).' };
		const { treasury } = fakeTreasury([unreachable, { outcome: 'refused', error: refusal, rulesOutEarlier: false }]);
		await payThroughTreasury(payMe, leadership(), 1, 1, treasury);

		const retried = await payThroughTreasury(payMe, leadership(), 1, 1, treasury);

		expect(retried).toEqual({ ok: false, error: { ...refusal, unresolved: true } });
		expect(!retried.ok && describeError(retried.error)).toContain('P-1 stays locked');
		expect(getPayout(payMe, 1)?.treasuryKey).not.toBeNull();
		expect(discardPayout(payMe, leadership(), 1, 1)).toMatchObject({ error: { code: 'treasury-payment-unresolved' } });
	});

	it('unlocks the Payout when a retry is refused after the Treasury looked for the earlier payment and found none', async () => {
		const { payMe } = alexInPayout();
		const refusal: PayMeError = { code: 'treasury-refused', number: 1, reason: 'Insufficient funds (INSUFFICIENT_FUNDS).' };
		const { treasury } = fakeTreasury([unreachable, refusal]);
		await payThroughTreasury(payMe, leadership(), 1, 1, treasury);

		expect(await payThroughTreasury(payMe, leadership(), 1, 1, treasury)).toEqual({ ok: false, error: refusal });
		expect(getPayout(payMe, 1)?.treasuryKey).toBeNull();
		expect(discardPayout(payMe, leadership(), 1, 1)).toMatchObject({ ok: true });
	});
});

describe('Retired Tasks and Jobs', () => {
	it('stay payable at their last Rate', () => {
		const { payMe, courier, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		approved(payMe, alex, mail.id);
		created(retireTask(payMe, leadership(), mail.id));
		created(retireJob(payMe, leadership(), courier.id));

		expect(generatePayout(payMe, leadership(), 'user-alex')).toMatchObject({ ok: true, value: { total: 150025 } });
		expect(markPayoutPaid(payMe, leadership(), 1, 1)).toMatchObject({ ok: true });
		expect([payMe.requests.load(1)?.state, payMe.requests.load(2)?.state]).toEqual(['paid', 'paid']);
	});
});

describe('Settle buttons on a Payout', () => {
	const settleButtons = (outcome: Outcome<unknown>) =>
		outcome.ok ? outcome.effects.flatMap((effect) => (effect.type === 'show-payout' ? [effect.settleButtons] : [])) : null;

	it('show Mark paid and Discard to Leadership while the Payout is Open', () => {
		const { payMe, parcel } = courierAlex();
		approved(payMe, alex, parcel.id);

		expect(settleButtons(generatePayout(payMe, leadership(), 'user-alex'))).toEqual([true]);
	});

	it('are gone once the Payout is Paid or Discarded', () => {
		const { payMe, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));

		expect(settleButtons(markPayoutPaid(payMe, leadership(), 1, 1))).toEqual([false]);

		approved(payMe, alex, mail.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		expect(settleButtons(discardPayout(payMe, leadership(), 2, 1))).toEqual([false]);
	});
});

describe('Who can pay', () => {
	it('lets only Leadership generate, mark paid or discard Payouts, refusing Managers and Employees', () => {
		const { payMe, parcel, mail } = courierAlex();
		approved(payMe, alex, parcel.id);
		created(generatePayout(payMe, leadership(), 'user-alex'));
		created(submitRequest(payMe, alex, { taskId: mail.id, notes: 'Done', link: null, files: [screenshot] }));
		hire(payMe, 'user-bo', 'Bo_7');
		approved(payMe, member('user-bo', 'role-courier'), parcel.id);
		const notPermitted = { ok: false, error: { code: 'not-permitted' } };

		for (const actor of [member('user-casey', 'role-courier-manager'), alex]) {
			expect(generatePayout(payMe, actor, 'user-bo')).toEqual(notPermitted);
			expect(markPayoutPaid(payMe, actor, 1, 1)).toEqual(notPermitted);
			expect(discardPayout(payMe, actor, 1, 1)).toEqual(notPermitted);
		}
		expect(getPayout(payMe, 1)?.state).toBe('open');
		expect(getPayout(payMe, 2)).toBeNull();
	});
});
