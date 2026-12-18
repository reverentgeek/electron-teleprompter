import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { parseWordFixes, setupControls } from "../src/client/controls.js";

test( "word corrections are one heard word and one script word per line", () => {
	assert.deepEqual( parseWordFixes( "  their = there\r\n\nsite=sight " ), { their: "there", site: "sight" } );
	assert.throws( () => parseWordFixes( "two words = one" ) );
} );

test( "clicker bindings respect modifiers and suppress held keys, gamepad actions fire once per press", ( t ) => {
	const { window } = new JSDOM( "<body></body>" );
	globalThis.document = window.document;
	const actions = [];
	const buttons = [ { pressed: false } ];
	t.mock.method( globalThis, "setInterval", fn => fn );
	Object.defineProperty( globalThis, "navigator", {
		configurable: true,
		value: { getGamepads: () => [ null, { index: 1, buttons } ] }
	} );
	const controls = setupControls( { onAction: action => actions.push( action ) } );
	controls.apply( { gamepad: true, keys: { PageDown: "next" } } );
	const key = props => new window.KeyboardEvent( "keydown", { code: "PageDown", cancelable: true, ...props } );
	assert.equal( controls.handleKey( key( { ctrlKey: true } ) ), false );
	assert.equal( controls.handleKey( key() ), true );
	assert.equal( controls.handleKey( key( { repeat: true } ) ), true );
	const poll = globalThis.setInterval.mock.calls[0].arguments[0];
	buttons[0].pressed = true;
	poll();
	poll();
	buttons[0].pressed = false;
	poll();
	buttons[0].pressed = true;
	poll();
	assert.deepEqual( actions, [ "next", "steady", "steady" ] );
	window.close();
} );
