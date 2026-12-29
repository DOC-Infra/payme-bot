import { ApplyOptions } from '@sapphire/decorators';
import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { checkTreasuryPayment, discardPayout, markPayoutPaid, payThroughTreasury, type Actor, type PayMe } from '../core';
import { decodeCustomId, type PayoutButton } from '../discord/customIds';
import { treasuryConfirmation, treasuryFor } from '../discord/payouts';
import { acknowledge, runAsActor } from '../discord/runner';

@ApplyOptions<InteractionHandler.Options>({
	interactionHandlerType: InteractionHandlerTypes.Button
})
export class ButtonHandler extends InteractionHandler {
	public async run(interaction: ButtonInteraction, button: InteractionHandler.ParseResult<this>) {
		await acknowledge(interaction);
		await runAsActor(interaction, { code: 'not-permitted' }, (actor, payMe) => this.press(interaction, payMe, actor, button));
	}

	public override parse(interaction: ButtonInteraction) {
		const id = decodeCustomId(interaction.customId);
		return id?.kind === 'payout-button' ? this.some(id) : this.none();
	}

	private async press(interaction: ButtonInteraction, payMe: PayMe, actor: Actor, button: PayoutButton) {
		const { action, payoutNumber, revision } = button;
		if (action === 'paid') return markPayoutPaid(payMe, actor, payoutNumber, revision);
		if (action === 'discard') return discardPayout(payMe, actor, payoutNumber, revision);

		const treasury = interaction.guildId ? treasuryFor(interaction.guildId, actor.userId) : null;
		if (action === 'confirm-treasury') return payThroughTreasury(payMe, actor, payoutNumber, revision, treasury);
		const plan = checkTreasuryPayment(payMe, actor, payoutNumber, revision, treasury);
		if (!plan.ok) return plan;
		await interaction.followUp({ ...treasuryConfirmation(plan.value), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
		return null;
	}
}
