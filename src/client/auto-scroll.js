// Voice-driven auto-scroll: capture the mic, send it to a speech recognizer
// (Deepgram online, or sherpa-onnx on this computer), align the recognized
// words against the rendered script, and smooth-scroll to the speaker's position.

import {
	buildWordIndex,
	findWordAtViewport,
	scrollToWord,
	cancelScroll,
	setScrollSpeed,
	getScrollSpeed,
	SCROLL_SPEED_MIN,
	SCROLL_SPEED_MAX,
	SCROLL_SPEED_DEFAULT,
	SCROLL_SPEED_STEP,
	markStageDirections,
	setReadingLine,
	getReadingLine,
	READING_LINE_MIN,
	READING_LINE_MAX,
	READING_LINE_DEFAULT,
	READING_LINE_STEP
} from "./word-index.js";
import { createAligner } from "./aligner.js";

// Each recognizer gets this long to connect or load before the start fails.
const DEEPGRAM_OPEN_TIMEOUT_MS = 5000;
const LOCAL_READY_TIMEOUT_MS = 20000;

let activeCtx = null;
// The start in progress, so stopAutoScroll() can cancel it.
let pendingStart = null;

export function isActive() {
	return activeCtx !== null;
}

function cancelledError() {
	return new Error( "Auto-scroll start was cancelled." );
}

function throwIfAborted( signal ) {
	if ( signal.aborted ) throw cancelledError();
}

// Wait for a promise, but give up as soon as the start is cancelled.
function untilAborted( promise, signal ) {
	return new Promise( ( resolve, reject ) => {
		if ( signal.aborted ) {
			reject( cancelledError() );
			return;
		}
		const onAbort = () => reject( cancelledError() );
		signal.addEventListener( "abort", onAbort, { once: true } );
		promise.then( resolve, reject ).finally( () => signal.removeEventListener( "abort", onAbort ) );
	} );
}

function stopTracks( stream ) {
	try {
		stream?.getTracks().forEach( t => t.stop() );
	} catch ( err ) {
		console.warn( "[auto-scroll] stream stop error", err );
	}
}

async function openMicrophone( audioDeviceId, onStatus ) {
	const baseAudio = {
		echoCancellation: true,
		noiseSuppression: true
	};
	if ( !audioDeviceId ) {
		return navigator.mediaDevices.getUserMedia( { audio: baseAudio } );
	}
	try {
		return await navigator.mediaDevices.getUserMedia( {
			audio: { ...baseAudio, deviceId: { exact: audioDeviceId } }
		} );
	} catch ( err ) {
		// Saved device is gone (unplugged, USB hub removed, etc) — fall back
		// to the system default rather than failing the whole session.
		if ( err.name === "OverconstrainedError" || err.name === "NotFoundError" ) {
			onStatus?.( { type: "device-fallback", requestedDeviceId: audioDeviceId } );
			return navigator.mediaDevices.getUserMedia( { audio: baseAudio } );
		}
		throw err;
	}
}

// --- Deepgram (online) ---

const DEEPGRAM_QUERY = new URLSearchParams( {
	model: "nova-3",
	smart_format: "true",
	interim_results: "false",
	endpointing: "200",
	punctuate: "true",
	language: "en"
} ).toString();
const DEEPGRAM_URL = `wss://api.deepgram.com/v1/listen?${ DEEPGRAM_QUERY }`;

