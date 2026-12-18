import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

class MockSocket {
	static OPEN = 1;
	static instances = [];
	constructor() {
		this.readyState = 0;
		this.handlers = {};
		MockSocket.instances.push( this );
	}

	addEventListener( type, fn ) {
		( this.handlers[type] ??= [] ).push( fn );
	}

	emit( type, event = {} ) {
		for ( const fn of this.handlers[type] ?? [] ) fn( event );
	}

	send() {}
	close() {
		this.readyState = 3;
		this.emit( "close" );
	}
}

class MockRecorder {
	static isTypeSupported() {
		return true;
	}

	constructor() {
		this.state = "inactive";
	}

	start() {
		this.state = "recording";
	}

	stop() {
		this.state = "inactive";
	}
}

function stream() {
	const track = { stopped: false, stop() {
		this.stopped = true;
	} };
	return { track, getTracks: () => [ track ] };
}

async function setup( t ) {
	const dom = new JSDOM( "<div id='md'>hello there this is a test script</div>", { url: "http://localhost" } );
	globalThis.window = dom.window;
	globalThis.document = dom.window.document;
	globalThis.NodeFilter = dom.window.NodeFilter;
	Object.defineProperty( globalThis, "navigator", { value: dom.window.navigator, configurable: true } );
	globalThis.WebSocket = MockSocket;
	globalThis.MediaRecorder = MockRecorder;
	const streams = [];
	Object.defineProperty( dom.window.navigator, "mediaDevices", { value: { getUserMedia: async () => {
		const s = stream();
		streams.push( s );
		return s;
	} }, configurable: true } );
	dom.window.scrollTo = () => {};
	dom.window.Range.prototype.getBoundingClientRect = () => ( { top: 100, left: 0, right: 40, bottom: 120, width: 40, height: 20 } );
	dom.window.innerHeight = 600;
	dom.window.electron = { onSpeechWords() {}, onSpeechState() {}, speechStop() {}, speechStart() {}, sendSpeechAudio() {} };
	MockSocket.instances = [];
	const auto = await import( `../src/client/auto-scroll.js?test=${ Date.now() }` );
	t.after( () => {
		dom.window.close();
	} );
	return { auto, streams, scriptEl: globalThis.document.querySelector( "#md" ), navigator: dom.window.navigator };
}

function deepgramResult( text ) {
	return JSON.stringify( { type: "Results", is_final: true, channel: { alternatives: [ { words: text.split( " " ).map( word => ( { word } ) ) } ] } } );
}

test( "stopped session callbacks stay stale after a new session starts", async ( t ) => {
	const { auto, scriptEl } = await setup( t );
	const oldStatuses = [];
	const newStatuses = [];
	const oldStart = auto.startAutoScroll( { scriptEl, deepgramKey: "key", onStatus: s => oldStatuses.push( s ) } );
	while ( MockSocket.instances.length < 1 ) await new Promise( resolve => setTimeout( resolve, 0 ) );
	const oldSocket = MockSocket.instances[0];
	oldSocket.readyState = MockSocket.OPEN;
	oldSocket.emit( "open" );
	await oldStart;
	await auto.stopAutoScroll();
	const newStart = auto.startAutoScroll( { scriptEl, deepgramKey: "key", onStatus: s => newStatuses.push( s ) } );
	while ( MockSocket.instances.length < 2 ) await new Promise( resolve => setTimeout( resolve, 0 ) );
	const newSocket = MockSocket.instances[1];
	newSocket.readyState = MockSocket.OPEN;
	newSocket.emit( "open" );
	await newStart;
	const priorOldCount = oldStatuses.length;
	oldSocket.emit( "message", { data: deepgramResult( "hello there" ) } );
	oldSocket.emit( "close" );
	assert.equal( oldStatuses.length, priorOldCount );
	assert.equal( newStatuses.filter( s => s.type === "transcript" ).length, 0 );
	await auto.stopAutoScroll();
} );

test( "stop cancels a pending microphone startup", async ( t ) => {
	const { auto, streams, scriptEl, navigator: nav } = await setup( t );
	let resolveMic;
	Object.defineProperty( nav.mediaDevices, "getUserMedia", { value: () => new Promise( ( resolve ) => {
		resolveMic = resolve;
	} ), configurable: true } );
	const start = auto.startAutoScroll( { scriptEl, deepgramKey: "key" } );
	await Promise.resolve();
	await auto.stopAutoScroll();
	const mic = stream();
	resolveMic( mic );
	await assert.rejects( start, /cancelled/i );
	assert.equal( mic.track.stopped, true );
	assert.equal( auto.isActive(), false );
	assert.equal( streams.length, 0 );
} );
