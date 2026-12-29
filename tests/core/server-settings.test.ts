import { describe, expect, it } from 'vitest';
import { auditorRoleId, changeSettings, createJob, employeeCategoryId, linkEmployee, setManagerRoles } from '../../src/core';
import { createTestPayMe, leadership, member, minecraftAccount } from '../support/payme';

const staff = { employeeCategoryId: 'category-staff', auditorRoleId: null };

describe('The Employee Channel category', () => {
	it("is PayMe's own until an administrator picks one, which only they can", () => {
		const payMe = createTestPayMe();

		expect(employeeCategoryId(payMe)).toBeNull();
		expect(changeSettings(payMe, member('user-casey', 'role-manager'), staff)).toEqual({ ok: false, error: { code: 'not-permitted' } });
		expect(changeSettings(payMe, leadership(), staff)).toMatchObject({
			ok: true,
			effects: [{ card: { description: 'New Employee Channels will be created in <#category-staff>. There is no Auditor role.' } }]
		});
		expect(employeeCategoryId(payMe)).toBe('category-staff');
	});

	it('is kept separately by each server', () => {
		const first = createTestPayMe();
		const second = createTestPayMe();
		changeSettings(first, leadership(), { ...staff, employeeCategoryId: 'category-first' });

		expect(employeeCategoryId(second)).toBeNull();
	});
});

describe('The Auditor role', () => {
	function serverWithChannels() {
		const payMe = createTestPayMe();
		createJob(payMe, leadership(), { name: 'Courier', employeeRoleId: 'role-courier', reviewChannelId: 'channel-review' });
		setManagerRoles(payMe, leadership(), 1, ['role-courier-manager'], []);
		linkEmployee(payMe, leadership(), member('user-alex', 'role-courier'), minecraftAccount('Alex_42'), 'channel-alex');
		return payMe;
	}

	it("can read every Employee Channel, Review Channel and #payouts once it's set, and is replaced when changed", () => {
		const payMe = serverWithChannels();

		const set = changeSettings(payMe, leadership(), { ...staff, auditorRoleId: 'role-auditor' });
		expect(set).toMatchObject({
			ok: true,
			effects: [
				{ type: 'set-auditor-access', channelIds: ['channel-alex', 'channel-review'], roleId: 'role-auditor', previousRoleId: null },
				{ card: { description: expect.stringContaining('<@&role-auditor> can read every PayMe channel.') } }
			]
		});
		expect(auditorRoleId(payMe)).toBe('role-auditor');

		expect(changeSettings(payMe, leadership(), { ...staff, auditorRoleId: null })).toMatchObject({
			effects: [{ type: 'set-auditor-access', roleId: null, previousRoleId: 'role-auditor' }, { type: 'private-reply' }]
		});
		expect(auditorRoleId(payMe)).toBeNull();
	});

	it('changes no channels when it stays the same', () => {
		const payMe = serverWithChannels();
		changeSettings(payMe, leadership(), { ...staff, auditorRoleId: 'role-auditor' });

		const outcome = changeSettings(payMe, leadership(), { ...staff, auditorRoleId: 'role-auditor' });
		expect(outcome.ok && outcome.effects.map((effect) => effect.type)).toEqual(['private-reply']);
	});

	it("can't be a Job's Employee or manager role", () => {
		const payMe = serverWithChannels();

		for (const roleId of ['role-courier', 'role-courier-manager']) {
			expect(changeSettings(payMe, leadership(), { ...staff, auditorRoleId: roleId })).toEqual({
				ok: false,
				error: { code: 'auditor-role-in-use', roleId }
			});
		}
		expect(auditorRoleId(payMe)).toBeNull();
		expect(employeeCategoryId(payMe)).toBeNull();
	});
});
