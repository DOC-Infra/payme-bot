import { saveSetting, selectSetting } from '../storage/settings';
import type { Actor } from './actor';
import { notice, type Effect } from './effects';
import { allEmployees } from './employees';
import { allJobs } from './jobs';
import { fail, succeed, type Outcome } from './outcome';
import type { PayMe } from './payme';
import { requireLeadership } from './permissions';

const employeeCategoryKey = 'employee-category';
const auditorRoleKey = 'auditor-role';

export interface ServerSettings {
	employeeCategoryId: string;
	auditorRoleId: string | null;
}

/** The category Leadership picked for new Employee Channels, or null to use PayMe's own "Employees" category. */
export function employeeCategoryId(payMe: PayMe): string | null {
	return selectSetting(payMe.storage, employeeCategoryKey);
}

/** The role that can read, but not write in, every channel PayMe keeps, or null when there is none. */
export function auditorRoleId(payMe: PayMe): string | null {
	return selectSetting(payMe.storage, auditorRoleKey);
}

export function changeSettings(payMe: PayMe, actor: Actor, settings: ServerSettings): Outcome {
	const refused = requireLeadership(payMe, actor);
	if (refused) return refused;

	const { auditorRoleId: roleId } = settings;
	if (roleId && allJobs(payMe).some((job) => job.employeeRoleId === roleId || job.managerRoleIds.includes(roleId))) {
		return fail({ code: 'auditor-role-in-use', roleId });
	}

	const previousRoleId = auditorRoleId(payMe);
	saveSetting(payMe.storage, employeeCategoryKey, settings.employeeCategoryId);
	saveSetting(payMe.storage, auditorRoleKey, roleId);

	const auditors = roleId ? `<@&${roleId}> can read every PayMe channel.` : 'There is no Auditor role.';
	const effects: Effect[] = [
		{ type: 'private-reply', card: notice(`New Employee Channels will be created in <#${settings.employeeCategoryId}>. ${auditors}`) }
	];
	if (roleId !== previousRoleId) effects.unshift({ type: 'set-auditor-access', channelIds: payMeChannelIds(payMe), roleId, previousRoleId });
	return succeed(effects);
}

/** Every Employee Channel and Review Channel. #payouts is found by name, so it is not among them. */
function payMeChannelIds(payMe: PayMe): string[] {
	const employeeChannels = allEmployees(payMe).flatMap((employee) => (employee.channelId ? [employee.channelId] : []));
	return [...employeeChannels, ...allJobs(payMe).map((job) => job.reviewChannelId)];
}
