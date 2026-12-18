// Ported from Sightline Prompter (https://github.com/JoJo-1965/sightline-prompter),
// MIT License, Copyright (c) 2026 Joanne Lockwood, SEE Change Happen Ltd.

import { randomUUID } from "node:crypto";
import path from "node:path";
import fs from "node:fs/promises";
import mammoth from "mammoth";
import { createGenerationGate } from "./utils/generation.js";

// Scripts from Google Docs links. The doc is downloaded as a Word file
// (Google's own export, which keeps the headings) into the app's folder and
// opened like any other script, so recent files, the file watcher, and
// read-only handling all work unchanged. Each time it's opened, and on
// File > Reload from Google Doc, the latest version is fetched; offline,
// the last copy is used. Only docs shared as "Anyone with the link" can be
// fetched: there is no Google sign-in.

const REFETCH_AFTER_MS = 15000;

export function googleDocId( link ) {
	const match = String( link ?? "" ).match(
		/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([\w-]{20,})/
	);
	return match?.[1] ?? null;
}

const safeName = title =>
	title
		.replace( /[<>:"/\\|?*]/g, "" )
		.replace( /\p{Cc}/gu, "" )
		.replace( /\s+/g, " " )
		.trim()
		.slice( 0, 80 ) || "Google Doc";

// "attachment; filename="x.docx"; filename*=UTF-8''My%20script.docx"
function titleFrom( disposition ) {
	const encoded = disposition?.match( /filename\*=UTF-8''([^;]+)/i )?.[1];
	const plain = disposition?.match( /filename="([^"]+)"/i )?.[1];
	let name = plain ?? "";
	try {
		if ( encoded ) name = decodeURIComponent( encoded );
	} catch {
		// a malformed name: keep the plain one
	}
	return name.replace( /\.docx$/i, "" );
}

export const GOOGLE_DOC_MESSAGES = {
	link: "That doesn't look like a Google Docs link. Copy it from the address bar or from Share > Copy link.",
	private: "That doc isn't shared. In Google Docs, choose Share, set General access to \"Anyone with the link\", then try again.",
	missing: "Google Docs couldn't find that doc. Check the link.",
	unavailable: "Google Docs had a problem sending that doc. Try again in a moment.",
	unreadable: "Google Docs sent a file that couldn't be read. Try again in a moment.",
	offline: "Couldn't reach Google Docs. Check that you're online."
};

export class GoogleDocError extends Error {
	constructor( reason ) {
		super( GOOGLE_DOC_MESSAGES[reason] ?? reason );
		this.reason = reason;
	}
}

export function createGoogleDocs( { dir, fetchFile = fetch } ) {
	const folder = path.join( dir, "google-docs" );
	const sourcesFile = path.join( folder, "sources.json" );
	let sources = null; // { [id]: { file, title } }
	const fetchedAt = new Map(); // id → when it was last downloaded
	const requests = createGenerationGate(); // newest open/refresh per doc wins

	async function load() {
		if ( sources ) return sources;
		try {
			sources = JSON.parse( await fs.readFile( sourcesFile, "utf-8" ) );
		} catch {
			sources = {};
		}
		return sources;
	}

	async function download( id ) {
		let res;
		try {
			res = await fetchFile(
				`https://docs.google.com/document/d/${ id }/export?format=docx`,
				{ cache: "no-store" }
			);
		} catch {
			throw new GoogleDocError( "offline" );
		}
		if ( res.status === 404 ) throw new GoogleDocError( "missing" );
		if ( res.status >= 500 ) throw new GoogleDocError( "unavailable" );
		const type = res.headers.get( "content-type" ) ?? "";
		// A doc that isn't shared sends you to the sign-in page instead.
		if ( !res.ok || !type.includes( "officedocument" ) ) {
			throw new GoogleDocError( "private" );
		}
		return {
			bytes: Buffer.from( await res.arrayBuffer() ),
			title: titleFrom( res.headers.get( "content-disposition" ) )
		};
	}

	// Writes the file only when it changed, so the prompter doesn't reload
	// (and lose its place) for nothing. Returns true when it changed. The new
	// copy must be readable before it replaces the old one (the last good copy
	// is what's used offline), and it's swapped in whole so the file watcher
	// never sees it half-written.
	async function save( file, bytes, isCurrent = () => true ) {
		try {
			if ( ( await fs.readFile( file ) ).equals( bytes ) ) return false;
		} catch {
			// no copy yet
		}
		try {
			await mammoth.convertToHtml( { buffer: bytes } );
		} catch {
			throw new GoogleDocError( "unreadable" );
		}
		await fs.mkdir( path.dirname( file ), { recursive: true } );
		// A temp file of its own, as two fetches of the same doc can overlap.
		const temp = `${ file }.${ randomUUID() }.download`;
		try {
			await fs.writeFile( temp, bytes );
			if ( !isCurrent() ) {
				await fs.rm( temp, { force: true } );
				return false;
			}
			await fs.rename( temp, file );
		} catch ( err ) {
			await fs.rm( temp, { force: true } );
			throw err;
		}
		return true;
	}

	// Fetches a doc from its link: { file, title }.
	async function open( link, stillOpen = () => true ) {
		const id = googleDocId( link );
		if ( !id ) throw new GoogleDocError( "link" );
		const generation = requests.begin( id );
		await load();
		const { bytes, title } = await download( id );
		if ( !stillOpen() || !requests.isCurrent( id, generation ) ) return null;
		// Each doc gets its own folder, named by its ID, so copies can't
		// collide; the file inside keeps the doc's title for Open Recent.
		const file = sources[id]?.file ?? path.join( folder, id, `${ safeName( title ) }.docx` );
		await save( file, bytes, () => stillOpen() && requests.isCurrent( id, generation ) );
		if ( !stillOpen() || !requests.isCurrent( id, generation ) ) return null;
		await fs.mkdir( folder, { recursive: true } );
		fetchedAt.set( id, Date.now() );
		sources[id] = { file, title: title || path.basename( file, ".docx" ) };
		await fs.writeFile( sourcesFile, JSON.stringify( sources, null, 2 ) );
		return sources[id];
	}

	// The doc behind a downloaded copy, or null for any other file.
	async function sourceOf( file ) {
		await load();
		const id = Object.keys( sources ).find(
			key => path.resolve( sources[key].file ) === path.resolve( file ?? "" )
		);
		return id ? { id, ...sources[id] } : null;
	}

	// Fetches the latest version of a downloaded copy. Returns true when it
	// changed, false when it was already up to date (or was fetched moments
	// ago, as when a link has just been opened, unless `force`).
	async function refresh( file, force = false ) {
		const source = await sourceOf( file );
		if ( !source ) return false;
		if ( !force && Date.now() - ( fetchedAt.get( source.id ) ?? 0 ) < REFETCH_AFTER_MS ) {
			return false;
		}
		const generation = requests.begin( source.id );
		const { bytes } = await download( source.id );
		if ( !requests.isCurrent( source.id, generation ) ) return false;
		const changed = await save( source.file, bytes, () => requests.isCurrent( source.id, generation ) );
		if ( requests.isCurrent( source.id, generation ) ) fetchedAt.set( source.id, Date.now() );
		return changed;
	}

	return { open, sourceOf, refresh };
}
