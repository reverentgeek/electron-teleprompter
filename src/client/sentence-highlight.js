// Ported from Sightline Prompter (https://github.com/JoJo-1965/sightline-prompter),
// MIT License, Copyright (c) 2026 Joanne Lockwood, SEE Change Happen Ltd.

// Highlights the sentence the reader is on, so the eye has a place to land.
// With voice auto-scroll it's the sentence about to be said (from the
// aligner); otherwise it's the sentence on the reading line. Uses the CSS
// Custom Highlight API, so the script's own markup is never touched.

import { buildWordIndex, getReadingLine } from "./word-index.js";

const NAME = "current-sentence";
const SENTENCE_END = /[.!?…]["'”’)\]]*$/;
const BLOCK = "p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, div";

let index = { words: [], ranges: [] };
let sentenceOf = []; // word index → sentence number
let starts = []; // sentence number → first word index
let shown = -1;
let enabled = false;

const supported = typeof CSS !== "undefined" && "highlights" in CSS;

function blockOf( range ) {
	const node = range.startContainer;
	return ( node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement )?.closest( BLOCK );
}

// Call after the script is rendered: groups its words into sentences. A
// sentence ends at . ! ? or at the end of a paragraph, heading or list item.
// Word numbers match buildWordIndex() on the same element, as voice
// auto-scroll uses.
export function indexSentences( rootEl ) {
	index = buildWordIndex( rootEl );
	sentenceOf = [];
	starts = [];
	let sentence = -1;
	let open = false;
	let lastBlock = null;
	index.ranges.forEach( ( range, i ) => {
		const block = blockOf( range );
		if ( !open || block !== lastBlock ) {
			sentence++;
			starts.push( i );
		}
		sentenceOf.push( sentence );
		lastBlock = block;
		open = !SENTENCE_END.test( range.toString() );
	} );
	clearSentence();
	return index.ranges.at( -1 );
}

export function setSentenceHighlight( on ) {
	enabled = !!on;
	if ( !enabled ) clearSentence();
}

export function isSentenceHighlightOn() {
	return enabled;
}

export function clearSentence() {
	shown = -1;
	if ( supported ) CSS.highlights.delete( NAME );
}

// Light the sentence that holds word `i`.
export function showSentenceAt( i ) {
	if ( !supported || !enabled || !index.ranges.length ) return;
	const word = Math.max( 0, Math.min( index.ranges.length - 1, i ) );
	const sentence = sentenceOf[word];
	if ( sentence === shown ) return;
	shown = sentence;
	const first = index.ranges[starts[sentence]];
	const last = index.ranges[( starts[sentence + 1] ?? index.ranges.length ) - 1];
	const range = document.createRange();
	range.setStart( first.startContainer, first.startOffset );
	range.setEnd( last.endContainer, last.endOffset );
	CSS.highlights.set( NAME, new Highlight( range ) );
}

// The sentence on the reading line (steady scroll, or scrolling by hand):
// the first word whose line reaches down to the reading line, so the line
// being read counts, not the one below it.
export function showSentenceAtReadingLine() {
	if ( !enabled ) return;
	const { ranges } = index;
	if ( !ranges.length ) return;
	const y = window.innerHeight * getReadingLine();
	let lo = 0;
	let hi = ranges.length - 1;
	let found = ranges.length - 1;
	while ( lo <= hi ) {
		const mid = ( lo + hi ) >> 1;
		if ( ranges[mid].getBoundingClientRect().bottom >= y ) {
			found = mid;
			hi = mid - 1;
		} else {
			lo = mid + 1;
		}
	}
	showSentenceAt( found );
}
