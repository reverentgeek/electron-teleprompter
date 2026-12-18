// Steady scroll: glide the script at a fixed words-per-minute pace, no
// microphone needed.
//
// The pixel rate comes from the rendered script (vertical pixels per word), so
// it stays right when the font size or window width changes. The rate follows
// the word spacing around the reading line: dense paragraphs pass at the set
// pace, while headings and gaps pass more quickly.

import { buildWordIndex, getReadingLine } from "./word-index.js";

export const WPM_MIN = 60;
export const WPM_MAX = 300;
export const WPM_DEFAULT = 140;
export const WPM_STEP = 5;

// Words either side of the reading line used to measure local spacing.
const LOCAL_WINDOW = 12;
// Below this many words, local spacing is too noisy; use the script average.
const MIN_WORDS_FOR_LOCAL = 30;
// Local spacing is clamped to this range of the average, so one odd gap can't
// make the script race or crawl.
const LOCAL_MIN_FACTOR = 0.4;
const LOCAL_MAX_FACTOR = 4;
// How quickly the rate eases toward the local target (per second).
const RATE_EASING = 2.5;
const MAX_DT = 0.1;
// Scroll movement beyond this (px) wasn't ours: the reader scrolled or jumped.
const DRIFT_PX = 2;

let wpm = WPM_DEFAULT;
let scriptEl = null;
let onEnd = null;
let rafId = null;
let wordTops = [];
let avgPxPerWord = 0;
let pos = 0;
let rate = 0;
let lastTs = 0;
let lastSetY = null;
let holdUntil = 0;
let paused = false;
let progressCallback = null;

export function setWpm( value ) {
	if ( Number.isFinite( value ) ) {
		wpm = Math.max( WPM_MIN, Math.min( WPM_MAX, Math.round( value ) ) );
	}
	return wpm;
}

export function getWpm() {
	return wpm;
}

export function isRunning() {
	return rafId !== null;
}

// Words on one line share a top, so local spacing would jump a whole line at a
// time, and the pace would run fast (scrolling hurries through the jumps).
// Spread each line's words evenly over its height, up to the next line.
function spreadAcrossLines( rects ) {
	const tops = rects.map( r => r.top );
	let start = 0;
	while ( start < rects.length ) {
		const lineTop = rects[start].top;
		const sameLine = rects[start].height / 2;
		let end = start + 1;
		while ( end < rects.length && rects[end].top < lineTop + sameLine ) end++;
		const nextTop = end < rects.length ? rects[end].top : null;
		if ( nextTop !== null && nextTop > lineTop ) {
			const step = ( nextTop - lineTop ) / ( end - start );
			for ( let i = start; i < end; i++ ) tops[i] = lineTop + ( i - start ) * step;
		}
		start = end;
	}
	return tops;
}

// Re-measure word positions. Call after the layout changes (font size, window
// size) while scrolling.
export function recalculate() {
	if ( !scriptEl ) return;
	const { ranges } = buildWordIndex( scriptEl );
	const scrollY = window.scrollY;
	const rects = [];
	for ( const range of ranges ) {
		const rect = range.getBoundingClientRect();
		if ( rect.height > 0 ) rects.push( { top: rect.top + scrollY, height: rect.height } );
	}
	wordTops = spreadAcrossLines( rects );
	const n = wordTops.length;
	avgPxPerWord = n >= 2 ? Math.max( 0, wordTops[n - 1] - wordTops[0] ) / ( n - 1 ) : 0;
}

// Pause advancing for a moment so the reader's own scrolling (wheel, keys,
// trackpad momentum) isn't fought frame by frame. Scrolling resumes from
// wherever they end up.
export function hold( ms ) {
	holdUntil = Math.max( holdUntil, performance.now() + ms );
}

function readingLineY() {
	return window.scrollY + getReadingLine() * window.innerHeight;
}

// Index of the first word at or below the reading line.
function wordAtReadingLine() {
	const tops = wordTops;
	const y = readingLineY();
	let lo = 0;
	let hi = tops.length;
	while ( lo < hi ) {
		const mid = ( lo + hi ) >> 1;
		if ( tops[mid] < y ) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

function localPxPerWord() {
	const tops = wordTops;
	if ( tops.length < MIN_WORDS_FOR_LOCAL ) return null;
	const lo = wordAtReadingLine();
	const a = Math.max( 0, lo - LOCAL_WINDOW );
	const b = Math.min( tops.length - 1, lo + LOCAL_WINDOW );
	return b > a ? ( tops[b] - tops[a] ) / ( b - a ) : null;
}

function targetRate() {
	const local = localPxPerWord();
	const px = local && avgPxPerWord
		? Math.min( avgPxPerWord * LOCAL_MAX_FACTOR, Math.max( avgPxPerWord * LOCAL_MIN_FACTOR, local ) )
		: avgPxPerWord;
	return ( wpm / 60 ) * px;
}

function tick( ts ) {
	if ( paused ) {
		lastTs = ts;
		rafId = requestAnimationFrame( tick );
		return;
	}
	const dt = lastTs ? Math.min( MAX_DT, ( ts - lastTs ) / 1000 ) : 0;
	lastTs = ts;

	const drifted = lastSetY !== null && Math.abs( window.scrollY - lastSetY ) > DRIFT_PX;
	if ( drifted || ts < holdUntil ) {
		// Carry on from where the reader put the script.
		pos = window.scrollY;
		lastSetY = window.scrollY;
		if ( ts < holdUntil ) {
			rafId = requestAnimationFrame( tick );
			return;
		}
	}

	// Ease toward the local rate so speed changes are smooth, not jumpy.
	rate += ( targetRate() - rate ) * Math.min( 1, dt * RATE_EASING );
	pos += rate * dt;
	const maxY = document.documentElement.scrollHeight - window.innerHeight;
	window.scrollTo( 0, pos );
	progressCallback?.();
	// A directive callback may stop scrolling from inside this frame.
	if ( rafId === null ) return;
	lastSetY = window.scrollY;
	// The end: the last word has reached the reading line (don't crawl through
	// the blank padding after it), or there's nowhere left to scroll.
	const lastWordTop = wordTops[wordTops.length - 1];
	if ( pos >= maxY || ( lastWordTop !== undefined && lastWordTop <= readingLineY() ) ) {
		const finished = onEnd;
		stopSteadyScroll();
		finished?.();
		return;
	}
	rafId = requestAnimationFrame( tick );
}

export function startSteadyScroll( { el, wordsPerMinute, onFinished, onProgress } ) {
	stopSteadyScroll();
	scriptEl = el;
	onEnd = onFinished;
	progressCallback = onProgress ?? null;
	setWpm( wordsPerMinute );
	recalculate();
	rate = targetRate();
	pos = window.scrollY;
	lastSetY = null;
	lastTs = 0;
	holdUntil = 0;
	paused = false;
	rafId = requestAnimationFrame( tick );
}

export function stopSteadyScroll() {
	if ( rafId !== null ) {
		cancelAnimationFrame( rafId );
		rafId = null;
	}
	onEnd = null;
	progressCallback = null;
	paused = false;
}

export function pauseSteadyScroll() {
	if ( rafId !== null ) paused = true;
}
export function resumeSteadyScroll() {
	paused = false;
}
