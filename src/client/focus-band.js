// Adapted from Sightline Prompter (https://github.com/JoJo-1965/sightline-prompter),
// MIT License, Copyright (c) 2026 Joanne Lockwood, SEE Change Happen Ltd.

// The focus band: text near the reading line stays bright and text further
// away fades, so the eye stays on the line being read. It's a CSS mask on the
// script, sized to the window and moved with every scroll, so the band stays
// put while the text passes through it. Only the text fades; the window's
// see-through background is untouched.

import { getReadingLine } from "./word-index.js";

// How visible the text away from the band is, for each strength.
export const FOCUS_BAND_LEVELS = { light: 0.6, medium: 0.35, strong: 0.15 };

let el = null;
let floor = null; // null when the band is off

// Lines either side of the reading line that stay fully bright, and the
// fade beyond them, in lines.
const CLEAR_LINES = 0.9;
const FADE_LINES = 1.5;

export function setFocusBand( element, level ) {
	el = element;
	floor = FOCUS_BAND_LEVELS[level] ?? null;
	updateFocusBand();
}

function lineHeight() {
	const style = getComputedStyle( el );
	return parseFloat( style.lineHeight ) || parseFloat( style.fontSize ) * 1.2 || 60;
}

// Redraws the band: call when the reading line, font size or window size
// changes. Scrolling only needs moveFocusBand().
export function updateFocusBand( { hidden = false } = {} ) {
	if ( !el ) return;
	if ( floor === null || hidden ) {
		el.style.webkitMaskImage = "";
		el.style.webkitMaskSize = "";
		el.style.webkitMaskRepeat = "";
		el.style.webkitMaskPosition = "";
		return;
	}
	const height = window.innerHeight;
	const line = lineHeight();
	const centre = getReadingLine() * height;
	const clear = line * CLEAR_LINES;
	const fade = line * FADE_LINES;
	const dim = `rgba(0, 0, 0, ${ floor })`;
	const bright = "rgb(0, 0, 0)";
	const stop = px => `${ Math.round( px ) }px`;
	el.style.webkitMaskImage = `linear-gradient(to bottom, ${ dim } ${ stop( centre - clear - fade ) }, ${ bright } ${ stop( centre - clear ) }, ${ bright } ${ stop( centre + clear ) }, ${ dim } ${ stop( centre + clear + fade ) })`;
	el.style.webkitMaskSize = `100% ${ height }px`;
	el.style.webkitMaskRepeat = "no-repeat";
	moveFocusBand();
}

// Keeps the band on the window as the script scrolls under it.
export function moveFocusBand() {
	if ( !el || floor === null || !el.style.webkitMaskImage ) return;
	const elTop = el.getBoundingClientRect().top;
	el.style.webkitMaskPosition = `0 ${ -elTop }px`;
}
