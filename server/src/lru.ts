/**
 * A bounded in-memory cache: once there are more than `max` entries, the one used longest ago goes.
 */
export function createLruCache<V>(max: number) {
	const entries = new Map<string, V>();
	return {
		get(key: string): V | undefined {
			const value = entries.get(key);
			if (value !== undefined) {
				entries.delete(key);
				entries.set(key, value);
			}
			return value;
		},
		set(key: string, value: V) {
			entries.delete(key);
			entries.set(key, value);
			if (entries.size > max)
				entries.delete(entries.keys().next().value as string);
		},
		get size() {
			return entries.size;
		},
	};
}
