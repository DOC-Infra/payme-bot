import {
	saveEmployee,
	selectEmployee,
	selectEmployeeIdByChannel,
	selectEmployees,
	updateMinecraftUuid,
	updateRequestsThread
} from '../storage/employees';
import type { Actor } from './actor';
import { notice, type Card, type Effect } from './effects';
import { managerRoleIdsOfHeldJobs } from './job-membership';
import { fail, succeed, type Failure, type Outcome } from './outcome';
import type { PayMe } from './payme';
import { requireLeadership } from './permissions';

export interface Employee {
	userId: string;
	minecraftName: string;
	/** Who the Employee is in Minecraft. Null only for Employees hired before PayMe recorded it, until it is looked up. */
	minecraftUuid: string | null;
	channelId: string | null;
	threadId: string | null;
	pinnedMessageId: string | null;
}

export function getEmployee(payMe: PayMe, userId: string): Employee | null {
	return selectEmployee(payMe.storage, userId);
}

/** The Employee whose Employee Channel this is, if any. */
export function employeeIdByChannel(payMe: PayMe, channelId: string): string | null {
	return selectEmployeeIdByChannel(payMe.storage, channelId);
}

/** A Minecraft account as looked up by its Minecraft Name. */
export interface MinecraftAccount {
	uuid: string;
	name: string;
}

export function allEmployees(payMe: PayMe): Employee[] {
	return selectEmployees(payMe.storage);
}

export interface RequestsThreadIds {
	channelId: string;
	pinnedMessageId: string;
	threadId: string;
}

export function recordRequestsThread(payMe: PayMe, userId: string, ids: RequestsThreadIds) {
	updateRequestsThread(payMe.storage, userId, ids);
}

/** Employees hired before PayMe recorded their Minecraft UUID. */
export function employeesWithoutMinecraftUuid(payMe: PayMe): Employee[] {
	return allEmployees(payMe).filter((employee) => employee.minecraftUuid === null);
}

export function recordMinecraftUuid(payMe: PayMe, userId: string, uuid: string) {
	updateMinecraftUuid(payMe.storage, userId, uuid);
}

/** Checks that the actor may hire the member, for example before asking them for a Minecraft Name. */
export function checkHire(payMe: PayMe, actor: Actor, hiree: Actor): Failure | null {
	const refused = requireLeadership(payMe, actor);
	if (refused) return refused;
	return getEmployee(payMe, hiree.userId) ? fail({ code: 'already-employee' }) : null;
}

export function hireEmployee(payMe: PayMe, actor: Actor, hiree: Actor, account: MinecraftAccount): Outcome<Employee> {
	const refused = requireLeadership(payMe, actor);
	if (refused) return refused;
	const { name: minecraftName, uuid: minecraftUuid } = account;
	if (!isValidMinecraftName(minecraftName)) return fail({ code: 'invalid-minecraft-name', name: minecraftName });

	const { storage } = payMe;
	return storage.transaction(() => {
		if (selectEmployee(storage, hiree.userId)) return fail({ code: 'already-employee' });

		saveEmployee(storage, { userId: hiree.userId, minecraftName, minecraftUuid, channelId: null, threadId: null, pinnedMessageId: null });
		const effects: Effect[] = [
			{
				type: 'create-employee-channel',
				employeeUserId: hiree.userId,
				name: minecraftName.toLowerCase(),
				viewerUserIds: [hiree.userId],
				viewerRoleIds: managerRoleIdsOfHeldJobs(payMe, hiree),
				...requestsThreadStart(hiree.userId, minecraftName)
			},
			logEntry(hiree.userId, `Hired by <@${actor.userId}> with Minecraft Name ${minecraftName}.`),
			{ type: 'private-reply', card: notice(`Hired <@${hiree.userId}> with Minecraft Name ${minecraftName}.`) }
		];
		return succeed(effects, selectEmployee(storage, hiree.userId)!);
	});
}

