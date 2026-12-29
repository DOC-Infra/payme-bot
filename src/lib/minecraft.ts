import { fail, isValidMinecraftName, succeed, type MinecraftAccount, type Outcome } from '../core';

type Fetch = typeof fetch;

/**
 * Looks up the Minecraft account with this Minecraft Name: a Java account through Mojang, or, for a Bedrock name starting with a dot, the
 * Floodgate account of the Xbox gamertag through GeyserMC.
 */
export async function lookUpMinecraftAccount(name: string, fetcher: Fetch = fetch): Promise<Outcome<MinecraftAccount>> {
	if (!isValidMinecraftName(name)) return fail({ code: 'invalid-minecraft-name', name });
	try {
		const account = name.startsWith('.') ? await bedrockAccount(name, fetcher) : await javaAccount(name, fetcher);
		return account ? succeed([], account) : fail({ code: 'unknown-minecraft-name', name });
	} catch {
		return fail({ code: 'minecraft-lookup-failed', name });
	}
}

/** The account with its Minecraft Name as Mojang capitalizes it. */
async function javaAccount(name: string, fetcher: Fetch): Promise<MinecraftAccount | null> {
	const response = await fetcher(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`);
	if (response.status === 404 || response.status === 204) return null;
	if (!response.ok) throw new Error(`Mojang answered ${response.status}`);
	const profile = (await response.json()) as { id?: unknown; name?: unknown };
	if (typeof profile.id !== 'string' || !/^[0-9a-f]{32}$/i.test(profile.id)) throw new Error('Mojang answered without a UUID');
	return { uuid: dashed(profile.id.toLowerCase()), name: typeof profile.name === 'string' ? profile.name : name };
}

/** Floodgate names a Bedrock player with a dot and their gamertag, spaces turned to underscores, and gives them the UUID 0-XUID. */
async function bedrockAccount(name: string, fetcher: Fetch): Promise<MinecraftAccount | null> {
	const gamertag = name.slice(1).replaceAll('_', ' ');
	const response = await fetcher(`https://api.geysermc.org/v2/xbox/xuid/${encodeURIComponent(gamertag)}`);
	const body = await response.text();
	// GeyserMC only knows gamertags it has seen on a Geyser server, and answers 503 for any other.
	if (response.status === 404 || (response.status === 503 && body.includes('Unable to find user'))) return null;
	if (!response.ok) throw new Error(`GeyserMC answered ${response.status}`);
	const xuid = /"xuid"\s*:\s*"?(\d+)"?/.exec(body)?.[1];
	if (!xuid) throw new Error('GeyserMC answered without an XUID');
	return { uuid: dashed(BigInt(xuid).toString(16).padStart(32, '0')), name };
}

function dashed(hex: string): string {
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
