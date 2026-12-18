import { app, BrowserWindow, dialog, globalShortcut, ipcMain, net, screen } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import chokidar from "chokidar";
import stateFactory from "./utils/state.js";
import { convertMarkdown, isEditableFile, readAndConvertScript, readRawMarkdown } from "./utils/content.js";
import { buildMenus, setMenuOptions } from "./menus.js";
import { createRemote } from "./remote.js";
import { createSpeech } from "./speech.js";
import { createGoogleDocs } from "./google-docs.js";
import { centreIn, displayLabels, keepOnScreen } from "./utils/window-placement.js";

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
	alwaysOnTop: false,
	// Reading aids (View menu).
	sentenceHighlight: false,
	focusBand: "off", // "off", "light", "medium" or "strong"
	// "local" (on this computer) or "deepgram" (online, needs an API key).
	// Unset means: Deepgram if a key is saved, otherwise local.
	speechEngine: null
};

const SPEECH_ENGINES = new Set( [ "local", "deepgram" ] );

const stateManager = stateFactory( defaultConfig );
// Scripts from Google Docs links, downloaded into the app's folder.
const googleDocs = createGoogleDocs( { dir: app.getPath( "userData" ), fetchFile: ( ...args ) => net.fetch( ...args ) } );
let watcher;
let watcherPaused = false;
let watcherGeneration = 0;

let currentFontSize = defaultConfig.fontSize;
let currentOpacity = defaultConfig.opacity;
let currentMirrored = defaultConfig.mirrored;
let currentDeepgramApiKey = null;
let currentAutoScrollSpeed = defaultConfig.autoScrollSpeed;
let currentAudioDeviceId = null;
let currentReadingLine = defaultConfig.readingLine;
let currentSteadyScrollWpm = defaultConfig.steadyScrollWpm;
let currentSpeechEngine = "local";
let currentAlwaysOnTop = defaultConfig.alwaysOnTop;
let currentSentenceHighlight = defaultConfig.sentenceHighlight;
let currentFocusBand = defaultConfig.focusBand;
let readingOptions = {};
let controlOptions = {};
let showPacing = false;
let remote;
const FOCUS_BAND_LEVELS = new Set( [ "off", "light", "medium", "strong" ] );
const displayOptions = () => ( { sentenceHighlight: currentSentenceHighlight, focusBand: currentFocusBand } );
// Not saved: the app always starts with the window taking clicks.
let clickThrough = false;
const CLICK_THROUGH_SHORTCUT = "CommandOrControl+Shift+X";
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

	await stateManager.writeAppState( {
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
		speechEngine: currentSpeechEngine,
		alwaysOnTop: currentAlwaysOnTop,
		sentenceHighlight: currentSentenceHighlight,
		focusBand: currentFocusBand,
		readingOptions,
		controlOptions,
		showPacing
	} );
};

