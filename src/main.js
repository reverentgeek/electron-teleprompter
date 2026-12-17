import { app, BrowserWindow, dialog, ipcMain } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import chokidar from "chokidar";
import stateFactory from "./utils/state.js";
import { convertMarkdown, isEditableFile, readAndConvertScript, readRawMarkdown } from "./utils/content.js";
import { buildMenus, setMenuOptions } from "./menus.js";
import { createSpeech } from "./speech.js";
import { createGoogleDocs } from "./google-docs.js";

const __dirname = import.meta.dirname; // eslint-disable-line n/no-unsupported-features/node-builtins

const MAX_RECENT_FILES = 10;

const defaultConfig = {
	width: 800,
	height: 600,
	fontSize: 3,
	opacity: 0.07,
	mirrored: false,
	recentFiles: [],
	deepgramApiKey: null,
	autoScrollSpeed: 1,
	audioDeviceId: null,
	readingLine: 0.33,
	steadyScrollWpm: 140,
	// "local" (on this computer) or "deepgram" (online, needs an API key).
	// Unset means: Deepgram if a key is saved, otherwise local.
	speechEngine: null
};

const SPEECH_ENGINES = new Set( [ "local", "deepgram" ] );

const stateManager = stateFactory( defaultConfig );
// Scripts from Google Docs links, downloaded into the app's folder.
const googleDocs = createGoogleDocs( { dir: app.getPath( "userData" ) } );
let watcher;
let watcherPaused = false;

let currentFontSize = defaultConfig.fontSize;
let currentOpacity = defaultConfig.opacity;
let currentMirrored = defaultConfig.mirrored;
let currentDeepgramApiKey = null;
let currentAutoScrollSpeed = defaultConfig.autoScrollSpeed;
let currentAudioDeviceId = null;
let currentReadingLine = defaultConfig.readingLine;
let currentSteadyScrollWpm = defaultConfig.steadyScrollWpm;
let currentSpeechEngine = "local";
let recentFiles = [];
let currentFilePath = null;
let hasUnsavedChanges = false;
let isClosing = false;
let moduleOpenScriptFile = null;
// Bumped whenever a script is opened or a Google Doc download is cancelled,
// so a download that finishes afterwards doesn't replace what's on screen.
let openGeneration = 0;

function addRecentFile( filePath ) {
	recentFiles = [ filePath, ...recentFiles.filter( f => f !== filePath ) ].slice( 0, MAX_RECENT_FILES );
}

const saveState = async ( win ) => {
	const position = win.getPosition();
	const size = win.getSize();

	stateManager.writeAppState( {
		width: size[0],
		height: size[1],
		x: position[0],
		y: position[1],
		fontSize: currentFontSize,
		opacity: currentOpacity,
		mirrored: currentMirrored,
		recentFiles,
		deepgramApiKey: currentDeepgramApiKey,
		autoScrollSpeed: currentAutoScrollSpeed,
		audioDeviceId: currentAudioDeviceId,
		readingLine: currentReadingLine,
		steadyScrollWpm: currentSteadyScrollWpm,
		speechEngine: currentSpeechEngine
	} );
};

