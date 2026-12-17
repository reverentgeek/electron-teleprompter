// Adapted from Sightline Prompter (https://github.com/JoJo-1965/sightline-prompter),
// MIT License, Copyright (c) 2026 Joanne Lockwood, SEE Change Happen Ltd.

// Voice scrolling without the internet: the speech model is downloaded once
// (about 73 MB) into the app's data folder, then the recognizer runs in a
// separate process (speech-worker.js). Audio comes from the prompter page and
// words go back to it; nothing leaves the computer after the download.
//
// Every message about a listening session carries the session number the
// renderer gave it, so words or errors from a session that has since been
// stopped are ignored.

import { app, ipcMain, net, utilityProcess } from "electron";
import path from "node:path";
import { createModelStore, MODEL_NAME } from "./model-store.js";

export function createSpeech( { win, workerPath } ) {
	const modelDir = path.join( app.getPath( "userData" ), "speech-models", MODEL_NAME );
	let worker = null;
	let session = null;
	let listening = false;

	const fromPrompter = event => !win.isDestroyed() && event.sender === win.webContents;
	const tell = ( channel, value ) => {
		if ( !win.isDestroyed() ) win.webContents.send( channel, value );
	};
	// net.fetch uses Chromium's network stack, so system proxies apply.
	const store = createModelStore( {
		folder: modelDir,
		fetchFile: ( url, options ) => net.fetch( url, options ),
		notify: status => tell( "speechModel", status )
	} );

	function ensureWorker() {
		if ( worker ) return worker;
		const current = utilityProcess.fork( workerPath, [], { serviceName: "Electron Teleprompter speech" } );
		worker = current;
		current.on( "message", ( message ) => {
			if ( worker !== current || message.session !== session ) return;
			if ( message.type === "words" ) {
				tell( "speechWords", { words: message.words, session: message.session } );
			} else {
				tell( "speechState", message );
			}
		} );
		current.on( "exit", () => {
			if ( worker !== current ) return;
			worker = null;
			if ( listening ) {
				listening = false;
				tell( "speechState", { type: "error", message: "The speech engine stopped.", session } );
			}
		} );
		return current;
	}

	ipcMain.on( "speechModelStatus", ( event ) => {
		if ( fromPrompter( event ) ) tell( "speechModel", store.status() );
	} );

	ipcMain.on( "speechModelDownload", ( event ) => {
		if ( fromPrompter( event ) ) store.install();
	} );

	ipcMain.on( "speechModelCancel", ( event ) => {
		if ( fromPrompter( event ) ) store.cancel();
	} );

	async function removeModel() {
		if ( listening ) {
			tell( "notice", "Stop voice scrolling before removing the speech model" );
			return;
		}
		// Release the model files before deleting them (required on Windows).
		worker?.kill();
		worker = null;
		try {
			await store.remove();
			tell( "notice", "Speech model removed" );
		} catch ( err ) {
			tell( "notice", err.message );
		}
	}

	ipcMain.on( "speechStart", ( event, options ) => {
		if ( !fromPrompter( event ) ) return;
		const requested = Number.isSafeInteger( options?.session ) ? options.session : null;
		if ( !store.installed() || store.status().downloading ) {
			tell( "speechState", { type: "error", message: "The speech model isn't downloaded yet.", session: requested } );
			return;
		}
		session = requested;
		listening = true;
		ensureWorker().postMessage( { type: "start", dir: modelDir, session } );
	} );

	ipcMain.on( "speechAudio", ( event, samples ) => {
		if ( fromPrompter( event ) && worker && listening ) {
			worker.postMessage( { type: "audio", samples } );
		}
	} );

	ipcMain.on( "speechStop", ( event, stopped ) => {
		if ( !fromPrompter( event ) ) return;
		if ( Number.isSafeInteger( stopped ) && stopped !== session ) return;
		listening = false;
		worker?.postMessage( { type: "stop" } );
	} );

	app.on( "before-quit", () => {
		store.cancel();
		worker?.kill();
	} );

	return {
		modelStatus: store.status,
		removeModel
	};
}
