import { container } from '@sapphire/framework';
import type { APIButtonComponentWithCustomId } from 'discord.js';
import { describe, expect, it } from 'vitest';
import type { Payout } from '../../src/core';
import { decodeCustomId } from '../../src/discord/customIds';
import { settleButtons, treasuryConfirmation } from '../../src/discord/payouts';

function useTreasuryKey(treasuryApiKey: string | null) {
	container.config = { discordToken: 'token', dataDir: 'data', treasuryApiKey };
}

function described(buttons: { toJSON(): unknown }[]) {
	return buttons.map((button) => {
		const { label, custom_id } = button.toJSON() as APIButtonComponentWithCustomId;
		return [label, decodeCustomId(custom_id)];
	});
}

const paid = { kind: 'payout-button', action: 'paid', payoutNumber: 3, revision: 2 };
const discard = { kind: 'payout-button', action: 'discard', payoutNumber: 3, revision: 2 };

describe('Settle buttons', () => {
	it('are Mark paid and Discard alone without a Treasury API key', () => {
		useTreasuryKey(null);

		expect(described(settleButtons(3, 2))).toEqual([
			['Mark paid', paid],
			['Discard', discard]
		]);
	});

	it('start with Pay through Treasury when there is a key', () => {
		useTreasuryKey('jwt-key');

		expect(described(settleButtons(3, 2))[0]).toEqual(['Pay through Treasury', { ...paid, action: 'treasury' }]);
	});
});

describe('Confirming a payment through the Treasury', () => {
	it("goes on the Payout's own message: the Treasury button becomes the one that pays, beside Mark paid and Discard", () => {
		useTreasuryKey('jwt-key');
		const payout = { number: 3, revision: 2, total: 150025, minecraftName: 'Alex_42' } as Payout;

		const confirmation = treasuryConfirmation({ payout, playerUuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', retry: false });

		expect(confirmation.content).toContain('Pay P-3, **$1,500.25** to **Alex_42** (`069a79f4-44e9-4726-a5be-fca90e38aaf5`)');
		expect(confirmation.components).toHaveLength(1);
		expect(described(confirmation.components[0].components)).toEqual([
			['Pay $1,500.25', { ...paid, action: 'confirm-treasury' }],
			['Mark paid', paid],
			['Discard', discard]
		]);
	});
});