const createWindow = ( state ) => {
	const win = new BrowserWindow( {
		width: state.width,
		height: state.height,
		...( state.x != null && state.y != null ? { x: state.x, y: state.y } : {} ),
		center: state.x == null,
		webPreferences: {
			nodeIntegration: false,
			sandbox: false,
			preload: path.join( __dirname, "client", "teleprompter-preload.mjs" )
		},
		transparent: true,
		frame: false
	} );

	win.webContents.session.setPermissionRequestHandler( ( _wc, permission, callback ) => {
		callback( permission === "media" );
	} );

	win.loadFile( path.join( __dirname, "client", "teleprompter.html" ) );

	win.webContents.on( "did-finish-load", () => {
		win.webContents.send( "fontSize", state.fontSize || defaultConfig.fontSize );
		win.webContents.send( "opacity", state.opacity ?? defaultConfig.opacity );
		win.webContents.send( "mirrored", state.mirrored || false );
		win.webContents.send( "autoScrollSpeed", state.autoScrollSpeed ?? defaultConfig.autoScrollSpeed );
		win.webContents.send( "readingLine", state.readingLine ?? defaultConfig.readingLine );
		win.webContents.send( "steadyScrollWpm", state.steadyScrollWpm ?? defaultConfig.steadyScrollWpm );
	} );

	win.on( "close", async ( event ) => {
		if ( isClosing ) {
			await saveState( win );
			return;
		}
		if ( hasUnsavedChanges ) {
			event.preventDefault();
			const result = await dialog.showMessageBox( win, {
				type: "warning",
				buttons: [ "Save", "Don't Save", "Cancel" ],
				defaultId: 0,
				cancelId: 2,
				message: "You have unsaved changes.",
				detail: "Do you want to save your changes before closing?"
			} );
			if ( result.response === 0 ) {
				// Save — tell renderer to save, then we'll close via saveAndClose IPC
				win.webContents.send( "requestSaveBeforeClose" );
			} else if ( result.response === 1 ) {
				// Don't Save — close without saving
				isClosing = true;
				win.close();
			}
			// Cancel (2) — do nothing, window stays open
		} else {
			await saveState( win );
		}
	} );

	async function watchScriptFile( scriptFile ) {
		if ( watcher ) {
			await watcher.close();
		}
		watcherPaused = false;
		watcher = chokidar.watch( scriptFile );
		watcher.on( "change", async () => {
			if ( watcherPaused ) return;
			const md = await readAndConvertScript( scriptFile );
			// The file can be mid-write (Word saves in steps); keep the last good copy.
			if ( md ) {
				win.webContents.send( "content", md );
			}
		} );
	}

	// Returns the converted script, or null when it wasn't opened. Opening
	// another script, or cancelling a Google Doc open, while this one is still
	// converting supersedes it.
	async function openScriptFile( scriptFile, { quiet = false } = {} ) {
		const generation = ++openGeneration;
		if ( hasUnsavedChanges ) {
			const result = await dialog.showMessageBox( win, {
				type: "warning",
				buttons: [ "Save", "Don't Save", "Cancel" ],
				defaultId: 0,
				cancelId: 2,
				message: "You have unsaved changes.",
				detail: "Do you want to save your changes before opening a new file?"
			} );
			if ( result.response === 0 ) {
				// Tell renderer to save, then return — user can re-open after saving
				win.webContents.send( "menuSave" );
				return null;
			} else if ( result.response === 2 ) {
				return null;
			}
			// Don't Save — proceed
			hasUnsavedChanges = false;
		}

		const md = await readAndConvertScript( scriptFile );
		const fromGoogleDoc = md && !!( await googleDocs.sourceOf( scriptFile ) );
		// Converting can keep the main process busy; let a cancel sent
		// meanwhile arrive before checking for one.
		await new Promise( resolve => setImmediate( resolve ) );
		if ( generation !== openGeneration ) return null;
		if ( md ) {
			currentFilePath = scriptFile;
			win.webContents.send( "scriptFile", scriptFile, isEditableFile( scriptFile ), fromGoogleDoc );
			win.webContents.send( "content", md );
			addRecentFile( scriptFile );
			watchScriptFile( scriptFile );
			buildMenus( win, openScriptFile, recentFiles );
			refreshGoogleDoc( scriptFile );
		} else if ( !quiet ) {
			dialog.showMessageBox( win, {
				type: "error",
				message: `Couldn't open ${ path.basename( scriptFile ) }.`,
				detail: "The file may be missing, damaged, or in a format the teleprompter can't read."
			} );
		}
		return md;
	}

	// A copy of a Google Doc: fetch the latest version in the background. When
	// it changed, the file watcher reloads it. `announce` (File > Reload from
	// Google Doc) reports the outcome; otherwise failures (offline, say) are
	// quiet and the last copy stays on screen.
	async function refreshGoogleDoc( file, announce = false ) {
		const notice = text => win.webContents.send( "notice", text );
		if ( !( await googleDocs.sourceOf( file ) ) ) {
			if ( announce ) notice( "This script isn't from a Google Doc" );
			return;
		}
		try {
			const changed = await googleDocs.refresh( file, announce );
			if ( announce ) notice( changed ? "Updated from Google Docs" : "Already up to date" );
		} catch ( err ) {
			console.log( "Google Docs:", err.message );
			if ( announce ) notice( err.message );
		}
	}

	moduleOpenScriptFile = openScriptFile;
	buildMenus( win, openScriptFile, recentFiles );

	return { win, openScriptFile, watchScriptFile, refreshGoogleDoc };
};