async function openDeepgram( { deepgramKey, stream, onWords, onStatus, signal } ) {
	const dgSocket = new WebSocket( DEEPGRAM_URL, [ "token", deepgramKey ] );
	const close = () => {
		try {
			if ( dgSocket.readyState === WebSocket.OPEN ) {
				dgSocket.send( JSON.stringify( { type: "CloseStream" } ) );
			}
			dgSocket.close();
		} catch ( err ) {
			console.warn( "[auto-scroll] deepgram close error", err );
		}
	};

	try {
		await untilAborted( new Promise( ( resolve, reject ) => {
			const timeout = setTimeout( () => reject( new Error( "Deepgram open timeout" ) ), DEEPGRAM_OPEN_TIMEOUT_MS );
			dgSocket.addEventListener( "open", () => {
				clearTimeout( timeout );
				resolve();
			}, { once: true } );
			dgSocket.addEventListener( "error", ( evt ) => {
				clearTimeout( timeout );
				reject( new Error( "Deepgram websocket error: " + ( evt?.message || "unknown" ) ) );
			}, { once: true } );
		} ), signal );
	} catch ( err ) {
		close();
		throw err;
	}

	dgSocket.addEventListener( "message", ( event ) => {
		if ( signal.aborted ) return;
		let data;
		try {
			data = JSON.parse( event.data );
		} catch ( err ) {
			console.warn( "[deepgram] invalid JSON", err );
			return;
		}
		if ( data.type !== "Results" || !data.is_final ) return;
		const alt = data.channel?.alternatives?.[0];
		if ( !alt?.words?.length ) return;
		onWords( alt.words.map( w => w.word ) );
	} );

	dgSocket.addEventListener( "error", ( err ) => {
		if ( !signal.aborted ) onStatus?.( { type: "error", error: err?.message || "websocket error" } );
	} );

	dgSocket.addEventListener( "close", () => {
		if ( !signal.aborted ) onStatus?.( { type: "closed" } );
	} );

	const mimeType = MediaRecorder.isTypeSupported( "audio/webm;codecs=opus" )
		? "audio/webm;codecs=opus"
		: "audio/webm";
	const recorder = new MediaRecorder( stream, { mimeType } );
	recorder.ondataavailable = async ( event ) => {
		if ( event.data && event.data.size > 0 && dgSocket.readyState === WebSocket.OPEN ) {
			try {
				dgSocket.send( await event.data.arrayBuffer() );
			} catch ( err ) {
				console.warn( "[deepgram] send failed", err );
			}
		}
	};
	recorder.start( 250 );

	return {
		close: () => {
			try {
				if ( recorder.state !== "inactive" ) recorder.stop();
			} catch ( err ) {
				console.warn( "[auto-scroll] recorder.stop error", err );
			}
			close();
		}
	};
}

// --- On this computer (speech.js in the main process) ---

// The bridge listeners are registered once; each session points them at its
// own handlers, and messages for any other session are ignored.
let localSession = 0;
let localWords = null;
let localState = null;
window.electron.onSpeechWords( heard => localWords?.( heard ) );
window.electron.onSpeechState( state => localState?.( state ) );

async function openLocal( { stream, onWords, onStatus, signal } ) {
	const session = ++localSession;
	let audioCtx = null;
	let source = null;
	let blocks = null;
	let closed = false;
	const close = () => {
		if ( closed ) return;
		closed = true;
		localWords = null;
		localState = null;
		window.electron.speechStop( session );
		if ( blocks ) blocks.port.onmessage = null;
		source?.disconnect();
		audioCtx?.close().catch( () => {} );
	};

	try {
		let started = false;
		const ready = new Promise( ( resolve, reject ) => {
			const timeout = setTimeout( () => reject( new Error( "The speech engine didn't start." ) ), LOCAL_READY_TIMEOUT_MS );
			localState = ( state ) => {
				if ( state.session !== session ) return;
				if ( state.type === "ready" ) {
					clearTimeout( timeout );
					started = true;
					resolve();
				} else if ( state.type === "error" ) {
					clearTimeout( timeout );
					if ( started ) {
						onStatus?.( { type: "error", error: state.message } );
					} else {
						reject( new Error( state.message ) );
					}
				}
			};
		} );
		window.electron.speechStart( { session } );
		await untilAborted( ready, signal );

		// The recognizer wants 16 kHz audio; the audio context resamples the mic.
		audioCtx = new AudioContext( { sampleRate: 16000 } );
		await audioCtx.audioWorklet.addModule( new URL( "./mic-worklet.js", import.meta.url ) );
		throwIfAborted( signal );
		source = audioCtx.createMediaStreamSource( stream );
		blocks = new AudioWorkletNode( audioCtx, "mic-blocks" );
		const silent = audioCtx.createGain();
		silent.gain.value = 0;
		blocks.port.onmessage = ( event ) => {
			window.electron.sendSpeechAudio( event.data );
		};
		source.connect( blocks ).connect( silent ).connect( audioCtx.destination );
		await audioCtx.resume();
		localWords = ( heard ) => {
			if ( heard.session === session ) onWords( heard.words );
		};
		return { close };
	} catch ( err ) {
		close();
		throw err;
	}
}

