import { join } from 'node:path';
import { rootDir } from './lib/constants';

export interface Config {
	discordToken: string;
	/** Where each server's database is kept, one file per server. */
	dataDir: string;
	/** The Treasury API key Payouts are paid through, or null to pay them only with the Pay Command. */
	treasuryApiKey: string | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
	if (!env.DISCORD_TOKEN) throw new Error('Missing required environment variable: DISCORD_TOKEN');
	return {
		discordToken: env.DISCORD_TOKEN,
		dataDir: env.DATA_DIR || join(rootDir, 'data'),
		treasuryApiKey: env.TREASURY_API_KEY?.trim() || null
	};
}