app.whenReady().then( async () => {
	const state = await stateManager.readAppState();
	currentFontSize = state.fontSize || defaultConfig.fontSize;
	currentOpacity = state.opacity ?? defaultConfig.opacity;
	currentMirrored = state.mirrored || false;
	recentFiles = state.recentFiles || [];
	currentDeepgramApiKey = state.deepgramApiKey || null;
	currentAutoScrollSpeed = state.autoScrollSpeed ?? defaultConfig.autoScrollSpeed;
	currentAudioDeviceId = state.audioDeviceId || null;
	currentReadingLine = state.readingLine ?? defaultConfig.readingLine;
	currentSteadyScrollWpm = state.steadyScrollWpm ?? defaultConfig.steadyScrollWpm;
	// Anyone already using Deepgram stays on it; everyone else starts on the
	// on-device engine.
	currentSpeechEngine = SPEECH_ENGINES.has( state.speechEngine )
		? state.speechEngine
		: ( currentDeepgramApiKey ? "deepgram" : "local" );

	ipcMain.on( "fontSize", ( _event, size ) => {
		currentFontSize = size;
	} );

	ipcMain.on( "opacity", ( _event, value ) => {
		currentOpacity = value;
	} );

	ipcMain.on( "mirrored", ( _event, value ) => {
		currentMirrored = value;
	} );

	ipcMain.on( "autoScrollSpeed", ( _event, value ) => {
		if ( Number.isFinite( value ) ) {
			currentAutoScrollSpeed = value;
		}
	} );

	ipcMain.on( "readingLine", ( _event, value ) => {
		if ( Number.isFinite( value ) ) {
			currentReadingLine = value;
		}
	} );

	ipcMain.on( "steadyScrollWpm", ( _event, value ) => {
		if ( Number.isFinite( value ) ) {
			currentSteadyScrollWpm = value;
		}
	} );

	const speechRef = {};
	setMenuOptions( {
		speechEngine: () => currentSpeechEngine,
		setSpeechEngine: engine => setSpeechEngine( engine ),
		removeSpeechModel: () => speechRef.speech?.removeModel()
	} );

	const { win, openScriptFile, watchScriptFile, refreshGoogleDoc } = createWindow( state );
	const speech = createSpeech( { win, workerPath: path.join( __dirname, "speech-worker.js" ) } );
	speechRef.speech = speech;

	async function setSpeechEngine( engine ) {
		if ( !SPEECH_ENGINES.has( engine ) || engine === currentSpeechEngine ) return;
		currentSpeechEngine = engine;
		await saveState( win );
		buildMenus( win, openScriptFile, recentFiles );
		// A session on the old engine stops; the next start uses the new one.
		win.webContents.send( "speechEngine", engine );
	}

	// `request` is the dialog's own number for this open, echoed in the
	// result so the dialog can ignore results from earlier, cancelled opens.
	ipcMain.on( "openGoogleDoc", async ( _event, link, request ) => {
		const generation = openGeneration;
		const reply = result => win.webContents.send( "googleDocResult", { request, ...result } );
		try {
			const { file } = await googleDocs.open( link );
			// Cancelled, or another script was opened while downloading.
			// openScriptFile() itself notices a cancel while it converts.
			const opened = generation === openGeneration && await openScriptFile( file );
			reply( opened ? { ok: true } : { ok: false, cancelled: true } );
		} catch ( err ) {
			console.log( "Google Docs:", err.message );
			reply( { ok: false, message: err.message } );
		}
	} );

	ipcMain.on( "cancelGoogleDoc", () => {
		openGeneration++;
	} );

	ipcMain.on( "reloadGoogleDoc", () => {
		if ( currentFilePath ) {
			refreshGoogleDoc( currentFilePath, true );
		}
	} );

	ipcMain.on( "resizeWindow", ( _event, width, height ) => {
		win.setSize( width, height, false );
	} );

	// Editor IPC handlers
	ipcMain.on( "requestRawMarkdown", async () => {
		if ( !currentFilePath ) {
			win.webContents.send( "rawMarkdown", "", null, true );
		} else if ( !isEditableFile( currentFilePath ) ) {
			win.webContents.send( "rawMarkdown", null, currentFilePath, false );
		} else {
			const raw = await readRawMarkdown( currentFilePath );
			win.webContents.send( "rawMarkdown", raw, currentFilePath, true );
		}
	} );

	// Imported files (.docx, .pdf, ...) are saved as a new markdown file.
	function defaultSavePath() {
		if ( !currentFilePath ) return "untitled.md";
		if ( isEditableFile( currentFilePath ) ) return currentFilePath;
		const { dir, name } = path.parse( currentFilePath );
		return path.join( dir, `${ name }.md` );
	}

	async function saveFileAs( content ) {
		const result = await dialog.showSaveDialog( win, {
			defaultPath: defaultSavePath(),
			filters: [
				{ name: "Markdown", extensions: [ "md", "txt" ] },
				{ name: "All Files", extensions: [ "*" ] }
			]
		} );
		if ( !result.canceled && result.filePath && !isEditableFile( result.filePath ) ) {
			// The "All Files" filter allows picking a .docx, .pdf, etc.; never write markdown over one.
			await dialog.showMessageBox( win, {
				type: "error",
				message: `Can't save as ${ path.basename( result.filePath ) }.`,
				detail: "Scripts are saved as markdown. Choose a name ending in .md."
			} );
			win.webContents.send( "saveResult", false, null );
		} else if ( result.canceled || !result.filePath ) {
			// Let the renderer clear its saving state (and any pending close).
			win.webContents.send( "saveResult", false, null );
		} else {
			try {
				await fs.writeFile( result.filePath, content, { encoding: "utf-8" } );
				currentFilePath = result.filePath;
				hasUnsavedChanges = false;
				addRecentFile( result.filePath );
				buildMenus( win, moduleOpenScriptFile, recentFiles );
				// Watch the new file, keeping the watcher paused if the editor is open.
				const wasPaused = watcherPaused;
				await watchScriptFile( result.filePath );
				watcherPaused = wasPaused;
				win.webContents.send( "scriptFile", result.filePath, isEditableFile( result.filePath ) );
				const md = await readAndConvertScript( result.filePath );
				win.webContents.send( "content", md );
				win.webContents.send( "saveResult", true, result.filePath );
			} catch ( err ) {
				console.log( "Save As error:", err );
				win.webContents.send( "saveResult", false, null );
			}
		}
	}

	ipcMain.on( "saveFile", async ( _event, content ) => {
		// Never write editor text over an imported .docx, .pdf, etc.
		if ( currentFilePath && isEditableFile( currentFilePath ) ) {
			try {
				await fs.writeFile( currentFilePath, content, { encoding: "utf-8" } );
				hasUnsavedChanges = false;
				const md = await readAndConvertScript( currentFilePath );
				win.webContents.send( "content", md );
				win.webContents.send( "saveResult", true, currentFilePath );
			} catch ( err ) {
				console.log( "Save error:", err );
				win.webContents.send( "saveResult", false, currentFilePath );
			}
		} else {
			await saveFileAs( content );
		}
	} );

	ipcMain.on( "saveFileAs", async ( _event, content ) => {
		await saveFileAs( content );
	} );

	ipcMain.on( "editorDirty", ( _event, dirty ) => {
		hasUnsavedChanges = dirty;
	} );

	ipcMain.on( "pauseWatcher", () => {
		watcherPaused = true;
	} );

	ipcMain.on( "resumeWatcher", () => {
		watcherPaused = false;
	} );

	ipcMain.on( "previewMarkdown", async ( _event, markdown ) => {
		const html = await convertMarkdown( markdown );
		win.webContents.send( "content", html );
	} );

	ipcMain.on( "reloadContent", async () => {
		if ( currentFilePath ) {
			const md = await readAndConvertScript( currentFilePath );
			if ( md ) {
				win.webContents.send( "content", md );
			}
		}
	} );

	ipcMain.on( "saveAndClose", async () => {
		isClosing = true;
		await saveState( win );
		win.close();
	} );

	// Everything the renderer needs to start voice scrolling.
	ipcMain.on( "getDeepgramKey", () => {
		win.webContents.send( "deepgramKey", {
			engine: currentSpeechEngine,
			key: currentDeepgramApiKey,
			modelInstalled: speech.modelStatus().installed,
			error: currentDeepgramApiKey ? null : "No Deepgram API key saved."
		} );
	} );

	ipcMain.on( "setDeepgramKey", async ( _event, key ) => {
		const trimmed = typeof key === "string" ? key.trim() : "";
		currentDeepgramApiKey = trimmed || null;
		// Saving a key while on-device recognition isn't set up means the user
		// wants Deepgram; otherwise starting would keep offering the download.
		if ( currentDeepgramApiKey && currentSpeechEngine === "local" && !speech.modelStatus().installed ) {
			await setSpeechEngine( "deepgram" );
		}
		await saveState( win );
		win.webContents.send( "deepgramKeySaved", { hasKey: !!currentDeepgramApiKey } );
	} );

	ipcMain.on( "getAudioDeviceId", () => {
		win.webContents.send( "audioDeviceId", { deviceId: currentAudioDeviceId } );
	} );

	ipcMain.on( "setAudioDeviceId", async ( _event, deviceId ) => {
		const value = typeof deviceId === "string" && deviceId ? deviceId : null;
		currentAudioDeviceId = value;
		await saveState( win );
	} );

	// Auto-load most recent file on startup
	if ( recentFiles.length > 0 ) {
		win.webContents.on( "did-finish-load", () => {
			openScriptFile( recentFiles[0], { quiet: true } );
		} );
	}
} );
