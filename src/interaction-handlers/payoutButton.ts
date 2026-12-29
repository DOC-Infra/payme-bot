import { ApplyOptions } from '@sapphire/decorators';
import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import type { ButtonInteraction } from 'discord.js';
import { checkTreasuryPayment, discardPayout, markPayoutPaid, payThroughTreasury, type Actor, type Outcome, type PayMe, type Payout } from '../core';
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
		if (action === 'confirm-treasury') {
			return this.dismissOncePaid(interaction, await payThroughTreasury(payMe, actor, payoutNumber, revision, treasury));
		}
		const plan = checkTreasuryPayment(payMe, actor, payoutNumber, revision, treasury);
		if (!plan.ok) return plan;
		// The question goes on the Payout's own message, so there is one message to dismiss once it is paid.
		await interaction.editReply({ ...treasuryConfirmation(plan.value), allowedMentions: { parse: [] } });
		return null;
	}

	/** A Payout the Treasury has paid needs nothing more from Leadership, so its message is dismissed instead of updated. */
	private async dismissOncePaid(interaction: ButtonInteraction, paid: Outcome<Payout>): Promise<Outcome<Payout>> {
		if (!paid.ok) return paid;
		// The payment is made whatever Discord answers, so the rest, like the Requests Thread log, must still happen.
		await interaction.deleteReply().catch((error) => this.container.logger.warn('Could not dismiss a paid Payout message', error));
		return { ...paid, effects: paid.effects.filter((effect) => effect.type !== 'show-payout') };
	}
}
