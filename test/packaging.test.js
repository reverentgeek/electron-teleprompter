import test from "node:test";
import assert from "node:assert/strict";
import { ignoreFile } from "../scripts/packaging.js";

test( "packaging includes runtime files only", () => {
	for ( const name of [ "/.env", "/.env.local", "/TODO-other-ideas.md", "/CLAUDE.md", "/.git/config", "/dist", "/test", "/scripts", "/src/.env", "\\src\\.env.dev", "/node_modules/.cache", "/personal.txt" ] ) {
		assert.equal( ignoreFile( name ), true, name );
	}
	for ( const name of [ "", "/package.json", "/LICENSE", "/src", "/src/client/editor-bundle.js", "/node_modules", "/node_modules/@fontsource/opendyslexic/files/font.woff2" ] ) {
		assert.equal( ignoreFile( name ), false, name );
	}
} );