// --- Session ---

// engine: "local" (on this computer) or "deepgram" (online, needs deepgramKey).
export async function startAutoScroll( { engine = "deepgram", deepgramKey, scriptEl, onStatus, onScroll, audioDeviceId, wordFixes, filterWords } ) {
	if ( activeCtx || pendingStart ) {
		throw new Error( "Auto-scroll already active." );
	}
	if ( !scriptEl ) {
		throw new Error( "scriptEl is required." );
	}
	if ( engine === "deepgram" && !deepgramKey ) {
		throw new Error( "Deepgram API key is required." );
	}

	const abort = new AbortController();
	pendingStart = abort;
	const { signal } = abort;
	let stream = null;
	let source = null;
	try {
		const wordIndex = buildWordIndex( scriptEl );
		const sectionStarts = [];
		let heading = null;
		wordIndex.ranges.forEach( ( range, index ) => {
			const current = range.startContainer.parentElement?.closest( "h2" );
			if ( current && current !== heading ) sectionStarts.push( index );
			heading = current;
		} );
		const aligner = createAligner( wordIndex.words, { wordFixes, sectionStarts } );
		aligner.setPosition( findWordAtViewport( wordIndex.ranges ) );

		stream = await openMicrophone( audioDeviceId, onStatus );
		throwIfAborted( signal );

		const onWords = ( words ) => {
			if ( signal.aborted ) return;
			const spoken = filterWords ? filterWords( words ) : words;
			if ( !spoken.length || signal.aborted ) return;
			const prevPos = aligner.currentPosition();
			for ( const word of spoken ) {
				aligner.addRecognized( word );
			}
			const newPos = aligner.step();
			const moved = newPos !== prevPos;
			if ( moved ) {
				onScroll?.( newPos, wordIndex.ranges );
			}
			if ( !signal.aborted ) onStatus?.( { type: "transcript", wordIdx: newPos, transcript: words.join( " " ), moved } );
		};
		const open = engine === "local" ? openLocal : openDeepgram;
		source = await open( { deepgramKey, stream, onWords, onStatus, signal } );
		throwIfAborted( signal );

		activeCtx = { stream, source, abort };
		onStatus?.( { type: "started", wordCount: wordIndex.words.length } );

		return {
			getPosition: () => aligner.currentPosition(),
			// Re-anchor to the visible text after the user scrolls by hand.
			syncToViewport: () => {
				aligner.setPosition( findWordAtViewport( wordIndex.ranges ) );
				aligner.clearRecent();
			},
			wordIndex
		};
	} catch ( err ) {
		abort.abort();
		source?.close();
		stopTracks( stream );
		throw err;
	} finally {
		if ( pendingStart === abort ) pendingStart = null;
	}
}

export async function stopAutoScroll() {
	pendingStart?.abort();
	if ( !activeCtx ) return;
	const { stream, source, abort } = activeCtx;
	abort.abort();
	activeCtx = null;
	cancelScroll();
	source.close();
	stopTracks( stream );
}

export {
	scrollToWord,
	cancelScroll,
	setScrollSpeed,
	getScrollSpeed,
	SCROLL_SPEED_MIN,
	SCROLL_SPEED_MAX,
	SCROLL_SPEED_DEFAULT,
	SCROLL_SPEED_STEP,
	markStageDirections,
	setReadingLine,
	getReadingLine,
	READING_LINE_MIN,
	READING_LINE_MAX,
	READING_LINE_DEFAULT,
	READING_LINE_STEP
};
