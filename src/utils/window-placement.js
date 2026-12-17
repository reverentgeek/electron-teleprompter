// Adapted from Sightline Prompter (https://github.com/JoJo-1965/sightline-prompter),
// MIT License, Copyright (c) 2026 Joanne Lockwood, SEE Change Happen Ltd.

// Where the prompter window goes: on a chosen display, and back on screen
// when the display it was on goes away. Rectangles are { x, y, width, height };
// displays are Electron Display objects (only workArea is used here).

function overlap( a, b ) {
	const width = Math.min( a.x + a.width, b.x + b.width ) - Math.max( a.x, b.x );
	const height = Math.min( a.y + a.height, b.y + b.height ) - Math.max( a.y, b.y );
	return Math.max( 0, width ) * Math.max( 0, height );
}

// The same rectangle, shrunk to fit if needed and moved fully inside `area`.
export function fitInside( bounds, area ) {
	const width = Math.min( bounds.width, area.width );
	const height = Math.min( bounds.height, area.height );
	const clamp = ( value, min, max ) => Math.min( Math.max( value, min ), max );
	return {
		x: clamp( bounds.x, area.x, area.x + area.width - width ),
		y: clamp( bounds.y, area.y, area.y + area.height - height ),
		width,
		height
	};
}

// The same size (shrunk to fit if needed), centred in `area`.
export function centreIn( bounds, area ) {
	const width = Math.min( bounds.width, area.width );
	const height = Math.min( bounds.height, area.height );
	return {
		x: area.x + Math.round( ( area.width - width ) / 2 ),
		y: area.y + Math.round( ( area.height - height ) / 2 ),
		width,
		height
	};
}

// Keeps a window on screen: fully inside the display it overlaps most, or,
// when it's on none of them (that display was unplugged), centred on the
// primary display. Returns the bounds unchanged when nothing needs to move.
export function keepOnScreen( bounds, displays, primary ) {
	const best = displays
		.map( display => ( { display, shared: overlap( bounds, display.workArea ) } ) )
		.sort( ( a, b ) => b.shared - a.shared )[0];
	if ( !best || best.shared === 0 ) {
		return centreIn( bounds, primary.workArea );
	}
	return fitInside( bounds, best.display.workArea );
}

// Menu labels for the displays: the system's name when it has one, numbered
// when two share a name (two of the same monitor), with the size.
export function displayLabels( displays ) {
	const names = displays.map( ( display, i ) => display.label || `Display ${ i + 1 }` );
	return displays.map( ( display, i ) => {
		const name = names.filter( n => n === names[i] ).length > 1
			? `${ names[i] } ${ names.slice( 0, i + 1 ).filter( n => n === names[i] ).length }`
			: names[i];
		return `${ name } (${ display.size.width }×${ display.size.height })`;
	} );
}
