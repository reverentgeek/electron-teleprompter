// Word-position index for the rendered script.
// Walks text nodes inside a root element, splits into normalized words,
// and stores a DOM Range for each word so we can scroll to it later.

import { normalizeWord } from "./aligner.js";

// --- Stage directions ---
// Bracketed cues such as [smile] or [pause for applause] aren't spoken, so they
// are wrapped in a span and kept out of the word index. Otherwise the aligner
// waits for words the reader will never say.

const STAGE_DIRECTION_CLASS = "stage-direction";
const STAGE_DIRECTION_REGEX = /\[[^[\]\n]+\]/g;
// Code samples and links are left alone: their brackets aren't cues.
const STAGE_DIRECTION_SKIP = "code, pre, a, script, style";

export function markStageDirections( rootEl ) {
	if ( !rootEl ) return;
	const walker = document.createTreeWalker( rootEl, NodeFilter.SHOW_TEXT, {
		acceptNode: node =>
			node.parentElement?.closest( `${ STAGE_DIRECTION_SKIP }, .${ STAGE_DIRECTION_CLASS }` )
				? NodeFilter.FILTER_REJECT
				: NodeFilter.FILTER_ACCEPT
	} );
	// Collect first: wrapping text while the walker is live would skip nodes.
	const nodes = [];
	let node;
	while ( ( node = walker.nextNode() ) ) {
		if ( node.nodeValue.includes( "[" ) ) nodes.push( node );
	}
	for ( const textNode of nodes ) {
		const text = textNode.nodeValue;
		const matches = [ ...text.matchAll( STAGE_DIRECTION_REGEX ) ];
		if ( !matches.length ) continue;
		const fragment = document.createDocumentFragment();
		let last = 0;
		for ( const match of matches ) {
			if ( match.index > last ) {
				fragment.append( text.slice( last, match.index ) );
			}
			const span = document.createElement( "span" );
			span.className = STAGE_DIRECTION_CLASS;
			span.textContent = match[0];
			fragment.append( span );
			last = match.index + match[0].length;
		}
		if ( last < text.length ) {
			fragment.append( text.slice( last ) );
		}
		textNode.replaceWith( fragment );
	}
}

export function buildWordIndex( rootEl ) {
	const words = [];
	const ranges = [];
	if ( !rootEl ) return { words, ranges };

	const walker = document.createTreeWalker( rootEl, NodeFilter.SHOW_TEXT, {
		acceptNode: node =>
			node.parentElement?.closest( `.${ STAGE_DIRECTION_CLASS }` )
				? NodeFilter.FILTER_REJECT
				: NodeFilter.FILTER_ACCEPT
	} );
	const wordRegex = /\S+/g;
	let node;
	while ( ( node = walker.nextNode() ) ) {
		const text = node.nodeValue;
		let match;
		while ( ( match = wordRegex.exec( text ) ) !== null ) {
			const cleaned = normalizeWord( match[0] );
			if ( !cleaned ) continue;
			const range = document.createRange();
			range.setStart( node, match.index );
			range.setEnd( node, match.index + match[0].length );
			words.push( cleaned );
			ranges.push( range );
		}
	}
	return { words, ranges };
}

// --- Reading line ---
// Where the reader's eyes rest, as a fraction of the window height. Auto-scroll
// keeps the current word on this line, and the aligner starts from it.

export const READING_LINE_MIN = 0.1;
export const READING_LINE_MAX = 0.9;
export const READING_LINE_DEFAULT = 0.33;
export const READING_LINE_STEP = 0.05;

let readingLine = READING_LINE_DEFAULT;

export function setReadingLine( value ) {
	if ( !Number.isFinite( value ) ) return;
	const clamped = Math.max( READING_LINE_MIN, Math.min( READING_LINE_MAX, value ) );
	readingLine = Math.round( clamped * 100 ) / 100;
}

export function getReadingLine() {
	return readingLine;
}

// Index of the first word at or below the reading line (the same anchor
// scrollToWord targets), so the aligner can start where the reader is looking.
export function findWordAtViewport( ranges, verticalAnchor = readingLine ) {
	if ( !ranges?.length ) return 0;
	const anchorY = window.innerHeight * verticalAnchor;
	let lo = 0;
	let hi = ranges.length - 1;
	let found = ranges.length - 1;
	while ( lo <= hi ) {
		const mid = ( lo + hi ) >> 1;
		if ( ranges[mid].getBoundingClientRect().top >= anchorY ) {
			found = mid;
			hi = mid - 1;
		} else {
			lo = mid + 1;
		}
	}
	return found;
}

