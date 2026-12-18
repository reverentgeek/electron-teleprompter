import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { createGoogleDocs } from "../src/google-docs.js";

const ID = "12345678901234567890123456789012";
const link = `https://docs.google.com/document/d/${ ID }/edit`;

async function docx( text ) {
	const zip = new JSZip();
	zip.file( "[Content_Types].xml", "<?xml version=\"1.0\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>" );
	zip.file( "_rels/.rels", "<?xml version=\"1.0\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>" );
	zip.file( "word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${ text }</w:t></w:r></w:p><w:sectPr/></w:body></w:document>` );
	return zip.generateAsync( { type: "nodebuffer", compression: "DEFLATE" } );
}

function response( bytes, title = "Script" ) {
	return { ok: true, status: 200, headers: new Headers( {
		"content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		"content-disposition": `attachment; filename="${ title }.docx"`
	} ), arrayBuffer: async () => bytes.buffer.slice( bytes.byteOffset, bytes.byteOffset + bytes.byteLength ) };
}

function deferred() {
	let resolve;
	const promise = new Promise( ( r ) => {
		resolve = r;
	} );
	return { promise, resolve };
}

test( "newer open wins over a delayed older refresh", async ( t ) => {
	const dir = await mkdtemp( path.join( os.tmpdir(), "google-doc-race-" ) );
	t.after( () => rm( dir, { recursive: true, force: true } ) );
	const original = await docx( "original" );
	const stale = await docx( "stale refresh" );
	const newest = await docx( "newest open" );
	const delayed = deferred();
	let count = 0;
	let refreshRequested;
	const refreshStarted = new Promise( ( resolve ) => {
		refreshRequested = resolve;
	} );
	const docs = createGoogleDocs( { dir, fetchFile: async () => {
		count++;
		if ( count === 1 ) return response( original );
		if ( count === 2 ) {
			refreshRequested();
			return delayed.promise;
		}
		return response( newest, "Newest" );
	} } );
	const opened = await docs.open( link );
	const oldRefresh = docs.refresh( opened.file, true );
	await refreshStarted;
	const updated = await docs.open( link );
	delayed.resolve( response( stale, "Stale" ) );
	assert.equal( await oldRefresh, false );
	assert.equal( updated.title, "Newest" );
	assert.deepEqual( await readFile( updated.file ), newest );
} );

test( "cancelled open cannot replace a cached doc", async ( t ) => {
	const dir = await mkdtemp( path.join( os.tmpdir(), "google-doc-cancel-" ) );
	t.after( () => rm( dir, { recursive: true, force: true } ) );
	const cached = await docx( "cached copy" );
	const delayed = deferred();
	let count = 0;
	const docs = createGoogleDocs( { dir, fetchFile: async () => ++count === 1 ? response( cached ) : delayed.promise } );
	const opened = await docs.open( link );
	let stillOpen = true;
	const cancelled = docs.open( link, () => stillOpen );
	stillOpen = false;
	delayed.resolve( response( await docx( "cancelled replacement" ) ) );
	assert.equal( await cancelled, null );
	assert.deepEqual( await readFile( opened.file ), cached );
} );
