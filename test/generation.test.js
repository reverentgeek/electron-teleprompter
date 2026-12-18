import test from "node:test";
import assert from "node:assert/strict";
import { createGenerationGate } from "../src/utils/generation.js";

test( "only the newest overlapping request for a key may commit", () => {
	const gate = createGenerationGate();
	const older = gate.begin( "doc-a" );
	const newer = gate.begin( "doc-a" );

	assert.equal( gate.isCurrent( "doc-a", older ), false );
	assert.equal( gate.isCurrent( "doc-a", newer ), true );
} );

test( "requests for different docs do not cancel one another", () => {
	const gate = createGenerationGate();
	const a = gate.begin( "doc-a" );
	const b = gate.begin( "doc-b" );
	gate.begin( "doc-a" );

	assert.equal( gate.isCurrent( "doc-a", a ), false );
	assert.equal( gate.isCurrent( "doc-b", b ), true );
} );