// Smooth scroll using a critically-damped spring (Unity-style SmoothDamp).
// `smoothTime` is roughly the time-to-target in seconds; dividing by
// speedMultiplier lets the user dial auto-scroll responsiveness up or down.
// Velocity persists across target updates so successive transcripts blend into
// one continuous glide rather than a series of stop-starts.

const BASE_SMOOTH_TIME = 0.4;
const POSITION_THRESHOLD = 0.3;
const VELOCITY_THRESHOLD = 0.05;
const MAX_DT = 0.05;

let scrollTargetY = null;
let scrollPos = 0;
let scrollVel = 0;
let scrollAnimating = false;
let lastFrameTs = 0;
let speedMultiplier = 1;

export const SCROLL_SPEED_MIN = 0.25;
export const SCROLL_SPEED_MAX = 4;
export const SCROLL_SPEED_DEFAULT = 1;
export const SCROLL_SPEED_STEP = 0.1;

export function setScrollSpeed( value ) {
	if ( !Number.isFinite( value ) ) return;
	speedMultiplier = Math.max( SCROLL_SPEED_MIN, Math.min( SCROLL_SPEED_MAX, value ) );
}

export function getScrollSpeed() {
	return speedMultiplier;
}

function smoothDamp( current, target, velocity, smoothTime, dt ) {
	const omega = 2 / Math.max( 0.0001, smoothTime );
	const x = omega * dt;
	const exp = 1 / ( 1 + x + 0.48 * x * x + 0.235 * x * x * x );
	const change = current - target;
	const temp = ( velocity + omega * change ) * dt;
	const newVel = ( velocity - omega * temp ) * exp;
	const newPos = target + ( change + temp ) * exp;
	return { newPos, newVel };
}

function tickScroll( ts ) {
	if ( scrollTargetY === null ) {
		scrollAnimating = false;
		scrollVel = 0;
		return;
	}
	const dt = lastFrameTs ? Math.min( MAX_DT, ( ts - lastFrameTs ) / 1000 ) : 1 / 60;
	lastFrameTs = ts;

	const smoothTime = BASE_SMOOTH_TIME / speedMultiplier;
	const result = smoothDamp( scrollPos, scrollTargetY, scrollVel, smoothTime, dt );
	scrollPos = result.newPos;
	scrollVel = result.newVel;

	if (
		Math.abs( scrollPos - scrollTargetY ) < POSITION_THRESHOLD
		&& Math.abs( scrollVel ) < VELOCITY_THRESHOLD
	) {
		scrollPos = scrollTargetY;
		window.scrollTo( 0, scrollPos );
		scrollTargetY = null;
		scrollVel = 0;
		scrollAnimating = false;
		return;
	}
	window.scrollTo( 0, scrollPos );
	requestAnimationFrame( tickScroll );
}

export function cancelScroll() {
	scrollTargetY = null;
	scrollVel = 0;
	scrollAnimating = false;
}

export function scrollToWord( index, ranges, opts = {} ) {
	if ( !ranges || index < 0 || index >= ranges.length ) return;
	const range = ranges[index];
	const rect = range.getBoundingClientRect();
	if ( rect.width === 0 && rect.height === 0 ) return;
	const verticalAnchor = opts.verticalAnchor ?? readingLine;
	const targetY = Math.max( 0, window.scrollY + rect.top - window.innerHeight * verticalAnchor );
	if ( opts.smooth === false ) {
		scrollTargetY = null;
		scrollVel = 0;
		scrollAnimating = false;
		scrollPos = targetY;
		window.scrollTo( 0, targetY );
		return;
	}
	if ( !scrollAnimating ) {
		// Sync from the live scroll position — the user may have moved during the gap.
		scrollPos = window.scrollY;
		scrollVel = 0;
	}
	scrollTargetY = targetY;
	if ( !scrollAnimating ) {
		scrollAnimating = true;
		lastFrameTs = 0;
		requestAnimationFrame( tickScroll );
	}
}
