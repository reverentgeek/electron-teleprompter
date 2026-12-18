import test from "node:test";
import assert from "node:assert/strict";
import { parseDirective } from "../src/client/directives.js";

test( "parses pause, stop and marker directives", () => {
	assert.deepEqual( parseDirective( "pause" ), { type: "pause", seconds: 0 } );
	assert.deepEqual( parseDirective( "pause: 3s" ), { type: "pause", seconds: 3 } );
	assert.deepEqual( parseDirective( "stop" ), { type: "stop" } );
	assert.deepEqual( parseDirective( "marker: Opening" ), { type: "marker", name: "Opening" } );
} );

test( "parses section target with optional WPM and rejects invalid input", () => {
	assert.deepEqual( parseDirective( "target: 1:20, wpm: 140" ), { type: "target", seconds: 80, wpm: 140 } );
	assert.deepEqual( parseDirective( "target: 0:45" ), { type: "target", seconds: 45, wpm: null } );
	assert.equal( parseDirective( "unknown" ), null );
	assert.equal( parseDirective( "target: 1:60, wpm: 140" ), null );
	assert.equal( parseDirective( "target: 1:20, wpm: 301" ), null );
} );

test( "incomplete and zero-duration commands remain ordinary text", () => {
	for ( const raw of [ "pause: never", "pause: 0s", "target: 0:00", "marker: ", "pause: 3sec" ] ) {
		assert.equal( parseDirective( raw ), null );
	}
} );
