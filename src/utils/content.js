import fs from "node:fs/promises";
import path from "node:path";
import showdown from "showdown";
import mammoth from "mammoth";
import { rtfToHtml } from "./rtf.js";
import { pdfToHtml } from "./pdf.js";

// Every extension the Open dialog offers.
export const SCRIPT_EXTENSIONS = [ "md", "markdown", "txt", "html", "htm", "docx", "rtf", "pdf" ];

// Imported formats are shown but can't be edited in the built-in markdown
// editor. Edit them in Word, TextEdit, etc., and the file watcher reloads them.
const IMPORTED_EXTENSIONS = new Set( [ ".docx", ".rtf", ".pdf" ] );

export function isEditableFile( filePath ) {
	return !IMPORTED_EXTENSIONS.has( path.extname( filePath ?? "" ).toLowerCase() );
}

async function convertMDtoHTML( md ) {
	const converter = new showdown.Converter();
	return converter.makeHtml( md );
}

// Add a numbered anchor before each H2 for keyboard/clicker navigation,
// and padding so the last line can scroll up to the reading line.
function injectHeadingAnchors( html ) {
	const padding = "<p>&nbsp;</p>".repeat( 10 );
	let index = 0;
	return html.replace( /<h2\b[^>]*>/gi, tag => `<a name="${ index++ }"></a>${ tag }` ) + padding;
}

async function docxToHtml( filePath ) {
	const result = await mammoth.convertToHtml( { path: filePath }, { styleMap: [ "u => u" ] } );
	// Embedded images come through as data: URLs, which the page's CSP blocks.
	return result.value.replace( /<img\b[^>]*>/gi, "" );
}

export async function convertMarkdown( md ) {
	const html = await convertMDtoHTML( md );
	return injectHeadingAnchors( html );
}

export async function readRawMarkdown( filePath ) {
	try {
		return await fs.readFile( filePath, { encoding: "utf-8" } );
	} catch ( err ) {
		console.log( err );
		return null;
	}
}

async function convertScriptFile( filePath ) {
	const ext = path.extname( filePath ).toLowerCase();
	if ( ext === ".docx" ) {
		return docxToHtml( filePath );
	}
	if ( ext === ".pdf" ) {
		return pdfToHtml( await fs.readFile( filePath ) );
	}
	if ( ext === ".rtf" ) {
		return rtfToHtml( await fs.readFile( filePath, { encoding: "latin1" } ) );
	}
	return convertMDtoHTML( await fs.readFile( filePath, { encoding: "utf-8" } ) );
}

// Read a script file in any supported format and return the HTML to show,
// or null if it can't be read.
export async function readAndConvertScript( filePath ) {
	try {
		return injectHeadingAnchors( await convertScriptFile( filePath ) );
	} catch ( err ) {
		console.log( err );
		return null;
	}
}
