// Adapted from Sightline Prompter (https://github.com/JoJo-1965/sightline-prompter),
// MIT License, Copyright (c) 2026 Joanne Lockwood, SEE Change Happen Ltd.

// The on-device speech model: downloaded once, on request, into the app's
// data folder. Files come from a pinned revision and are checked against
// their SHA-256 hashes. A download goes into a staging folder and replaces
// the installed model only once every file checks out.

import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

export const MODEL_NAME = "zipformer-en-2023-06-26";
const MODEL_REPO = "csukuangfj/sherpa-onnx-streaming-zipformer-en-2023-06-26";
const MODEL_REVISION = "672fbf1b30579d6585301139bb363f42a0ad4a24";
const MODEL_URL = `https://huggingface.co/${ MODEL_REPO }/resolve/${ MODEL_REVISION }/`;

export const MODEL_FILES = [
	{
		name: "encoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx",
		size: 71083163,
		sha256: "563fde436d16cf7607cf408cd6b30909819d03162652ef389c2450ced3f45ac1"
	},
	{
		name: "decoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx",
		size: 1307236,
		sha256: "98da299f471e38bb4e1a8df579b8cc9122d6039576a77e357b3c60f17dd83b02"
	},
	{
		name: "joiner-epoch-99-avg-1-chunk-16-left-128.int8.onnx",
		size: 259335,
		sha256: "d944208d660d67c8d72cd2acaeac971fa5ceb8c80e76c1968148846fedd6e297"
	},
	{
		name: "tokens.txt",
		size: 5048,
		sha256: "49e3c2646595fd907228b3c6787069658f67b17377c60aeb8619c4551b2316fb"
	}
];

// Give up if no data arrives for this long. (Not a limit on the whole
// download, which on a slow connection can take many minutes.)
const STALL_MS = 30000;
const PROGRESS_EVERY_MS = 250;

export function createModelStore( { folder, files = MODEL_FILES, fetchFile = fetch, notify = () => {}, stallMs = STALL_MS } ) {
	let controller = null;
	let received = 0;
	let error = null;
	const total = files.reduce( ( sum, f ) => sum + f.size, 0 );

	const installed = () => files.every( ( f ) => {
		try {
			return statSync( path.join( folder, f.name ) ).size === f.size;
		} catch {
			return false;
		}
	} );
	const status = () => ( { installed: installed(), downloading: !!controller, received, total, error } );

	async function downloadFile( file, staging, signal, report ) {
		const res = await fetchFile( MODEL_URL + file.name, { redirect: "follow", signal } );
		if ( !res.ok ) throw new Error( `Download failed (HTTP ${ res.status })` );
		const hash = createHash( "sha256" );
		const handle = await fs.open( path.join( staging, file.name ), "w" );
		let bytes = 0;
		try {
			for await ( const chunk of res.body ) {
				bytes += chunk.length;
				if ( bytes > file.size ) throw new Error( "The download was larger than expected" );
				hash.update( chunk );
				await handle.write( chunk );
				report( chunk.length );
			}
		} finally {
			await handle.close();
		}
		if ( bytes !== file.size ) throw new Error( "The download was incomplete; try again" );
		if ( hash.digest( "hex" ) !== file.sha256 ) throw new Error( "The download was damaged; try again" );
	}

	// Download and install the model. Resolves with the final status; a
	// failure or cancel is reported in status().error and keeps any model
	// that was already installed.
	async function install() {
		if ( controller ) return status();
		controller = new AbortController();
		const { signal } = controller;
		error = null;
		received = 0;
		notify( status() );

		const staging = `${ folder }.staging`;
		const previous = `${ folder }.previous`;
		let stallTimer = null;
		const resetStall = () => {
			clearTimeout( stallTimer );
			stallTimer = setTimeout( () => controller?.abort( new Error( "The download stalled; check your connection and try again" ) ), stallMs );
		};
		let lastSent = 0;
		const report = ( n ) => {
			received += n;
			resetStall();
			if ( Date.now() - lastSent > PROGRESS_EVERY_MS ) {
				lastSent = Date.now();
				notify( status() );
			}
		};
		try {
			await fs.rm( staging, { recursive: true, force: true } );
			await fs.mkdir( staging, { recursive: true } );
			resetStall();
			for ( const file of files ) {
				await downloadFile( file, staging, signal, report );
			}
			await fs.rm( previous, { recursive: true, force: true } );
			if ( existsSync( folder ) ) await fs.rename( folder, previous );
			try {
				await fs.rename( staging, folder );
			} catch ( err ) {
				if ( existsSync( previous ) ) await fs.rename( previous, folder );
				throw err;
			}
			await fs.rm( previous, { recursive: true, force: true } );
		} catch ( err ) {
			if ( signal.aborted ) {
				const reason = signal.reason;
				error = reason instanceof Error && reason.message !== "cancelled" ? reason.message : null;
			} else {
				error = err.message;
			}
		} finally {
			clearTimeout( stallTimer );
			await fs.rm( staging, { recursive: true, force: true } ).catch( () => {} );
			controller = null;
			notify( status() );
		}
		return status();
	}

	function cancel() {
		controller?.abort( new Error( "cancelled" ) );
	}

	async function remove() {
		if ( controller ) throw new Error( "Wait for the download to finish, or cancel it" );
		// Retries: Windows can hold the files briefly after the worker exits.
		await fs.rm( folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } );
		error = null;
		received = 0;
		notify( status() );
		return status();
	}

	return { status, installed, install, cancel, remove };
}
