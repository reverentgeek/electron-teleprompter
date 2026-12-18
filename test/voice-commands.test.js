import test from "node:test";
import assert from "node:assert/strict";
import { createVoiceCommands } from "../src/client/voice-commands.js";
import { createAligner } from "../src/client/aligner.js";

test( "voice commands filter tokens across chunks and return exact command objects", () => {
	const commands = [];
	const filter = createVoiceCommands( { onCommand: command => commands.push( command ) } );
	assert.deepEqual( filter( [ "Prompter," ] ), [] );
	assert.deepEqual( filter( [ "pause", "The", "next", "line", "Prompter", "section", "3" ] ), [ "The", "next", "line" ] );
	assert.deepEqual( commands, [ { type: "pause" }, { type: "section", number: 3 } ] );
	assert.deepEqual( filter( [ "Prompter", "banana" ] ), [ "Prompter", "banana" ] );
} );

test( "common words do not stall alignment, while retakes can recover backward", () => {
	const script = ( "the and of to in ".repeat( 8 ) + "the quiet harbor opens beneath lanterns before the northern passage begins" ).split( " " );
	const aligner = createAligner( script );
	[ "the", "and", "of", "to", "in", "the" ].forEach( word => aligner.addRecognized( word ) );
	assert.equal( aligner.step(), 5 );
	[ "quiet", "harbor", "opens", "beneath", "lanterns" ].forEach( word => aligner.addRecognized( word ) );
	assert.ok( aligner.step() >= 9 );
	aligner.setPosition( script.length - 1 );
	aligner.clearRecent();
	[ "quiet", "harbor", "opens", "beneath", "lanterns" ].forEach( word => aligner.addRecognized( word ) );
	assert.ok( aligner.step() < script.length - 1, "retaking a phrase should recover from the end" );
} );

test( "word fixes and conservative sound-alike matching support ASR variation", () => {
	const words = "one two three four five phoenix mountain".split( " " );
	const known = createAligner( words, { wordFixes: { felix: "phoenix" } } );
	const unknown = createAligner( words );
	for ( const word of [ "other", "unrelated", "noise", "felix", "mountin" ] ) {
		known.addRecognized( word );
		unknown.addRecognized( word );
	}
	assert.equal( known.step(), 6 );
	assert.equal( unknown.step(), 0 );
} );

test( "common words require a nearby ordered phrase and cannot seek past a heading", () => {
	const phrase = "we can look at this together".split( " " );
	const filler = Array( 24 ).fill( "gap" );
	const script = [ ...filler, ...Array( 6 ).fill( phrase ).flat() ];
	const same = createAligner( script );
	const different = createAligner( script, { sectionStarts: [ filler.length ] } );
	for ( const word of phrase ) {
		same.addRecognized( word );
		different.addRecognized( word );
	}
	assert.equal( same.step(), filler.length + phrase.length - 1 );
	assert.equal( different.step(), 0 );
	const reversed = createAligner( script );
	for ( const word of phrase.reverse() ) reversed.addRecognized( word );
	assert.equal( reversed.step(), 0 );
} );

test( "a strong phrase can follow a skipped heading near the section boundary", () => {
	const words = "opening lines now heading another title today copper lanterns guide returning sailors ashore".split( " " );
	const aligner = createAligner( words, { sectionStarts: [ 3 ] } );
	aligner.setPosition( 2 );
	for ( const word of [ "copper", "lanterns", "guide", "returning", "sailors" ] ) aligner.addRecognized( word );
	assert.equal( aligner.step(), 11 );
} );
