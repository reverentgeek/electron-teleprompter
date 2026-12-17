// Ported from Sightline Prompter (https://github.com/JoJo-1965/sightline-prompter),
// MIT License, Copyright (c) 2026 Joanne Lockwood, SEE Change Happen Ltd.

// On-device speech recognition, run in its own process (an Electron
// utilityProcess) so the prompter never waits on it. Audio arrives as 16 kHz
// mono Float32 blocks; words go back as soon as the recognizer is sure of
// them, without waiting for a pause.
//
// Engine: sherpa-onnx with the streaming Zipformer English model.

import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire( import.meta.url );

const SAMPLE_RATE = 16000;
// The last word of a phrase in progress can still change, so it's held back
// until the next word arrives or the phrase ends.
const HOLD_BACK = 1;

let recognizer = null;
let stream = null;
let committed = 0;
let session = null;

const send = message => process.parentPort.postMessage( { ...message, session } );

function words( text ) {
	return text.trim().split( /\s+/ ).filter( Boolean );
}

function load( dir ) {
	// The package loads a prebuilt binary for this platform, and quietly
	// gives up when there isn't one; say so plainly instead of failing later.
	if ( !require( "sherpa-onnx-node/addon.js" ) ) {
		throw new Error( `On-device speech recognition isn't available on this computer (${ process.platform }-${ process.arch }). Use Deepgram instead.` );
	}
	const sherpa = require( "sherpa-onnx-node" );
	const file = name => path.join( dir, name );
	recognizer = new sherpa.OnlineRecognizer( {
		featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
		modelConfig: {
			transducer: {
				encoder: file( "encoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx" ),
				decoder: file( "decoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx" ),
				joiner: file( "joiner-epoch-99-avg-1-chunk-16-left-128.int8.onnx" )
			},
			tokens: file( "tokens.txt" ),
			numThreads: 2,
			provider: "cpu",
			debug: 0
		},
		decodingMethod: "greedy_search",
		enableEndpoint: 1,
		rule1MinTrailingSilence: 1.2,
		rule2MinTrailingSilence: 0.4,
		rule3MinUtteranceLength: 20
	} );
}

function feed( samples ) {
	stream.acceptWaveform( { samples, sampleRate: SAMPLE_RATE } );
	while ( recognizer.isReady( stream ) ) recognizer.decode( stream );
	const now = words( recognizer.getResult( stream ).text );
	let out = [];
	if ( recognizer.isEndpoint( stream ) ) {
		// The speaker paused: the phrase is over, so every word is final.
		out = now.slice( committed );
		committed = 0;
		recognizer.reset( stream );
	} else if ( now.length - HOLD_BACK > committed ) {
		out = now.slice( committed, now.length - HOLD_BACK );
		committed = now.length - HOLD_BACK;
	}
	if ( out.length ) send( { type: "words", words: out } );
}

process.parentPort.on( "message", ( { data } ) => {
	try {
		if ( data.type === "start" ) {
			session = data.session ?? null;
			if ( !recognizer ) load( data.dir );
			stream = recognizer.createStream();
			committed = 0;
			send( { type: "ready" } );
		} else if ( data.type === "audio" && stream ) {
			feed( new Float32Array( data.samples ) );
		} else if ( data.type === "stop" ) {
			stream = null;
		}
	} catch ( err ) {
		send( { type: "error", message: err.message } );
	}
} );
