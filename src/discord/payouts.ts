import { container } from '@sapphire/framework';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { formatAmount, payoutLabel, type Treasury, type TreasuryPlan } from '../core';
import { createTreasury } from '../lib/treasury';
import { encodeCustomId, type PayoutButton } from './customIds';

/** The Treasury that pays this server's Payouts, logging every payment and its answer, or null when PayMe has no Treasury API key. */
export function treasuryFor(guildId: string, actorUserId: string): Treasury | null {
	const { treasuryApiKey } = container.config;
	if (!treasuryApiKey) return null;
	const treasury = createTreasury(treasuryApiKey);
	return {
		pay: async (payment) => {
			const what = `${payoutLabel(payment.number)} of ${payment.amount} to ${payment.playerUuid} on server ${guildId} for ${actorUserId}, key ${payment.idempotencyKey}`;
			container.logger.info(`Treasury: paying ${what}`);
			const answer = await treasury.pay(payment);
			if (answer.outcome === 'paid') container.logger.info(`Treasury: paid ${what}, transaction ${answer.txnId}`);
			else container.logger.warn(`Treasury: not paid ${what}: ${JSON.stringify(answer)}`);
			return answer;
		}
	};
}

/**
 * What Leadership is asked before PayMe pays a Payout through the Treasury, to show on the Payout's own message: the Pay through
 * Treasury button becomes the one that pays.
 */
export function treasuryConfirmation({ payout, playerUuid, retry }: TreasuryPlan) {
	const label = payoutLabel(payout.number);
	const amount = formatAmount(payout.total);
	const content = retry
		? `Retry paying ${label}, **${amount}** to **${payout.minecraftName}** (\`${playerUuid}\`), through the Treasury? It is the same payment as before, so the Treasury won't pay it twice.`
		: `Pay ${label}, **${amount}** to **${payout.minecraftName}** (\`${playerUuid}\`), through the Treasury? Don't if its Pay Command has already been run in-game.`;
	return { content, components: buttonRows(settleButtons(payout.number, payout.revision, amount)) };
}

/** With `confirming`, the amount Leadership is asked to confirm, the Treasury button pays it instead of asking. */
export function settleButtons(payoutNumber: number, revision: number, confirming?: string): ButtonBuilder[] {
	const pay = confirming
		? button({ action: 'confirm-treasury', payoutNumber, revision }, `Pay ${confirming}`, ButtonStyle.Primary)
		: button({ action: 'treasury', payoutNumber, revision }, 'Pay through Treasury', ButtonStyle.Primary);
	return [
		...(container.config.treasuryApiKey ? [pay] : []),
		button({ action: 'paid', payoutNumber, revision }, 'Mark paid', ButtonStyle.Success),
		button({ action: 'discard', payoutNumber, revision }, 'Discard', ButtonStyle.Danger)
	];
}

export function buttonRows(buttons: ButtonBuilder[]): ActionRowBuilder<ButtonBuilder>[] {
	const rows: ActionRowBuilder<ButtonBuilder>[] = [];
	for (let start = 0; start < buttons.length; start += 5) {
		rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(start, start + 5)));
	}
	return rows;
}

function button(payout: PayoutButton, label: string, style: ButtonStyle): ButtonBuilder {
	return new ButtonBuilder()
		.setCustomId(encodeCustomId({ kind: 'payout-button', ...payout }))
		.setLabel(label)
		.setStyle(style);
}
