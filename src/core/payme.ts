import { requestStore, type RequestStore } from '../storage/requests';
import type { Storage } from '../storage/storage';

export interface PayMe {
	storage: Storage;
	/** Where Payment Requests are loaded from and saved to. */
	requests: RequestStore;
	/** Payouts being paid through the Treasury right now, which nothing else may change until it answers. */
	payingPayouts: Set<number>;
}

export function createPayMe(storage: Storage): PayMe {
	return { storage, requests: requestStore(storage), payingPayouts: new Set() };
}
