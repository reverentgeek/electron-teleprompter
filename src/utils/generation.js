// A per-key generation gate for async work where only the newest request may commit.
export function createGenerationGate() {
	const generations = new Map();
	return {
		begin( key ) {
			const generation = ( generations.get( key ) ?? 0 ) + 1;
			generations.set( key, generation );
			return generation;
		},
		isCurrent( key, generation ) {
			return generations.get( key ) === generation;
		}
	};
}
