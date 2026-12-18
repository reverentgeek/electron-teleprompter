import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { buildWordIndex, markStageDirections } from "../src/client/word-index.js";

const { window } = new JSDOM( "<main></main>" );
const { document, Node, NodeFilter } = window;
Object.assign( globalThis, { document, Node, NodeFilter } );
function render( html ) {
	const root = document.querySelector( "main" );
	root.innerHTML = html;
	markStageDirections( root );
	return root;
}
test( "formatted cues keep markup and never enter the spoken index", () => {
	const root = render( "<p>First [smile <em>warmly</em> now] [wait] last.</p><p>[nod]</p>" );
	markStageDirections( root );
	assert.equal( root.querySelector( ".stage-direction em" ).textContent, "warmly" );
	assert.equal( root.querySelectorAll( ".stage-direction" ).length, 3 );
	assert.deepEqual( buildWordIndex( root ).words, [ "first", "last" ] );
} );
test( "cues never bridge blocks, links, code, notes or directives", () => {
	const root = render( "<p>[Start</p><p>end]</p><code>[code]</code><a>[link]</a><span class=\"production-comment\">note</span><span class=\"stage-direction directive\">{stop}</span>" );
	assert.deepEqual( buildWordIndex( root ).words, [ "start", "end", "code", "link" ] );
} );
