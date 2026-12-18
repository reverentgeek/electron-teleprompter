// Inline script directives. They remain visible in the rendered script, while
// their spans are excluded from spoken-word indexing.
import { pauseSteadyScroll, resumeSteadyScroll, getWpm, setWpm } from "./steady-scroll.js";
import { getReadingLine } from "./word-index.js";

const DIRECTIVE_RE = /\{([^{}\n]+)\}/g;
const EXCLUDED = "code, pre, a, script, style, .stage-direction, .production-comment";

export function parseDirective( raw ) {
	const value = raw.trim();
	if ( /^stop$/i.test( value ) ) return { type: "stop" };
	if ( /^pause$/i.test( value ) ) return { type: "pause", seconds: 0 };
	const pause = value.match( /^pause\s*:\s*(\d+(?:\.\d+)?)\s*s?$/i );
	if ( pause && Number.isFinite( Number( pause[1] ) ) && Number( pause[1] ) > 0 ) {
		return { type: "pause", seconds: Number( pause[1] ) };
	}
	const marker = value.match( /^marker\s*:\s*(.+)$/i );
	if ( marker ) return { type: "marker", name: marker[1] };
	const target = value.match( /^target\s*:\s*(\d{1,2}):([0-5]\d)(?:\s*,\s*wpm\s*:\s*(\d{2,3}))?$/i );
	if ( !target ) return null;
	const seconds = Number( target[1] ) * 60 + Number( target[2] );
	const wpm = target[3] ? Number( target[3] ) : null;
	if ( !seconds || ( wpm !== null && ( wpm < 60 || wpm > 300 ) ) ) return null;
	return { type: "target", seconds, wpm };
}

