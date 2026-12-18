import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { setupPacing } from "../src/client/directives.js";
import { buildWordIndex } from "../src/client/word-index.js";
import { getWpm, setWpm } from "../src/client/steady-scroll.js";

async function fixture( t, html ) {
	const dom = new JSDOM( `<main id="md">${ html }</main>`, { url: "http://localhost" } );
	globalThis.window = dom.window;
	globalThis.document = dom.window.document;
	globalThis.Node = dom.window.Node;
	globalThis.NodeFilter = dom.window.NodeFilter;
	Object.defineProperty( dom.window, "innerHeight", { value: 600, configurable: true } );
	Object.defineProperty( dom.window, "scrollY", { value: 0, configurable: true } );
	dom.window.scrollTo = () => {};
	const root = globalThis.document.querySelector( "#md" );
	const geometry = new WeakMap();
	root.getBoundingClientRect = () => ( { top: 0, bottom: 1200 } );
	for ( const [ i, el ] of [ ...root.querySelectorAll( "*" ) ].entries() ) {
		const top = Number( el.dataset.y ?? i * 50 );
		geometry.set( el, top );
		el.getBoundingClientRect = () => ( { top: geometry.get( el ), bottom: geometry.get( el ) + 20, width: 10, height: 20 } );
	}
	const notices = [];
	const stops = [];
	const pacing = setupPacing( { root, onNotice: n => notices.push( n ), onStop: n => stops.push( n ) } );
	pacing.decorate();
	t.after( () => {
		pacing.setMode( "idle" );
		dom.window.close();
		setWpm( 140 );
	} );
	return { dom, root, pacing, notices, stops };
}

test( "decorates directives as nonspoken stage-direction spans", async ( t ) => {
	const { root } = await fixture( t, "Speak {pause: 3s} here {marker: Start}" );
	const spans = [ ...root.querySelectorAll( ".stage-direction.directive" ) ];
	assert.equal( spans.length, 2 );
	assert.deepEqual( buildWordIndex( root ).words, [ "speak", "here" ] );
} );

test( "voice mode treats stop as a visual cue only", async ( t ) => {
	const { pacing, stops, notices } = await fixture( t, "<span data-y=\"20\">{stop}</span>" );
	pacing.setMode( "voice" );
	pacing.poll();
	assert.equal( stops.length, 0 );
	assert.equal( notices.length, 0 );
} );

test( "steady mode honors indefinite pause and stop once across idle/resume", async ( t ) => {
	const { pacing, stops, notices } = await fixture( t, "<span data-y=\"20\">{pause}</span><span data-y=\"30\">{stop}</span>" );
	pacing.setMode( "steady" );
	pacing.poll();
	assert.deepEqual( stops, [ { type: "pause" } ] );
	assert.equal( notices.filter( n => n.type === "pause" ).length, 1 );
	pacing.setMode( "idle" );
	pacing.setMode( "steady" );
	pacing.poll();
	assert.equal( stops.length, 1 );
	// Advance past the pause to encounter the following stop.
	const spans = [ ...globalThis.document.querySelectorAll( ".directive" ) ];
	spans[1].getBoundingClientRect = () => ( { top: 20, bottom: 40 } );
	pacing.poll();
	assert.deepEqual( stops, [ { type: "pause" }, { type: "stop" } ] );
	pacing.poll();
	assert.equal( stops.length, 2 );
} );

test( "section WPM restores and finish summarizes the final target", async ( t ) => {
	const { pacing, root } = await fixture( t, "<span data-y=\"20\">{target: 1:20, wpm: 190}</span><span data-y=\"500\">spoken words</span>" );
	pacing.setEnabled( false );
	pacing.setMode( "steady" );
	pacing.poll();
	assert.equal( getWpm(), 190 );
	await new Promise( resolve => setTimeout( resolve, 8 ) );
	pacing.finish();
	assert.equal( getWpm(), 140 );
	const summary = pacing.getTakeSummary();
	assert.equal( summary.sections.length, 1 );
	assert.equal( summary.sections[0].targetSeconds, 80 );
	assert.ok( summary.sections[0].elapsedSeconds >= 0 );
	assert.equal( root.parentElement.querySelector( ".pacing-indicator" )?.hidden, true );
} );

test( "indicator disabled does not disable steady directives", async ( t ) => {
	const { pacing, notices } = await fixture( t, "<span data-y=\"20\">{marker: Start}</span>" );
	pacing.setEnabled( false );
	pacing.setMode( "steady" );
	pacing.poll();
	assert.deepEqual( notices, [ { type: "marker", name: "Start" } ] );
} );
