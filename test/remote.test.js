import test from "node:test";
import assert from "node:assert/strict";
import { createRemote } from "../src/remote.js";

test( "phone remote authorizes only allowlisted actions and revokes on toggle off", async () => {
	const actions = [];
	const remote = createRemote( { win: null, onAction: action => actions.push( action ), listenHost: "127.0.0.1" } );
	try {
		const info = await remote.togglePhone();
		const port = new URL( info.url ).port;
		const endpoint = `http://127.0.0.1:${ port }`;
		const key = new URL( info.url ).hash.slice( 1 );
		assert.match( info.warning, /Unencrypted/ );
		assert.match( info.qrDataUrl, /^data:image\/png;base64,/ );
		let response = await fetch( `${ endpoint }/action`, { method: "POST", headers: { Authorization: `Bearer ${ key }`, "Content-Type": "application/json" }, body: JSON.stringify( { action: "next" } ) } );
		assert.equal( response.status, 204 );
		response = await fetch( `${ endpoint }/action`, { method: "POST", headers: { Authorization: `Bearer ${ key }`, "Content-Type": "application/json" }, body: JSON.stringify( { action: "open-file" } ) } );
		assert.equal( response.status, 400 );
		assert.deepEqual( actions, [ "next" ] );
		assert.equal( remote.isPhoneOn(), true );
		const page = await ( await fetch( endpoint ) ).text();
		assert.match( page, /Teleprompter controls/ );
		assert.ok( !page.includes( key ) );
		for ( let i = 0; i < 13; i++ ) {
			response = await fetch( endpoint + "/action", { method: "POST", headers: { Authorization: "Bearer wrong" } } );
			assert.equal( response.status, i < 12 ? 401 : 429 );
		}
		assert.equal( ( await fetch( endpoint + "/action", { method: "POST", headers: { Authorization: "Bearer " + key } } ) ).status, 429 );
		await remote.togglePhone();
		assert.equal( remote.isPhoneOn(), false );
		await assert.rejects( fetch( endpoint ) );
		const next = await remote.togglePhone();
		assert.notEqual( new URL( next.url ).hash.slice( 1 ), key );
	} finally {
		remote.close();
	}
} );