export function setupPacing( { root, onNotice = () => {}, onStop = () => {} } = {} ) {
	let mode = "idle";
	let enabled = false;
	let visited = new WeakSet();
	let timer = null;
	let startedAt = 0;
	let sectionTarget = null;
	let sectionWpm = null;
	let baseWpm = null;
	let sectionStart;
	let sectionEnd;
	let lastWord;
	let elapsedBeforePause = 0;
	let finished = false;
	let directiveList = [];
	let directiveIndex = 0;
	let indicator = null;
	let tickTimer = null;

	const stats = [];

	function decorate() {
		if ( !root ) return [];
		clearTimer();
		if ( indicator ) indicator.hidden = true;
		finished = false;
		elapsedBeforePause = 0;
		visited = new WeakSet();
		stats.length = 0;
		sectionTarget = null;
		sectionWpm = null;
		startedAt = 0;
		const walker = document.createTreeWalker( root, NodeFilter.SHOW_TEXT, {
			acceptNode: node => node.parentElement?.closest( EXCLUDED ) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
		} );
		const nodes = [];
		let node;
		while ( ( node = walker.nextNode() ) ) if ( node.nodeValue.includes( "{" ) ) nodes.push( node );
		const found = [];
		for ( const textNode of nodes ) {
			const text = textNode.nodeValue;
			const matches = text.matchAll( DIRECTIVE_RE );
			const frag = document.createDocumentFragment();
			let cursor = 0;
			for ( const match of matches ) {
				const data = parseDirective( match[1] );
				if ( !data ) continue;
				if ( match.index > cursor ) frag.append( text.slice( cursor, match.index ) );
				const span = document.createElement( "span" );
				span.className = "stage-direction directive";
				span.dataset.directive = data.type;
				Object.entries( data ).forEach( ( [ key, val ] ) => {
					if ( val !== null ) span.dataset[key] = String( val );
				} );
				span.textContent = match[0];
				found.push( { element: span, ...data } );
				frag.append( span );
				cursor = match.index + match[0].length;
			}
			if ( !cursor ) continue;
			if ( cursor < text.length ) frag.append( text.slice( cursor ) );
			textNode.replaceWith( frag );
		}
		directiveList = found;
		return found;
	}
	function ensureIndicator() {
		if ( indicator || !root ) return;
		indicator = document.createElement( "div" );
		indicator.className = "pacing-indicator";
		indicator.hidden = true;
		( root.parentElement ?? document.body ).append( indicator );
	}
	function formatTime( seconds ) {
		const n = Math.max( 0, Math.round( seconds ) );
		return `${ Math.floor( n / 60 ) }:${ String( n % 60 ).padStart( 2, "0" ) }`;
	}
	function renderIndicator() {
		if ( !enabled ) return;
		ensureIndicator();
		if ( !indicator ) return;
		if ( sectionTarget === null || mode !== "steady" ) {
			indicator.hidden = true;
			return;
		}
		const elapsed = elapsedSeconds();
		const lineY = window.innerHeight * getReadingLine();
		const sectionStartY = sectionStart.getBoundingClientRect().top;
		const sectionEndY = sectionEnd?.getBoundingClientRect().top ?? root.getBoundingClientRect().bottom;
		const ratio = sectionEndY > sectionStartY ? Math.max( 0, Math.min( 1, ( lineY - sectionStartY ) / ( sectionEndY - sectionStartY ) ) ) : 0;
		const expected = sectionTarget * ratio;
		const delta = expected - elapsed;
		indicator.hidden = false;
		indicator.textContent = `Section ${ formatTime( elapsed ) } elapsed · ${ formatTime( Math.max( 0, sectionTarget - elapsed ) ) } remaining · ${ Math.abs( delta ) < 5 ? "on pace" : `${ formatTime( Math.abs( delta ) ) } ${ delta > 0 ? "ahead" : "behind" }` }`;
	}

	function markerElements( name ) {
		return [ ...( root?.querySelectorAll( ".directive[data-directive=\"marker\"]" ) ?? [] ) ].filter( el => el.dataset.name.toLowerCase() === name.toLowerCase() );
	}
	function jumpToMarker( name ) {
		const el = markerElements( name )[0];
		if ( !el ) return false;
		el.scrollIntoView( { behavior: "smooth", block: "center" } );
		visited.add( el );
		return true;
	}
	function clearTimer() {
		if ( timer !== null ) clearInterval( timer );
		timer = null;
	}
	function trigger( item ) {
		const el = item.element;
		if ( visited.has( el ) ) return;
		visited.add( el );
		if ( item.type === "marker" ) {
			onNotice( { type: "marker", name: item.name } );
			return;
		}
		if ( item.type === "target" ) {
			closeSection();
			sectionTarget = item.seconds;
			sectionWpm = item.wpm;
			startedAt = performance.now();
			sectionStart = item.element;
			const nextTarget = directiveList.slice( directiveIndex ).find( next => next.type === "target" );
			sectionEnd = nextTarget?.element ?? lastWord;
			applySectionSpeed();
			onNotice( { type: "target", targetSeconds: sectionTarget, wpm: sectionWpm } );
			renderIndicator();
			return;
		}
		if ( item.type === "stop" ) {
			onNotice( { type: "stop" } );
			onStop( { type: "stop" } );
			return;
		}
		if ( item.type === "pause" && mode === "steady" ) {
			pauseSteadyScroll();
			let remaining = item.seconds;
			onNotice( { type: "pause", remaining } );
			if ( remaining <= 0 ) {
				onNotice( { type: "paused" } );
				onStop( { type: "pause" } );
				return;
			}
			clearTimer();
			const currentPauseEnd = performance.now() + remaining * 1000;
			timer = setInterval( () => {
				remaining = Math.ceil( ( currentPauseEnd - performance.now() ) / 1000 );
				onNotice( { type: "countdown", remaining } );
				if ( remaining <= 0 ) {
					clearTimer();
					if ( mode === "steady" ) resumeSteadyScroll();
				}
			}, 250 );
		}
	}
	function applySectionSpeed() {
		if ( baseWpm !== null ) setWpm( baseWpm );
		baseWpm = null;
		if ( sectionWpm !== null ) {
			baseWpm = getWpm();
			setWpm( sectionWpm );
		}
	}
	function elapsedSeconds() {
		return elapsedBeforePause + ( mode === "steady" ? ( performance.now() - startedAt ) / 1000 : 0 );
	}
	function closeSection() {
		if ( sectionTarget === null ) return;
		const elapsed = elapsedSeconds();
		stats.push( { targetSeconds: sectionTarget, elapsedSeconds: elapsed, deltaSeconds: elapsed - sectionTarget } );
		sectionTarget = null;
		sectionWpm = null;
		elapsedBeforePause = 0;
	}
	function finish() {
		finished = true;
		closeSection();
		if ( baseWpm !== null ) {
			setWpm( baseWpm );
			baseWpm = null;
		}
		clearTimer();
		if ( indicator && enabled ) {
			indicator.hidden = false;
			indicator.textContent = stats.length ? `Take complete · ${ stats.length } section${ stats.length === 1 ? "" : "s" } · ${ stats.map( s => `${ formatTime( s.elapsedSeconds ) } (${ s.deltaSeconds <= 0 ? "ahead" : "behind" } ${ formatTime( Math.abs( s.deltaSeconds ) ) })` ).join( " · " ) }` : "Take complete";
		}
		onNotice( { type: "summary", summary: { sections: [ ...stats ] } } );
	}
	function poll() {
		if ( !root || mode !== "steady" ) return;
		const line = window.innerHeight * getReadingLine();
		const item = directiveList[directiveIndex];
		if ( item && item.element.getBoundingClientRect().top <= line ) {
			directiveIndex++;
			trigger( item );
		}
	}

	function setMode( value ) {
		if ( mode === value ) return;
		clearTimer();
		clearInterval( tickTimer );
		if ( indicator ) indicator.hidden = true;
		if ( mode === "steady" && sectionTarget !== null ) elapsedBeforePause = elapsedSeconds();
		mode = value;
		if ( mode !== "steady" ) {
			if ( baseWpm !== null ) setWpm( baseWpm );
			baseWpm = null;
			return;
		}
		if ( finished ) {
			stats.length = 0;
			visited = new WeakSet();
			finished = false;
		}
		startedAt = performance.now();
		const line = window.innerHeight * getReadingLine();
		directiveIndex = 0;
		if ( window.scrollY > 1 ) {
			while ( directiveIndex < directiveList.length && directiveList[directiveIndex].element.getBoundingClientRect().top < line - 1 ) {
				directiveIndex++;
			}
		}
		if ( sectionTarget !== null ) applySectionSpeed();
		if ( enabled ) renderIndicator();
		if ( enabled ) tickTimer = setInterval( renderIndicator, 500 );
	}
	return {
		decorate,
		setEnabled( value ) {
			enabled = Boolean( value );
			ensureIndicator();
			indicator.hidden = !enabled;
			clearInterval( tickTimer );
			if ( enabled ) {
				renderIndicator();
				if ( mode === "steady" ) tickTimer = setInterval( renderIndicator, 500 );
			}
		},
		setMode,
		setLastWord( range ) {
			lastWord = range;
		},
		jumpToMarker,
		poll,
		finish,
		getTakeSummary: () => ( { sections: [ ...stats ] } )
	};
}
