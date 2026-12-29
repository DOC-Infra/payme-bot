import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

export const applicationId = '100000000000000001';

export interface FakeDiscordOptions {
	/** How many edits by message ID Discord allows in one channel per window before making the rest wait. */
	editsPerWindow: number;
	windowMs: number;
	/** How long each call takes to answer. */
	latencyMs: number;
}

interface Channel {
	id: string;
	guildId: string;
	/** The channel a thread is in. */
	parentId?: string;
}

interface Press {
	guildId: string;
	channelId: string;
	messageId: string;
	customId: string;
	userId: string;
	/** The member's permissions bitfield. */
	permissions: string;
}

/** What a message was last changed to show, and when. */
interface Shown {
	body: string;
	at: number;
}

/**
 * A stand-in for Discord's HTTP API that answers the calls PayMe makes. Like Discord, it limits how often messages in one channel are
 * edited by ID, and does not count answers to an interaction, or edits of an interaction's own message, toward that limit.
 */
export async function startFakeDiscord(options: FakeDiscordOptions) {
	const channels = new Map<string, Channel>();
	const windows = new Map<string, { remaining: number; resetAt: number }>();
	const pressedMessages = new Map<string, string>();
	const shown = new Map<string, Shown>();
	const refused: string[] = [];
	let nextId = 200000000000000000n;
	const newId = () => String(nextId++);

	const message = (id: string, channelId: string) => ({
		id,
		channel_id: channelId,
		author: { id: applicationId, username: 'PayMe', discriminator: '0', avatar: null, bot: true },
		content: '',
		timestamp: new Date(0).toISOString(),
		edited_timestamp: null,
		tts: false,
		mention_everyone: false,
		mentions: [],
		mention_roles: [],
		attachments: [],
		embeds: [],
		pinned: false,
		type: 0
	});

	const channel = ({ id, guildId, parentId }: Channel) =>
		parentId
			? {
					id,
					type: 11,
					guild_id: guildId,
					parent_id: parentId,
					name: 'requests',
					thread_metadata: { archived: false, auto_archive_duration: 10080, locked: false, archive_timestamp: new Date(0).toISOString() }
				}
			: { id, type: 0, guild_id: guildId, name: 'channel', position: 0, permission_overwrites: [] };

	/** The headers of an edit by ID in the channel, or how long to wait when the channel has no edits left in this window. */
	function takeEdit(channelId: string): { headers: Record<string, string> } | { retryAfterMs: number } {
		const now = Date.now();
		let window = windows.get(channelId);
		if (!window || now >= window.resetAt)
			windows.set(channelId, (window = { remaining: options.editsPerWindow, resetAt: now + options.windowMs }));
		if (window.remaining === 0) return { retryAfterMs: window.resetAt - now };
		window.remaining--;
		return {
			headers: {
				'X-RateLimit-Bucket': 'edit-message',
				'X-RateLimit-Limit': String(options.editsPerWindow),
				'X-RateLimit-Remaining': String(window.remaining),
				'X-RateLimit-Reset-After': String((window.resetAt - now) / 1000)
			}
		};
	}

	async function answer(request: IncomingMessage, response: ServerResponse) {
		const body = await readBody(request);
		const json = (value: unknown, headers: Record<string, string> = {}, status = 200) =>
			response.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(value));
		const path = decodeURIComponent(new URL(request.url ?? '/', 'http://discord.invalid').pathname).replace(/^\/api\/v\d+/, '');
		const route = `${request.method} ${path}`;
		await sleep(options.latencyMs);

		const guild = /^GET \/guilds\/(\d+)$/.exec(route);
		if (guild) return json({ id: guild[1], name: 'Server', roles: [{ id: guild[1], name: '@everyone', permissions: '0', position: 0 }] });

		const fetched = /^GET \/channels\/(\d+)$/.exec(route);
		if (fetched && channels.has(fetched[1])) return json(channel(channels.get(fetched[1])!));

		const edit = /^PATCH \/channels\/(\d+)\/messages\/(\d+)$/.exec(route);
		if (edit) {
			const taken = takeEdit(edit[1]);
			if ('retryAfterMs' in taken) {
				const seconds = taken.retryAfterMs / 1000;
				return json({ message: 'You are being rate limited.', retry_after: seconds, global: false }, { 'Retry-After': String(seconds) }, 429);
			}
			shown.set(edit[2], { body, at: Date.now() });
			return json(message(edit[2], edit[1]), taken.headers);
		}

		const callback = /^POST \/interactions\/\d+\/([^/]+)\/callback$/.exec(route);
		if (callback) {
			// Type 7 answers the press by updating the message its button is on.
			if ((JSON.parse(body) as { type: number }).type === 7) shown.set(pressedMessages.get(callback[1])!, { body, at: Date.now() });
			return response.writeHead(204).end();
		}

		const original = /^PATCH \/webhooks\/\d+\/([^/]+)\/messages\/@original$/.exec(route);
		if (original) {
			const messageId = pressedMessages.get(original[1])!;
			shown.set(messageId, { body, at: Date.now() });
			return json(message(messageId, '0'));
		}

		refused.push(route);
		return json({ message: 'Not found', code: 0 }, {}, 404);
	}

	const server = createServer((request, response) => void answer(request, response));
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

	return {
		api: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`,
		newId,
		/** Calls PayMe made that this stand-in does not answer. */
		refused,
		addChannel(guildId: string, parentId?: string): string {
			const id = newId();
			channels.set(id, { id, guildId, parentId });
			return id;
		},
		/** What the message was last changed to show, or null if PayMe never changed it. */
		shown: (messageId: string): Shown | null => shown.get(messageId) ?? null,
		/** The interaction Discord sends when a member presses a button on a message. */
		press({ guildId, channelId, messageId, customId, userId, permissions }: Press) {
			const token = `token-${newId()}`;
			pressedMessages.set(token, messageId);
			return {
				id: newId(),
				application_id: applicationId,
				type: 3,
				token,
				version: 1,
				guild_id: guildId,
				channel: { id: channelId, type: 0 },
				member: {
					user: { id: userId, username: 'member', discriminator: '0', avatar: null },
					roles: [],
					permissions,
					joined_at: new Date(0).toISOString()
				},
				data: { custom_id: customId, component_type: 2 },
				message: message(messageId, channelId),
				app_permissions: '0',
				locale: 'en-US',
				entitlements: [],
				authorizing_integration_owners: {},
				attachment_size_limit: 0
			};
		},
		close: () => new Promise<void>((resolve) => server.close(() => resolve()))
	};
}

async function readBody(request: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString();
}
