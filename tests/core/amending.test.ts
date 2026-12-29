import { describe, expect, it } from 'vitest';
import {
	setManagerRoles,
	addTask,
	amendForm,
	amendRequest,
	createJob,
	hireEmployee,
	recordRequestsThread,
	rejectRequest,
	editTask,
	submitRequest,
	withdrawRequest,
	type Outcome,
	type PayMe
} from '../../src/core';
import { createTestPayMe, leadership, member, minecraftAccount } from '../support/payme';

const screenshot = { name: 'proof.png', url: 'https://cdn.example/proof.png' };
const clearer = { name: 'clearer.png', url: 'https://cdn.example/clearer.png' };
const alex = member('user-alex', 'role-courier');
const courierManager = member('user-casey', 'role-courier-manager');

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

/** Alex, a Courier, submits R-1 for Deliver Parcel. */
function pendingParcel() {
	const payMe = createTestPayMe();
	const courier = job(payMe, 'Courier');
	const parcel = created(addTask(payMe, leadership(), { name: 'Deliver Parcel', rate: '100', jobIds: [courier.id] }));
	created(hireEmployee(payMe, leadership(), member('user-alex'), minecraftAccount('Alex_42')));
	recordRequestsThread(payMe, 'user-alex', { channelId: 'channel-alex', pinnedMessageId: 'pin-alex', threadId: 'thread-alex' });
	created(submitRequest(payMe, alex, { taskId: parcel.id, notes: 'Done', link: null, files: [screenshot] }));
	return { payMe, courier };
}

function rejectedParcel() {
	const scenario = pendingParcel();
	created(rejectRequest(scenario.payMe, courierManager, 1, 'Blurry screenshot'));
	return scenario;
}

describe('Amending a Rejected Payment Request', () => {
	it('returns it to Pending in a new round, keeping the original Evidence and adding the new', () => {
		const { payMe } = rejectedParcel();

		const outcome = amendRequest(payMe, alex, 1, { notes: ' Retook it ', link: 'https://example.com/more', files: [clearer] });

		expect(outcome).toMatchObject({ ok: true, value: { state: 'pending', round: 2 } });
		expect(payMe.requests.load(1)?.evidence).toEqual([
			{ round: 1, kind: 'notes', text: 'Done' },
			{ round: 1, kind: 'attachment', ...screenshot },
			{ round: 2, kind: 'notes', text: 'Retook it' },
			{ round: 2, kind: 'link', url: 'https://example.com/more' },
			{ round: 2, kind: 'attachment', ...clearer }
		]);
		expect(payMe.requests.load(1)?.history.at(-1)).toMatchObject({
			from: 'rejected',
			to: 'pending',
			actorUserId: 'user-alex',
			reason: null
		});
	});

	it('needs notes and a valid link', () => {
		const { payMe } = rejectedParcel();

		expect(amendRequest(payMe, alex, 1, { notes: ' ', link: null, files: [clearer] })).toEqual({ ok: false, error: { code: 'notes-required' } });
		expect(amendRequest(payMe, alex, 1, { notes: 'More', link: 'nope', files: [] })).toEqual({
			ok: false,
			error: { code: 'invalid-link', link: 'nope' }
		});
	});
});

describe('A refused amendment or withdrawal', () => {
	it('leaves a Pending request exactly as it was, in its first round with its original Evidence', () => {
		const { payMe } = pendingParcel();
		const before = payMe.requests.load(1);

		expect(amendRequest(payMe, alex, 1, { notes: 'More', link: null, files: [clearer] })).toMatchObject({
			ok: false,
			error: { code: 'cannot-amend' }
		});
		expect(withdrawRequest(payMe, courierManager, 1)).toMatchObject({ ok: false, error: { code: 'not-your-request' } });
		expect(payMe.requests.load(1)).toEqual(before);
	});
});

describe('Withdrawing while a Manager decides', () => {
	function rejectedJustBeforeSaving(payMe: PayMe) {
		const apply = payMe.requests.apply;
		let interleaved = false;
		payMe.requests.apply = (number, change) => {
			if (!interleaved) {
				interleaved = true;
				created(rejectRequest(payMe, courierManager, number, 'Blurry screenshot'));
			}
			return apply(number, change);
		};
	}

	it('still withdraws a request a Manager rejected in the meantime, since a Rejected request can be withdrawn', () => {
		const { payMe } = pendingParcel();
		rejectedJustBeforeSaving(payMe);

		expect(withdrawRequest(payMe, alex, 1)).toMatchObject({ ok: true, value: { state: 'withdrawn' } });
		expect(payMe.requests.load(1)?.history.map((entry) => entry.to)).toEqual(['pending', 'rejected', 'withdrawn']);
	});
});