/** Checks that the actor may link the member to the channel, for example before asking for their Minecraft Name. */
export function checkEmployeeLink(payMe: PayMe, actor: Actor, userId: string, channelId: string): Failure | null {
	const refused = requireLeadership(payMe, actor);
	if (refused) return refused;
	const holder = selectEmployeeIdByChannel(payMe.storage, channelId);
	return holder !== null && holder !== userId ? fail({ code: 'employee-channel-taken', channelId }) : null;
}

export function linkEmployee(payMe: PayMe, actor: Actor, linked: Actor, account: MinecraftAccount, channelId: string): Outcome<Employee> {
	const refused = requireLeadership(payMe, actor);
	if (refused) return refused;
	const { name: minecraftName, uuid: minecraftUuid } = account;
	if (!isValidMinecraftName(minecraftName)) return fail({ code: 'invalid-minecraft-name', name: minecraftName });

	const { storage } = payMe;
	return storage.transaction(() => {
		const { userId } = linked;
		const taken = checkEmployeeLink(payMe, actor, userId, channelId);
		if (taken) return taken;

		const existing = selectEmployee(storage, userId);
		const reuse = existing !== null && existing.channelId === channelId && existing.threadId !== null;
		saveEmployee(
			storage,
			reuse
				? { ...existing, minecraftName, minecraftUuid }
				: { userId, minecraftName, minecraftUuid, channelId, threadId: null, pinnedMessageId: null }
		);

		const effects: Effect[] = [
			{ type: 'sync-employee-channel', channelId, employeeUserId: userId, viewerRoleIds: managerRoleIdsOfHeldJobs(payMe, linked) }
		];
		if (!reuse) effects.push({ type: 'start-requests-thread', employeeUserId: userId, channelId, ...requestsThreadStart(userId, minecraftName) });
		for (const change of linkChanges(existing, minecraftName, channelId, `<@${actor.userId}>`)) effects.push(logEntry(userId, change));
		effects.push({ type: 'private-reply', card: notice(`Linked <@${userId}> to <#${channelId}> with Minecraft Name ${minecraftName}.`) });
		return succeed(effects, selectEmployee(storage, userId)!);
	});
}

function linkChanges(existing: Employee | null, minecraftName: string, channelId: string, by: string): string[] {
	if (!existing) return [`Linked to <#${channelId}> by ${by} with Minecraft Name ${minecraftName}.`];

	const changes: string[] = [];
	if (existing.channelId !== channelId) {
		changes.push(existing.channelId ? `Moved from <#${existing.channelId}> to <#${channelId}> by ${by}.` : `Linked to <#${channelId}> by ${by}.`);
	}
	if (existing.minecraftName !== minecraftName) changes.push(`Minecraft Name changed from ${existing.minecraftName} to ${minecraftName} by ${by}.`);
	return changes;
}

function requestsThreadStart(userId: string, minecraftName: string) {
	return { pinnedMessage: pinnedMessageCard(userId, minecraftName), threadName: `Requests: ${minecraftName}` };
}

/** The pinned message at the top of an Employee Channel, which the Requests Thread starts from. */
export function pinnedMessageCard(userId: string, minecraftName: string): Card {
	return {
		tone: 'info',
		title: minecraftName,
		description:
			'Press **Request payment** to claim pay for a Task, or **Claim ticket** to claim a DOC ticket by its number. Every request and its outcome is logged in the Requests Thread below.',
		fields: [
			{ name: 'Employee', value: `<@${userId}>`, inline: true },
			{ name: 'Minecraft Name', value: minecraftName, inline: true }
		]
	};
}

function logEntry(employeeUserId: string, text: string): Effect {
	return { type: 'post-to-requests-thread', employeeUserId, card: notice(text, 'neutral'), ping: false };
}

/** 3 to 16 characters in all, counting the dot that starts a Bedrock player's name. */
export function isValidMinecraftName(name: string): boolean {
	return /^(?=.{3,16}$)\.?\w+$/.test(name);
}
