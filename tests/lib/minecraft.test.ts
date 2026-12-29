import { describe, expect, it } from 'vitest';
import { lookUpMinecraftAccount } from '../../src/lib/minecraft';

function answering(status: number, body: string) {
	const urls: string[] = [];
	const fetcher = async (url: string | URL | Request) => {
		urls.push(String(url));
		return new Response(status === 204 ? null : body, { status });
	};
	return { urls, fetcher: fetcher as typeof fetch };
}

describe('Looking up a Minecraft account', () => {
	it('finds a Java account through Mojang, with its UUID dashed and its name as Mojang capitalizes it', async () => {
		const { urls, fetcher } = answering(200, '{"id":"069A79F444E94726A5BEFCA90E38AAF5","name":"Notch"}');

		expect(await lookUpMinecraftAccount('notch', fetcher)).toEqual({
			ok: true,
			effects: [],
			value: { uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', name: 'Notch' }
		});
		expect(urls).toEqual(['https://api.mojang.com/users/profiles/minecraft/notch']);
	});

	it('finds a Bedrock account through GeyserMC by its gamertag, giving it the Floodgate UUID of its XUID', async () => {
		const { urls, fetcher } = answering(200, '{"xuid":2535428650051123}');

		expect(await lookUpMinecraftAccount('.Sam_7', fetcher)).toEqual({
			ok: true,
			effects: [],
			value: { uuid: '00000000-0000-0000-0009-01f57c0a2633', name: '.Sam_7' }
		});
		expect(urls).toEqual(['https://api.geysermc.org/v2/xbox/xuid/Sam%207']);
	});

	it.each([
		['Alex_42', 404, '{"errorMessage":"Couldn\'t find any profile with name Alex_42"}'],
		['.Sam_7', 503, '{"message":"Unable to find user in our cache. Please try specifying their Floodgate UUID instead"}']
	])('says %s is unknown when no account has that name', async (name, status, body) => {
		expect(await lookUpMinecraftAccount(name, answering(status, body).fetcher)).toEqual({
			ok: false,
			error: { code: 'unknown-minecraft-name', name }
		});
	});

	it('says the lookup failed when the service is down or answers something unexpected', async () => {
		const down = async () => {
			throw new Error('offline');
		};
		for (const fetcher of [down as typeof fetch, answering(500, '').fetcher, answering(200, '{}').fetcher]) {
			expect(await lookUpMinecraftAccount('Alex_42', fetcher)).toEqual({
				ok: false,
				error: { code: 'minecraft-lookup-failed', name: 'Alex_42' }
			});
		}
	});

	it('refuses an invalid Minecraft Name without looking it up', async () => {
		const { urls, fetcher } = answering(200, '{}');

		expect(await lookUpMinecraftAccount('Alex 42', fetcher)).toEqual({ ok: false, error: { code: 'invalid-minecraft-name', name: 'Alex 42' } });
		expect(urls).toEqual([]);
	});
});