describe('Amending a request for a Task that needs no notes', () => {
	it('accepts blank notes alongside a link or file, but not an empty amendment', () => {
		const { payMe } = rejectedParcel();
		created(editTask(payMe, leadership(), payMe.requests.load(1)!.taskId, { notesRequired: false }));

		expect(amendRequest(payMe, alex, 1, { notes: ' ', link: null, files: [] })).toEqual({ ok: false, error: { code: 'amendment-empty' } });
		expect(created(amendRequest(payMe, alex, 1, { notes: ' ', link: null, files: [clearer] })).state).toBe('pending');
	});
});

describe('Opening the amend form', () => {
	it("requires notes when the request's Task needs them, and not once Leadership drops the requirement", () => {
		const { payMe } = rejectedParcel();

		expect(amendForm(payMe, alex, 1)).toMatchObject({ ok: true, value: { notesRequired: true, notesHint: 'What did you change or add?' } });
		created(editTask(payMe, leadership(), payMe.requests.load(1)!.taskId, { notesRequired: false }));
		expect(amendForm(payMe, alex, 1)).toMatchObject({
			ok: true,
			value: { notesRequired: false, notesHint: 'What did you change or add? Optional.' }
		});
	});

	it('refuses a request that cannot be amended', () => {
		const { payMe } = pendingParcel();

		expect(amendForm(payMe, alex, 1)).toEqual({ ok: false, error: { code: 'cannot-amend', number: 1, state: 'pending' } });
	});
});

describe('What resubmitting posts', () => {
	it('posts the added Evidence as one new round: an entry in the Requests Thread and a review copy for each eligible Review Channel', () => {
		const { payMe, courier } = rejectedParcel();

		const outcome = amendRequest(payMe, alex, 1, { notes: 'Retook it', link: 'https://example.com/more', files: [clearer] });

		const fields = [
			{ name: 'Notes', value: 'Retook it' },
			{ name: 'Link', value: 'https://example.com/more' }
		];
		expect(outcome.ok && outcome.effects).toEqual([
			{ type: 'update-entry-actions', requestNumber: 1, round: 1, actions: [] },
			{
				type: 'post-round',
				requestNumber: 1,
				round: 2,
				employeeUserId: 'user-alex',
				entryCard: {
					tone: 'info',
					title: 'R-1 · Deliver Parcel',
					description: 'Amended and resubmitted by <@user-alex>, Pending review.',
					fields,
					footer: 'Resubmission 1'
				},
				actions: ['withdraw'],
				reviewCard: {
					tone: 'info',
					title: 'R-1 · Deliver Parcel',
					description: 'From <@user-alex> (Alex_42)',
					fields,
					footer: 'Resubmission 1'
				},
				reviewChannels: [{ jobId: courier.id, channelId: 'review-courier' }],
				files: [clearer]
			}
		]);
	});
});

describe('Withdrawing a Payment Request', () => {
	it('moves a Pending request to Withdrawn, marks its Requests Thread entry and deletes its review copies', () => {
		const { payMe } = pendingParcel();

		expect(withdrawRequest(payMe, alex, 1)).toEqual({
			ok: true,
			value: payMe.requests.load(1),
			effects: [
				{
					type: 'update-request-entry',
					requestNumber: 1,
					round: 1,
					card: {
						tone: 'neutral',
						title: 'R-1 · Deliver Parcel',
						description: '**Withdrawn** by <@user-alex>',
						fields: [{ name: 'Notes', value: 'Done' }],
						footer: undefined
					},
					actions: []
				},
				{ type: 'delete-review-copies', requestNumber: 1, messages: [] }
			]
		});
		expect(payMe.requests.load(1)?.history.at(-1)).toMatchObject({ from: 'pending', to: 'withdrawn', actorUserId: 'user-alex' });
	});

	it('deletes the review copies of every round, keeping the Requests Thread entries', () => {
		const { payMe, courier } = rejectedParcel();
		payMe.requests.recordMessage(1, { round: 1, jobId: null, channelId: 'thread-alex', messageId: 'entry-1' });
		payMe.requests.recordMessage(1, { round: 1, jobId: courier.id, channelId: 'review-courier', messageId: 'copy-1' });
		created(amendRequest(payMe, alex, 1, { notes: 'Retook it', link: null, files: [clearer] }));
		payMe.requests.recordMessage(1, { round: 2, jobId: null, channelId: 'thread-alex', messageId: 'entry-2' });
		payMe.requests.recordMessage(1, { round: 2, jobId: courier.id, channelId: 'review-courier', messageId: 'copy-2' });

		expect(withdrawRequest(payMe, alex, 1)).toMatchObject({
			effects: expect.arrayContaining([
				{
					type: 'delete-review-copies',
					requestNumber: 1,
					messages: [
						{ channelId: 'review-courier', messageId: 'copy-1' },
						{ channelId: 'review-courier', messageId: 'copy-2' }
					]
				}
			])
		});
	});
});
