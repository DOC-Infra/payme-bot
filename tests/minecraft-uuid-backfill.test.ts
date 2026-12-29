import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPayMe, employeesWithoutMinecraftUuid, getEmployee, recordMinecraftUuid } from '../src/core';
import { migrations } from '../src/storage/migrations';
import { openStorage } from '../src/storage/storage';

const uuidMigration = migrations.findIndex((migration) => migration.name === '0020-employee-minecraft-uuid');

/** A database migrated up to just before Minecraft UUIDs, holding one Employee. */
function olderDatabase(): string {
	const path = join(mkdtempSync(join(tmpdir(), 'payme-')), 'payme.db');
	const storage = openStorage(path, migrations.slice(0, uuidMigration));
	storage.db.$client.exec("INSERT INTO employees (user_id, minecraft_name) VALUES ('user-alex', 'Alex_42');");
	storage.close();
	return path;
}

describe('Employees hired before PayMe recorded Minecraft UUIDs', () => {
	it('keep their Minecraft Name with no UUID until one is recorded', () => {
		const payMe = createPayMe(openStorage(olderDatabase()));

		expect(employeesWithoutMinecraftUuid(payMe).map((employee) => employee.minecraftName)).toEqual(['Alex_42']);

		recordMinecraftUuid(payMe, 'user-alex', '069a79f4-44e9-4726-a5be-fca90e38aaf5');

		expect(getEmployee(payMe, 'user-alex')).toMatchObject({ minecraftName: 'Alex_42', minecraftUuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5' });
		expect(employeesWithoutMinecraftUuid(payMe)).toEqual([]);
	});
});