const createWindow = ( state ) => {
	// A saved position on a display that's no longer connected is moved back
	// on screen.
	const saved = state.x != null && state.y != null
		? keepOnScreen( { x: state.x, y: state.y, width: state.width, height: state.height }, screen.getAllDisplays(), screen.getPrimaryDisplay() )
		: null;
	const win = new BrowserWindow( {
		width: saved?.width ?? state.width,
		height: saved?.height ?? state.height,
		...( saved ? { x: saved.x, y: saved.y } : {} ),
		center: !saved,
		webPreferences: {
			nodeIntegration: false,
			sandbox: false,
			preload: path.join( __dirname, "client", "teleprompter-preload.mjs" )
		},
		transparent: true,
		frame: false,
		alwaysOnTop: currentAlwaysOnTop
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
		win.webContents.send( "displayOptions", displayOptions() );
		win.webContents.send( "preferences", { readingOptions, controlOptions, showPacing } );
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
		const generation = ++watcherGeneration;
		if ( watcher ) {
			await watcher.close();
		}
		if ( generation !== watcherGeneration ) return;
		watcherPaused = false;
		watcher = chokidar.watch( scriptFile );
		watcher.on( "change", async () => {
			if ( watcherPaused || generation !== watcherGeneration ) return;
			const md = await readAndConvertScript( scriptFile );
			// The file can be mid-write (Word saves in steps); keep the last good copy.
			if ( md && !watcherPaused && generation === watcherGeneration ) {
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
			// Keep dirty state until the replacement is successfully converted.
		}

		const md = await readAndConvertScript( scriptFile );
		const fromGoogleDoc = md && !!( await googleDocs.sourceOf( scriptFile ) );
		// Converting can keep the main process busy; let a cancel sent
		// meanwhile arrive before checking for one.
		await new Promise( resolve => setImmediate( resolve ) );
		if ( generation !== openGeneration ) return null;
		if ( md ) {
			hasUnsavedChanges = false;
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

// One teleprompter at a time: starting the app again brings the open window
// to the front. (The lock belongs to the settings folder, so a copy run with
// its own user data folder still starts.)
const isFirstInstance = app.requestSingleInstanceLock();
if ( !isFirstInstance ) {
	app.quit();
} else {
	app.on( "second-instance", () => {
		const win = BrowserWindow.getAllWindows().find( w => w.webContents.getURL().endsWith( "/teleprompter.html" ) );
		if ( !win || win.isDestroyed() ) return;
		if ( win.isMinimized() ) win.restore();
		win.show();
		win.focus();
	} );
}

app.whenReady().then( async () => {
	if ( !isFirstInstance ) return;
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
	readingOptions = state.readingOptions ?? {};
	controlOptions = state.controlOptions ?? {};
	showPacing = state.showPacing === true;
	currentAlwaysOnTop = state.alwaysOnTop ?? defaultConfig.alwaysOnTop;
	currentSentenceHighlight = state.sentenceHighlight ?? defaultConfig.sentenceHighlight;
	currentFocusBand = FOCUS_BAND_LEVELS.has( state.focusBand ) ? state.focusBand : defaultConfig.focusBand;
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
	const windowRef = {};
	setMenuOptions( {
		speechEngine: () => currentSpeechEngine,
		setSpeechEngine: engine => setSpeechEngine( engine ),
		removeSpeechModel: () => speechRef.speech?.removeModel(),
		alwaysOnTop: () => currentAlwaysOnTop,
		setAlwaysOnTop: value => setAlwaysOnTop( value ),
		clickThrough: () => clickThrough,
		clickThroughShortcut: CLICK_THROUGH_SHORTCUT,
		toggleClickThrough: () => toggleClickThrough(),
		sentenceHighlight: () => currentSentenceHighlight,
		focusBand: () => currentFocusBand,
		setDisplayOptions: options => setDisplayOptions( options ),
		displays: () => listDisplays(),
		moveToDisplay: id => moveToDisplay( id ),
		showPacing: () => showPacing,
		setPacing: ( value ) => {
			showPacing = value;
			win.webContents.send( "showPacing", value );
			saveState( win );
		},
		togglePad: () => remote.togglePad(),
		phoneOn: () => remote?.isPhoneOn() ?? false,
		togglePhone: async () => {
			if ( !remote.isPhoneOn() ) {
				const choice = await dialog.showMessageBox( win, {
					buttons: [ "Start Phone Remote", "Cancel" ],
					defaultId: 1,
					cancelId: 1,
					message: "Allow phone controls on this network?",
					detail: "Use a trusted private network. Commands travel over unencrypted HTTP. Anyone with the pairing link can control scrolling and toggle the microphone. Close the control pad to disconnect."
				} );
				if ( choice.response !== 0 ) return;
			}
			await remote.togglePhone();
		}
	} );

	const { win, openScriptFile, watchScriptFile, refreshGoogleDoc } = createWindow( state );
	windowRef.win = win;
	remote = createRemote( { win, onAction: action => win.webContents.send( "controlAction", action ) } );
	remote.onPhoneChange( ( _enabled, error ) => {
		if ( win.isDestroyed() ) return;
		if ( error ) win.webContents.send( "notice", error );
		buildMenus( win, openScriptFile, recentFiles );
	} );
	win.once( "closed", () => remote.close() );
	ipcMain.on( "savePreferences", ( event, key, value ) => {
		if ( event.sender !== win.webContents || !value || typeof value !== "object" ) return;
		if ( key === "readingOptions" ) readingOptions = value;
		else if ( key === "controlOptions" ) controlOptions = value;
		else return;
		saveState( win );
	} );
	// Now the current display can be checked.
	buildMenus( win, openScriptFile, recentFiles );
	const speech = createSpeech( { win, workerPath: path.join( __dirname, "speech-worker.js" ) } );
	speechRef.speech = speech;

	// Keeps the prompter above other windows, such as slides or a call.
	async function setAlwaysOnTop( value ) {
		currentAlwaysOnTop = !!value;
		win.setAlwaysOnTop( currentAlwaysOnTop );
		await saveState( win );
		buildMenus( win, openScriptFile, recentFiles );
	}

	// Reading aids: the renderer draws them; main keeps the settings.
	async function setDisplayOptions( { sentenceHighlight, focusBand } ) {
		if ( typeof sentenceHighlight === "boolean" ) currentSentenceHighlight = sentenceHighlight;
		if ( FOCUS_BAND_LEVELS.has( focusBand ) ) currentFocusBand = focusBand;
		win.webContents.send( "displayOptions", displayOptions() );
		await saveState( win );
		buildMenus( win, openScriptFile, recentFiles );
	}

	// Displays: View > Move to Display lists them, with the window's current
	// one checked. When a display is unplugged or rearranged, a window left
	// off screen comes back.
	function listDisplays() {
		const displays = screen.getAllDisplays();
		const labels = displayLabels( displays );
		// The menu is first built while the window is being created.
		const shown = windowRef.win;
		const current = shown && !shown.isDestroyed() ? screen.getDisplayMatching( shown.getBounds() ).id : null;
		return displays.map( ( display, i ) => ( { id: display.id, label: labels[i], current: display.id === current } ) );
	}

	function moveToDisplay( id ) {
		const display = screen.getAllDisplays().find( d => d.id === id );
		if ( !display ) return;
		const move = () => {
			win.setBounds( centreIn( win.getBounds(), display.workArea ) );
			saveState( win );
			buildMenus( win, openScriptFile, recentFiles );
		};
		// A full-screen window can't be moved; leave full screen first.
		if ( win.isFullScreen() ) {
			win.once( "leave-full-screen", move );
			win.setFullScreen( false );
		} else {
			move();
		}
	}

	function bringOnScreen() {
		if ( win.isDestroyed() || win.isFullScreen() || win.isMinimized() ) return;
		const bounds = win.getBounds();
		const next = keepOnScreen( bounds, screen.getAllDisplays(), screen.getPrimaryDisplay() );
		if ( [ "x", "y", "width", "height" ].some( key => next[key] !== bounds[key] ) ) {
			win.setBounds( next );
		}
	}

	let displayTimer = null;
	const displaysChanged = () => {
		// Let the system settle the new arrangement first.
		clearTimeout( displayTimer );
		displayTimer = setTimeout( () => {
			bringOnScreen();
			buildMenus( win, openScriptFile, recentFiles );
		}, 300 );
	};
	for ( const event of [ "display-added", "display-removed", "display-metrics-changed" ] ) {
		screen.on( event, displaysChanged );
	}

	// Keep the checked display in the menu current after a drag.
	let moveTimer = null;
	win.on( "move", () => {
		clearTimeout( moveTimer );
		moveTimer = setTimeout( () => {
			if ( !win.isDestroyed() ) buildMenus( win, openScriptFile, recentFiles );
		}, 300 );
	} );

	// Click-through: clicks pass to the window behind (slides, a call), so the
	// prompter can't be clicked to turn it off. While it's on, the shortcut is
	// registered globally to work from any app; the rest of the time it's
	// only the menu shortcut, so other apps keep the key.
	let lastClickThroughToggle = 0;
	function toggleClickThrough() {
		// The menu and the global shortcut can both see one key press.
		if ( Date.now() - lastClickThroughToggle < 300 ) return;
		lastClickThroughToggle = Date.now();
		setClickThrough( !clickThrough );
	}

	function setClickThrough( on ) {
		clickThrough = on;
		win.setIgnoreMouseEvents( on, { forward: true } );
		let shortcutWorks = true;
		if ( on ) {
			if ( !globalShortcut.isRegistered( CLICK_THROUGH_SHORTCUT ) ) {
				shortcutWorks = globalShortcut.register( CLICK_THROUGH_SHORTCUT, toggleClickThrough );
			}
		} else {
			globalShortcut.unregister( CLICK_THROUGH_SHORTCUT );
		}
		buildMenus( win, openScriptFile, recentFiles );
		win.webContents.send( "clickThrough", on );
		const key = process.platform === "darwin" ? "Cmd+Shift+X" : "Ctrl+Shift+X";
		win.webContents.send( "notice", !on
			? "Click-through off"
			: shortcutWorks
				? `Click-through on: clicks go to the window behind. ${ key } turns it off.`
				: `Click-through on. Another app is using ${ key }: switch back to the teleprompter, then press ${ key } to turn it off.` );
	}

	app.on( "will-quit", () => globalShortcut.unregister( CLICK_THROUGH_SHORTCUT ) );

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
			const source = await googleDocs.open( link, () => generation === openGeneration );
			// Cancelled, or another script was opened while downloading.
			// openScriptFile() itself notices a cancel while it converts.
			const opened = source && generation === openGeneration && await openScriptFile( source.file );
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
