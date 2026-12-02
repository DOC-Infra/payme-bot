import { ApplyOptions } from '@sapphire/decorators';
import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ModalSubmitInteraction } from 'discord.js';
import { changeSettings } from '../core';
import { decodeCustomId } from '../discord/customIds';
import { auditorRoleFieldId, employeeCategoryFieldId } from '../discord/dashboard';
import { runAsActor } from '../discord/runner';

@ApplyOptions<InteractionHandler.Options>({
	interactionHandlerType: InteractionHandlerTypes.ModalSubmit
})
export class ModalHandler extends InteractionHandler {
	public async run(interaction: ModalSubmitInteraction) {
		await interaction.deferReply({ flags: MessageFlags.Ephemeral });
		const employeeCategoryId = interaction.fields.getSelectedChannels(employeeCategoryFieldId, true).first()!.id;
		const auditorRoleId = interaction.fields.getSelectedRoles(auditorRoleFieldId)?.first()?.id ?? null;
		await runAsActor(interaction, { code: 'not-permitted' }, (actor, payMe) =>
			changeSettings(payMe, actor, { employeeCategoryId, auditorRoleId })
		);
	}

	public override parse(interaction: ModalSubmitInteraction) {
		return decodeCustomId(interaction.customId)?.kind === 'settings-modal' ? this.some() : this.none();
	}
}
