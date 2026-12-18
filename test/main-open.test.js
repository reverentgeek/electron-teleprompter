import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module"; // eslint-disable-line n/no-unsupported-features/node-builtins
import { EventEmitter, once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

test( "Don't Save followed by failed import keeps dirty state for close prompt", async ( t ) => {
	const dir = await mkdtemp( path.join( tmpdir(), "prompter-open-" ) );
	const ready = new EventEmitter();
	const ipcMain = new EventEmitter();
	const prompts = [];
	let win;
	let menu;
	class BrowserWindow extends EventEmitter {
		constructor() {
			super();
			win = this;
			this.webContents = Object.assign( new EventEmitter(), {
				send() {},
				session: { setPermissionRequestHandler() {} }
			} );
		}

		loadFile() {}
		getBounds() {
			return { x: 0, y: 0, width: 800, height: 600 };
		}

		isDestroyed() {
			return false;
		}
	}
	const dialog = {
		showOpenDialog: async () => ( { filePaths: [ path.join( dir, "missing.md" ) ] } ),
		showMessageBox: async ( _win, options ) => {
			prompts.push( options );
			if ( options.type === "error" ) ready.emit( "failed" );
			return { response: prompts.length === 1 ? 1 : 2 };
		}
	};
	const Menu = {
		buildFromTemplate: template => template,
		setApplicationMenu: ( template ) => {
			menu = template;
			ready.emit( "menu" );
		}
	};
	const display = { id: 1, size: { width: 1280, height: 800 } };
	const screen = Object.assign( new EventEmitter(), {
		getAllDisplays: () => [ display ],
		getDisplayMatching: () => display
	} );
	const app = Object.assign( new EventEmitter(), {
		getPath: () => dir,
		whenReady: () => Promise.resolve(),
		requestSingleInstanceLock: () => true
	} );
	// Keep Electron at the boundary and exercise the real menu, file reader and close handler.
	globalThis.fakeElectron = { app, BrowserWindow, dialog, ipcMain, screen, Menu };
	const stub = "export const { app, BrowserWindow, dialog, ipcMain, screen, Menu, net, utilityProcess, globalShortcut } = globalThis.fakeElectron";
	const hooks = registerHooks( {
		resolve( specifier, context, nextResolve ) {
			if ( specifier === "electron" ) return { url: `data:text/javascript,${ encodeURIComponent( stub ) }`, shortCircuit: true };
			return nextResolve( specifier, context );
		}
	} );
	t.after( async () => {
		hooks.deregister();
		delete globalThis.fakeElectron;
		await rm( dir, { recursive: true, force: true } );
	} );
	const initialized = once( ready, "menu" );
	await import( "../src/main.js" );
	await initialized;
	ipcMain.emit( "editorDirty", {}, true );
	const failed = once( ready, "failed" );
	const open = menu.find( item => item.label === "File" ).submenu.find( item => item.label === "Open" );
	t.mock.method( console, "log", () => {} );
	await open.click();
	await failed;
	let prevented = false;
	win.emit( "close", { preventDefault() {
		prevented = true;
	} } );
	assert.equal( prevented, true );
	assert.equal( prompts.length, 3 );
	assert.match( prompts[0].detail, /before opening/ );
	assert.match( prompts[2].detail, /before closing/ );
} );
