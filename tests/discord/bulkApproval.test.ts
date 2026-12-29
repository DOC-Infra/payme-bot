import { container, InteractionHandlerTypes, SapphireClient } from '@sapphire/framework';
import { ButtonInteraction, PermissionFlagsBits } from 'discord.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { addTask, createJob, hireEmployee, recordRequestsThread, submitRequest, type PayMe } from '../../src/core';
import { encodeCustomId } from '../../src/discord/customIds';
import { payMeFor } from '../../src/discord/servers';
import { ButtonHandler } from '../../src/interaction-handlers/reviewButton';
import { startFakeDiscord } from '../support/discord';
import { leadership, member, minecraftAccount } from '../support/payme';

vi.mock('../../src/discord/dashboard');
vi.mock('../../src/discord/ratesChannel');

/** Discord's limit on edits by ID in one channel, with the window shortened to keep the test quick. */
const editsPerWindow = 5;
const windowMs = 1000;
const employees = 4;
const requestsEach = 3;
const guildId = '100000000000000002';
const reviewerId = '100000000000000003';

let discord: Awaited<ReturnType<typeof startFakeDiscord>>;
let client: SapphireClient;
let dataDir: string;

beforeAll(async () => {
	discord = await startFakeDiscord({ editsPerWindow, windowMs, latencyMs: 5 });
	dataDir = mkdtempSync(join(tmpdir(), 'payme-'));
	container.config = { discordToken: 'token', dataDir, treasuryApiKey: null };
	client = new SapphireClient({ intents: [], rest: { api: discord.api } });
	client.rest.setToken('token');
	await client.guilds.fetch(guildId);
});

afterAll(async () => {
	await client.destroy();
	await discord.close();
	rmSync(dataDir, { recursive: true, force: true });
});

/** Files `requestsEach` Pending requests for each of `employees` Employees, with their review copies in one Review Channel. */
async function pendingRequests(payMe: PayMe) {
	const reviewChannelId = discord.addChannel(guildId);
	await client.channels.fetch(reviewChannelId);
	const job = createJob(payMe, leadership(), { name: 'Courier', employeeRoleId: 'role-courier', reviewChannelId });
	if (!job.ok) throw new Error(job.error.code);
	const task = addTask(payMe, leadership(), { name: 'Deliver Parcel', rate: '100', jobIds: [job.value.id] });
	if (!task.ok) throw new Error(task.error.code);

	const copies: { requestNumber: number; channelId: string; messageId: string; entryId: string }[] = [];
	for (let index = 0; index < employees; index++) {
		const userId = discord.newId();
		const channelId = discord.addChannel(guildId);
		const threadId = discord.addChannel(guildId, channelId);
		await client.channels.fetch(threadId);
		hireEmployee(payMe, leadership(), member(userId), minecraftAccount(`Alex_${index}`));
		recordRequestsThread(payMe, userId, { channelId, pinnedMessageId: discord.newId(), threadId });

		for (let filed = 0; filed < requestsEach; filed++) {
			const request = submitRequest(payMe, member(userId, 'role-courier'), {
				taskId: task.value.id,
				notes: 'Done',
				link: 'https://example.com/proof',
				files: []
			});
			if (!request.ok) throw new Error(request.error.code);
			const { number } = request.value;
			const copy = { requestNumber: number, channelId: reviewChannelId, messageId: discord.newId(), entryId: discord.newId() };
			payMe.requests.recordMessage(number, { round: 1, jobId: null, channelId: threadId, messageId: copy.entryId });
			payMe.requests.recordMessage(number, { round: 1, jobId: job.value.id, channelId: copy.channelId, messageId: copy.messageId });
			copies.push(copy);
		}
	}
	return copies;
}

it("shows each of many approvals made at once without waiting for the Review Channel's edit limit", async () => {
	const copies = await pendingRequests(payMeFor(guildId));
	const store = container.stores.get('interaction-handlers');
	const handler = new ButtonHandler(
		{ name: 'reviewButton', path: '', root: '', store },
		{ interactionHandlerType: InteractionHandlerTypes.Button }
	);

	const waits = await Promise.all(
		copies.map(async ({ requestNumber, channelId, messageId, entryId }) => {
			const id = { kind: 'review-button', action: 'approve', requestNumber } as const;
			const permissions = String(PermissionFlagsBits.Administrator);
			const press = discord.press({ guildId, channelId, messageId, customId: encodeCustomId(id), userId: reviewerId, permissions });
			const interaction: ButtonInteraction = Reflect.construct(ButtonInteraction, [client, press]);
			const pressedAt = Date.now();
			await handler.run(interaction, id);
			const shown = discord.shown(messageId);
			expect(shown?.body).toContain('**Approved**');
			expect(discord.shown(entryId)?.body).toContain('**Approved**');
			return shown!.at - pressedAt;
		})
	);

	expect(discord.refused).toEqual([]);
	expect(Math.max(...waits)).toBeLessThan(windowMs);
});
