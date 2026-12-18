import {
	startAutoScroll,
	stopAutoScroll,
	scrollToWord,
	cancelScroll,
	setScrollSpeed,
	SCROLL_SPEED_MIN,
	SCROLL_SPEED_MAX,
	SCROLL_SPEED_DEFAULT,
	SCROLL_SPEED_STEP,
	markStageDirections,
	setReadingLine,
	getReadingLine,
	READING_LINE_DEFAULT,
	READING_LINE_STEP
} from "./auto-scroll.js";
import {
	startSteadyScroll,
	stopSteadyScroll,
	isRunning as isSteadyRunning,
	recalculate as recalculateSteady,
	hold as holdSteady,
	setWpm,
	getWpm,
	WPM_DEFAULT,
	WPM_STEP
} from "./steady-scroll.js";
import {
	indexSentences,
	setSentenceHighlight,
	clearSentence,
	showSentenceAt,
	showSentenceAtReadingLine
} from "./sentence-highlight.js";
import { setFocusBand, updateFocusBand, moveFocusBand } from "./focus-band.js";

import { setupReadingOptions } from "./reading-options.js";
import { setupControls, chooseMarker } from "./controls.js";
import { setupPacing } from "./directives.js";
import { createVoiceCommands } from "./voice-commands.js";

let scriptIndex = 0;
const md = document.getElementById( "md" );

const DEFAULT_FONT_SIZE = 3;
const FONT_SIZE_STEP = 0.25;
const MIN_FONT_SIZE = 1;
const MAX_FONT_SIZE = 8;
let fontSize = DEFAULT_FONT_SIZE;

function setFontSize( size, save = true ) {
	fontSize = Math.min( MAX_FONT_SIZE, Math.max( MIN_FONT_SIZE, size ) );
	document.body.style.fontSize = `${ fontSize }em`;
	if ( isSteadyRunning() ) {
		requestAnimationFrame( recalculateSteady );
	}
	requestAnimationFrame( refreshReadingAids );
	if ( save ) {
		window.electron.saveFontSize( fontSize );
	}
}

window.electron.onFontSize( ( size ) => {
	setFontSize( size, false );
} );

const DEFAULT_OPACITY = 0.07;
const OPACITY_STEP = 0.05;
let opacity = DEFAULT_OPACITY;

function setOpacity( value, save = true ) {
	opacity = Math.min( 1, Math.max( 0, Math.round( value * 100 ) / 100 ) );
	document.body.style.backgroundColor = `rgba(0, 0, 0, ${ opacity })`;
	if ( save ) {
		window.electron.saveOpacity( opacity );
	}
}

window.electron.onOpacity( ( value ) => {
	setOpacity( value, false );
} );

let mirrored = false;

function setMirrored( value, save = true ) {
	mirrored = value;
	md.style.transform = mirrored ? "scaleX(-1)" : "";
	if ( save ) {
		window.electron.saveMirrored( mirrored );
	}
}

window.electron.onMirrored( ( value ) => {
	setMirrored( value, false );
} );

function jumpToSection( index ) {
	const url = location.href;
	location.href = "#" + index;
	history.replaceState( null, null, url );
}

// --- Editor mode state ---
let isEditMode = false;
let isDirty = false;
let isLoadingContent = false;
let isNewFile = false;
let isSaving = false;
let editorView = null;
// Imported files (.docx, .pdf, .rtf) can't be edited in the markdown editor.
let currentFileEditable = true;
let currentFileFromGoogleDoc = false;
// Set when another file is opened while the editor is hidden, so the next
// Cmd+E loads the new file instead of showing the previous file's text.
let editorStale = false;
let previewManuallyScrolled = false;
let pendingScrollToCursor = false;
let savedScrollY = 0;

const previewContainer = document.getElementById( "preview-container" );
const editorContainer = document.getElementById( "editor-container" );
const editorDiv = document.getElementById( "editor" );
const toolbarFilename = document.getElementById( "toolbar-filename" );
const toolbarDirty = document.getElementById( "toolbar-dirty" );
const btnSave = document.getElementById( "btn-save" );
const btnSaveAs = document.getElementById( "btn-save-as" );
const btnCancel = document.getElementById( "btn-cancel" );
const resizeHandle = document.getElementById( "resize-handle" );
const autoScrollIndicator = document.getElementById( "auto-scroll-indicator" );
const apiKeyModal = document.getElementById( "api-key-modal" );
const apiKeyInput = document.getElementById( "api-key-input" );
const apiKeySaveBtn = document.getElementById( "api-key-save" );
const apiKeyCancelBtn = document.getElementById( "api-key-cancel" );
const apiKeyClearBtn = document.getElementById( "api-key-clear" );
const micModal = document.getElementById( "mic-modal" );
const micSelect = document.getElementById( "mic-modal-select" );
const micHint = document.getElementById( "mic-modal-hint" );
const micSaveBtn = document.getElementById( "mic-modal-save" );
const micCancelBtn = document.getElementById( "mic-modal-cancel" );

// --- Auto-scroll state ---
let autoScrollActive = false;
let voicePaused = false;
let autoScrollStarting = false;
// Bumped on every start and stop, so a start that's still connecting when
// it's cancelled can tell it's stale and shut itself down.
let autoScrollSessionId = 0;
// True while startAutoScroll() is in flight, even for a cancelled start.
let autoScrollConnecting = false;
let autoScrollHandle = null;
let manualScrollSyncTimer = null;
let pendingDeepgramKey = null;
let pendingStartAfterKeySave = false;
let lastManualScrollTs = 0;
let autoScrollSpeed = SCROLL_SPEED_DEFAULT;
let audioDeviceId = null;
let speedHintTimer = null;
const MANUAL_SCROLL_GRACE_MS = 3000;
const MANUAL_SCROLL_SYNC_MS = 300;
const SPEED_HINT_MS = 1500;
// Steady scroll pauses this long after the reader scrolls by hand.
const STEADY_MANUAL_HOLD_MS = 600;

const reading = setupReadingOptions( {
	root: md,
	onSave: value => window.electron.savePreferences( "readingOptions", value ),
	onLayoutChange: () => {
		if ( isSteadyRunning() ) recalculateSteady();
		refreshReadingAids();
	}
} );
const controls = setupControls( {
	onSave: value => window.electron.savePreferences( "controlOptions", value ),
	onAction: controlAction
} );
const pacing = setupPacing( {
	root: md,
	onNotice: ( { type, remaining, name } ) => {
		if ( type === "marker" ) showTransientHint( name, 1500 );
		if ( type === "target" ) setIndicator( steadyIndicatorText() );
		if ( type === "pause" || type === "countdown" ) {
			setIndicator( remaining > 0 ? `Paused · ${ Math.ceil( remaining ) }s` : steadyIndicatorText() );
		}
	},
	onStop: () => {
		stopSteadySession();
		showTransientHint( "Paused · Space to continue", 3000 );
	}
} );

function setReadingMode( mode ) {
	reading.setRunning( mode !== "idle" );
	pacing.setMode( mode );
	refreshReadingAids();
}

function dialogOpen() {
	return !!document.querySelector( "dialog[open], .modal:not(.hidden)" );
}

window.electron.onPreferences( ( { readingOptions, controlOptions, showPacing } ) => {
	reading.apply( readingOptions );
	controls.apply( controlOptions );
	pacing.setEnabled( showPacing );
} );
window.electron.onShowPacing( pacing.setEnabled );
window.electron.onOptionsDialog( ( name ) => {
	if ( dialogOpen() ) return;
	if ( name === "reading" ) reading.open();
	if ( name === "controls" ) controls.open();
	if ( name === "marker" && !isEditMode ) {
		if ( !chooseMarker( md, ( marker ) => {
			noteManualScroll();
			pacing.jumpToMarker( marker );
		} ) ) showTransientHint( "Add {marker: name} to your script first", 3000 );
	}
} );
window.electron.onControlAction( controlAction );

function controlAction( action, section ) {
	if ( isEditMode || dialogOpen() ) return;
	if ( action === "steady" ) return toggleSteadySession();
	if ( action === "voice" ) return toggleAutoScrollSession();
	if ( action === "slower" || action === "faster" ) {
		const change = action === "faster" ? "up" : "down";
		if ( autoScrollActive ) adjustAutoScrollSpeed( change );
		else adjustSteadyWpm( change );
		return;
	}
	noteManualScroll();
	if ( action === "up" || action === "down" ) {
		window.scrollBy( 0, window.innerHeight * ( action === "up" ? -0.25 : 0.25 ) );
	} else if ( action === "top" ) {
		scriptIndex = 0;
		window.scrollTo( 0, 0 );
	} else {
		// The reader may have moved several sections since the last key press.
		const anchors = [ ...md.querySelectorAll( "a[name]" ) ].filter( a => /^\d+$/.test( a.name ) );
		const current = anchors.findLast( a => a.getBoundingClientRect().top <= window.innerHeight * getReadingLine() );
		if ( current ) scriptIndex = Number( current.name );
		const next = action === "section" ? section - 1 : scriptIndex + ( action === "next" ? 1 : -1 );
		if ( next >= 0 && document.getElementsByName( next ).length ) {
			scriptIndex = next;
			previewManuallyScrolled = true;
			jumpToSection( scriptIndex );
		}
	}
}

function voiceIndicator() {
	return voicePaused ? "Paused · Mic on" : "Listening";
}

function handleVoiceCommand( { type, number } ) {
	if ( !autoScrollActive || dialogOpen() ) return;
	if ( type === "pause" || type === "resume" ) {
		voicePaused = type === "pause";
		cancelScroll();
		reading.setRunning( !voicePaused );
		if ( !voicePaused ) autoScrollHandle?.syncToViewport();
		setIndicator( voiceIndicator() );
	} else if ( type === "resync" ) {
		cancelScroll();
		autoScrollHandle?.syncToViewport();
		showTransientHint( "Synced to reading line", 1500 );
	} else {
		controlAction( type === "back" ? "previous" : type, number );
	}
}

// Track manual scrolling in preview mode
let ignoreNextScroll = false;
window.addEventListener( "scroll", () => {
	if ( isEditMode ) return;
	if ( ignoreNextScroll ) {
		ignoreNextScroll = false;
		return;
	}
	if ( window.scrollY > 0 ) {
		previewManuallyScrolled = true;
	}
} );

function noteManualScroll() {
	if ( isSteadyRunning() ) {
		holdSteady( STEADY_MANUAL_HOLD_MS );
	}
	if ( autoScrollActive ) {
		lastManualScrollTs = Date.now();
		cancelScroll();
		// Once the user stops scrolling, re-anchor the aligner to what's on screen.
		clearTimeout( manualScrollSyncTimer );
		manualScrollSyncTimer = setTimeout( () => {
			autoScrollHandle?.syncToViewport();
		}, MANUAL_SCROLL_SYNC_MS );
	}
}
window.addEventListener( "wheel", noteManualScroll, { passive: true } );
window.addEventListener( "mousedown", noteManualScroll );
const SCROLL_KEYS = new Set( [ "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", " " ] );
// Cmd/Ctrl+Alt combos are menu shortcuts (e.g. moving the reading line), not
// manual scrolling, and must not trigger the teleprompter's own key handling.
function isMenuChord( e ) {
	return ( e.metaKey || e.ctrlKey ) && e.altKey;
}

// Keys typed into a form field or pressed on a button (e.g. in the API key
// modal) aren't shortcuts.
function isFormField( target ) {
	return !!target?.closest?.( "input, select, textarea, button" );
}

function hasModifier( e ) {
	return e.metaKey || e.ctrlKey || e.altKey || e.shiftKey;
}

// Space, and Up/Down while steady scrolling, are steady-scroll controls rather
// than manual scrolling (Space still scrolls by hand during voice auto-scroll).
function isSteadyControlKey( e ) {
	if ( hasModifier( e ) || isEditMode || isFormField( e.target ) ) return false;
	if ( e.key === " " ) return !autoScrollActive && !autoScrollStarting;
	return isSteadyRunning() && ( e.key === "ArrowUp" || e.key === "ArrowDown" );
}

document.addEventListener( "keydown", ( e ) => {
	if ( dialogOpen() || isEditMode || isFormField( e.target ) ) return;
	if ( controls.handleKey( e ) ) {
		e.stopImmediatePropagation();
		return;
	}
	if ( SCROLL_KEYS.has( e.key ) && !isMenuChord( e ) && !isSteadyControlKey( e ) ) noteManualScroll();
}, true );

function scrollPreviewToCursorLine() {
	if ( !editorView || !md ) return;
	const cursorLine = window.EditorModule.getCursorLine( editorView );
	const totalLines = editorView.state.doc.lines;
	if ( totalLines <= 1 ) return;

	// Use cursor line ratio to scroll the preview to the same relative position
	const ratio = ( cursorLine - 1 ) / ( totalLines - 1 );
	const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
	if ( maxScroll > 0 ) {
		ignoreNextScroll = true;
		window.scrollTo( 0, Math.round( ratio * maxScroll ) );
	}
}

function setDirty( dirty ) {
	isDirty = dirty;
	window.electron.setEditorDirty( dirty );
	if ( toolbarDirty ) {
		toolbarDirty.classList.toggle( "hidden", !dirty );
	}
}

function showEditor() {
	previewContainer.classList.add( "hidden" );
	editorContainer.classList.remove( "hidden" );
	if ( resizeHandle ) resizeHandle.classList.add( "hidden" );
	document.body.style.backgroundColor = "#282c34";
	document.body.style.overflow = "hidden";
	refreshReadingAids();
}

function showPreview() {
	editorContainer.classList.add( "hidden" );
	previewContainer.classList.remove( "hidden" );
	if ( resizeHandle ) resizeHandle.classList.remove( "hidden" );
	document.body.style.backgroundColor = `rgba(0, 0, 0, ${ opacity })`;
	document.body.style.overflow = "";
	requestAnimationFrame( refreshReadingAids );
}

const IMPORTED_FILE_HINT = "Edit this file in its own app; changes reload here automatically";
const GOOGLE_DOC_HINT = "Edit this script in Google Docs, then use File > Reload from Google Doc";
const importedFileHint = () => ( currentFileFromGoogleDoc ? GOOGLE_DOC_HINT : IMPORTED_FILE_HINT );
const IMPORTED_FILE_HINT_MS = 3500;

function enterEditMode() {
	if ( isEditMode ) return;
	if ( !currentFileEditable ) {
		showTransientHint( importedFileHint(), IMPORTED_FILE_HINT_MS );
		return;
	}
	stopSteadySession();
	if ( autoScrollActive || autoScrollStarting ) {
		stopAutoScrollSession();
	}
	savedScrollY = window.scrollY;
	isEditMode = true;

	window.electron.pauseWatcher();
	window.electron.requestRawMarkdown();
}

function loadEditorContent( content, filePath ) {
	const rawContent = content ?? "";

	showEditor();

	if ( toolbarFilename ) {
		toolbarFilename.textContent = filePath ? filePath.split( "/" ).pop() : "New file";
	}
	setDirty( false );

	isLoadingContent = true;
	if ( editorView ) {
		window.EditorModule.setEditorContent( editorView, rawContent );
	} else {
		editorView = window.EditorModule.createEditor( editorDiv, rawContent, () => {
			if ( !isDirty && !isLoadingContent ) {
				setDirty( true );
			}
		} );
	}
	isLoadingContent = false;
	editorView.focus();
}

window.electron.onRawMarkdown( ( content, filePath, editable ) => {
	if ( !isEditMode ) return;
	if ( editable === false ) {
		// An imported file was opened while the editor was showing.
		currentFileEditable = false;
		isEditMode = false;
		isNewFile = false;
		editorStale = true;
		showPreview();
		setDirty( false );
		window.electron.resumeWatcher();
		showTransientHint( importedFileHint(), IMPORTED_FILE_HINT_MS );
		return;
	}
	editorStale = false;
	loadEditorContent( content, filePath );
} );

window.electron.onScriptFile( ( _filePath, editable, fromGoogleDoc ) => {
	currentFileEditable = editable;
	currentFileFromGoogleDoc = !!fromGoogleDoc;
	if ( !isEditMode ) {
		// Main already asked about unsaved edits before opening, so the hidden
		// editor's text is discarded; a later Cmd+S must not save it here.
		editorStale = true;
		isNewFile = false;
		if ( isDirty ) setDirty( false );
	}
} );

function discardAndExitEditor() {
	if ( !isEditMode ) return;
	isEditMode = false;
	isNewFile = false;
	// The editor still holds the discarded text; reload the file on next Cmd+E
	// and keep Save As from writing it.
	editorStale = true;

	showPreview();
	setDirty( false );
	window.electron.resumeWatcher();
	window.electron.reloadContent();
}

function toggleEditMode() {
	if ( isEditMode ) {
		// Switch to preview without discarding — keep editor state intact
		isEditMode = false;
		pendingScrollToCursor = !previewManuallyScrolled;
		// Update preview with current editor content
		if ( editorView ) {
			const content = window.EditorModule.getEditorContent( editorView );
			window.electron.previewMarkdown( content );
		}
		showPreview();
	} else if ( editorView && !editorStale && ( currentFileEditable || isNewFile ) ) {
		stopSteadySession();
		if ( autoScrollActive || autoScrollStarting ) {
			stopAutoScrollSession();
		}
		// Save preview scroll position before switching to editor
		savedScrollY = window.scrollY;
		// Resume editing — just swap visibility back
		isEditMode = true;
		window.electron.pauseWatcher();
		showEditor();
		editorView.focus();
	} else {
		enterEditMode();
	}
}

function saveEditorContent() {
	if ( !editorView ) return;
	isSaving = true;
	const content = window.EditorModule.getEditorContent( editorView );
	if ( isNewFile ) {
		window.electron.saveFileAs( content );
	} else {
		window.electron.saveFile( content );
	}
}

function saveEditorContentAs() {
	if ( !editorView ) return;
	isSaving = true;
	const content = window.EditorModule.getEditorContent( editorView );
	window.electron.saveFileAs( content );
}

// Close coordination — save editor content then signal main to close
let pendingSaveAndClose = false;

// Listen for save result
window.electron.onSaveResult( ( success, filePath ) => {
	isSaving = false;
	if ( success ) {
		setDirty( false );
		isNewFile = false;
		if ( filePath && toolbarFilename ) {
			toolbarFilename.textContent = filePath.split( "/" ).pop();
		}
	}
	if ( pendingSaveAndClose ) {
		pendingSaveAndClose = false;
		// Only close once the work is safely on disk; a cancelled or refused
		// save leaves the window open with the edits intact.
		if ( success ) {
			window.electron.saveAndClose();
		}
	}
} );

// Listen for toggle editor from menu
window.electron.onToggleEditor( toggleEditMode );

// New file — enter edit mode with empty content
window.electron.onNewFile( () => {
	if ( isDirty ) {
		const discard = confirm( "You have unsaved changes. Discard and create a new file?" );
		if ( !discard ) return;
	}
	stopSteadySession();
	if ( autoScrollActive || autoScrollStarting ) {
		stopAutoScrollSession();
	}
	isNewFile = true;
	isEditMode = true;
	editorStale = false;
	window.electron.pauseWatcher();
	loadEditorContent( "", null );
} );

// Listen for menu save/save-as (works from editor or preview with pending edits)
window.electron.onMenuSave( () => {
	if ( isDirty ) {
		saveEditorContent();
	}
} );

window.electron.onMenuSaveAs( () => {
	// A stale editor holds a previous file's discarded text; don't save it.
	if ( editorView && !editorStale ) {
		saveEditorContentAs();
	}
} );

window.electron.onRequestSaveBeforeClose( () => {
	if ( editorView && isDirty ) {
		pendingSaveAndClose = true;
		saveEditorContent();
	}
} );

// Toolbar buttons
if ( btnSave ) {
	btnSave.addEventListener( "click", saveEditorContent );
}
if ( btnSaveAs ) {
	btnSaveAs.addEventListener( "click", saveEditorContentAs );
}
if ( btnCancel ) {
	btnCancel.addEventListener( "click", () => {
		if ( isDirty ) {
			const discard = confirm( "You have unsaved changes. Discard changes?" );
			if ( !discard ) return;
		}
		discardAndExitEditor();
	} );
}

// --- Keyboard handling ---
document.addEventListener( "keydown", ( event ) => {
	// Suppress teleprompter shortcuts when in edit mode
	if ( isEditMode ) return;
	// Don't preventDefault: on Windows/Linux that would swallow the menu accelerator.
	if ( isMenuChord( event ) ) return;
	if ( dialogOpen() || isFormField( event.target ) ) return;

	if ( isSteadyControlKey( event ) ) {
		event.preventDefault();
		if ( event.key === " " ) {
			toggleSteadySession();
		} else {
			adjustSteadyWpm( event.key === "ArrowUp" ? "up" : "down" );
		}
	} else if ( ( event.key === "ArrowDown" || event.key === "ArrowUp" ) && !( ( event.metaKey || event.ctrlKey ) && event.shiftKey ) ) {
		// Allow default scroll behavior, but track it
		previewManuallyScrolled = true;
	} else if ( event.key === "ArrowRight" ) {
		event.preventDefault();
		controlAction( "next" );
	} else if ( event.key === "ArrowLeft" ) {
		event.preventDefault();
		controlAction( "previous" );
	} else if ( ( event.metaKey || event.ctrlKey ) && !event.shiftKey && ( event.key === "=" || event.key === "+" ) ) {
		event.preventDefault();
		setFontSize( fontSize + FONT_SIZE_STEP );
	} else if ( ( event.metaKey || event.ctrlKey ) && !event.shiftKey && event.key === "-" ) {
		event.preventDefault();
		setFontSize( fontSize - FONT_SIZE_STEP );
	} else if ( ( event.metaKey || event.ctrlKey ) && !event.shiftKey && event.key === "0" ) {
		event.preventDefault();
		setFontSize( DEFAULT_FONT_SIZE );
	} else if ( ( event.metaKey || event.ctrlKey ) && event.key === "m" ) {
		event.preventDefault();
		setMirrored( !mirrored );
	} else if ( ( event.metaKey || event.ctrlKey ) && event.shiftKey && event.key === "ArrowUp" ) {
		event.preventDefault();
		setOpacity( opacity + OPACITY_STEP );
	} else if ( ( event.metaKey || event.ctrlKey ) && event.shiftKey && event.key === "ArrowDown" ) {
		event.preventDefault();
		setOpacity( opacity - OPACITY_STEP );
	} else if ( ( event.metaKey || event.ctrlKey ) && event.shiftKey && ( event.key === ")" || event.key === "0" ) ) {
		event.preventDefault();
		setOpacity( DEFAULT_OPACITY );
	}
} );

// Resize handle
if ( resizeHandle ) {
	resizeHandle.addEventListener( "mousedown", ( e ) => {
		e.preventDefault();
		const startX = e.screenX;
		const startY = e.screenY;
		const startWidth = window.outerWidth;
		const startHeight = window.outerHeight;

		function onMouseMove( moveEvent ) {
			const newWidth = Math.max( 200, startWidth + moveEvent.screenX - startX );
			const newHeight = Math.max( 150, startHeight + moveEvent.screenY - startY );
			window.electron.resizeWindow( newWidth, newHeight );
		}

		function onMouseUp() {
			document.removeEventListener( "mousemove", onMouseMove );
			document.removeEventListener( "mouseup", onMouseUp );
		}

		document.addEventListener( "mousemove", onMouseMove );
		document.addEventListener( "mouseup", onMouseUp );
	} );
}

function decorateScript() {
	reading.decorate();
	markStageDirections( md );
	pacing.decorate();
	pacing.setLastWord( indexSentences( md ) );
}
decorateScript();

// Handle content loaded from main process
window.electron.onContent( ( content ) => {
	if ( md ) {
		md.innerHTML = content;
		decorateScript();
		requestAnimationFrame( refreshReadingAids );
		if ( pendingScrollToCursor ) {
			pendingScrollToCursor = false;
			requestAnimationFrame( () => scrollPreviewToCursorLine() );
		} else if ( previewManuallyScrolled && !isSaving ) {
			// Restore saved scroll position after layout completes
			requestAnimationFrame( () => {
				ignoreNextScroll = true;
				window.scrollTo( 0, savedScrollY );
			} );
		} else if ( !isSaving ) {
			scriptIndex = 0;
			previewManuallyScrolled = false;
		}
	}
	// If in edit mode, reload the editor with the new file's raw markdown
	// (skip if the content update was triggered by our own save)
	if ( isEditMode && !isSaving ) {
		window.electron.requestRawMarkdown();
	}
	// Reloaded HTML invalidates the word index; stop auto-scroll if active.
	stopSteadySession();
	if ( autoScrollActive || autoScrollStarting ) {
		stopAutoScrollSession();
	}
} );

// --- Auto-scroll toggle ---

function setIndicator( text, variant ) {
	if ( !autoScrollIndicator ) return;
	if ( !text ) {
		autoScrollIndicator.classList.add( "hidden" );
		autoScrollIndicator.textContent = "";
		return;
	}
	autoScrollIndicator.textContent = text;
	autoScrollIndicator.classList.remove( "hidden", "connecting", "error" );
	if ( variant ) autoScrollIndicator.classList.add( variant );
}

function handleAutoScrollPosition( wordIdx, ranges ) {
	// The words just heard end here, so the next thing to say is the word after.
	showSentenceAt( wordIdx + 1 );
	if ( Date.now() - lastManualScrollTs < MANUAL_SCROLL_GRACE_MS ) return;
	scrollToWord( wordIdx, ranges );
}

async function startAutoScrollSession() {
	if ( autoScrollActive || autoScrollStarting ) return;
	if ( isEditMode ) {
		alert( "Exit the editor before starting auto-scroll." );
		return;
	}
	if ( autoScrollConnecting ) {
		// A cancelled start is still connecting; it shuts itself down when it finishes.
		showTransientHint( "Still stopping the last session — try again", SPEED_HINT_MS );
		return;
	}
	stopSteadySession();
	autoScrollStarting = true;
	autoScrollSessionId++;
	pendingDeepgramKey = null;
	setIndicator( "Connecting…", "connecting" );
	window.electron.getDeepgramKey();
}

async function tryStartFlow() {
	if ( !autoScrollStarting || !pendingDeepgramKey ) return;
	const dgKey = pendingDeepgramKey;
	pendingDeepgramKey = null;
	const sessionId = autoScrollSessionId;
	const cancelled = () => sessionId !== autoScrollSessionId;

	const engine = dgKey.engine === "local" ? "local" : "deepgram";
	if ( engine === "local" && !dgKey.modelInstalled ) {
		autoScrollStarting = false;
		setIndicator( null );
		showSpeechModelModal();
		return;
	}
	if ( engine === "deepgram" && !dgKey.key ) {
		autoScrollStarting = false;
		setIndicator( null );
		pendingStartAfterKeySave = true;
		showApiKeyModal();
		return;
	}

	autoScrollConnecting = true;
	const { voiceCommands, wordFixes } = controls.getSettings();
	const filter = voiceCommands && createVoiceCommands( { onCommand: handleVoiceCommand } );
	try {
		autoScrollHandle = await startAutoScroll( {
			engine,
			deepgramKey: dgKey.key,
			scriptEl: md,
			audioDeviceId,
			wordFixes,
			filterWords: ( words ) => {
				if ( cancelled() ) return [];
				const spoken = filter ? filter( words ) : words;
				return voicePaused ? [] : spoken;
			},
			onStatus: ( status ) => {
				if ( cancelled() ) return;
				if ( status.type === "closed" || status.type === "error" ) {
					if ( autoScrollActive || autoScrollStarting ) stopAutoScrollSession();
				} else if ( status.type === "device-fallback" ) {
					showTransientHint( "Saved mic unavailable — using default", 2500 );
				}
			},
			onScroll: ( ...args ) => {
				if ( !cancelled() && autoScrollActive ) handleAutoScrollPosition( ...args );
			}
		} );
		if ( cancelled() ) {
			// Stopped (or steady scroll started) while connecting.
			autoScrollHandle = null;
			await stopAutoScroll().catch( err => console.warn( "[auto-scroll] stop error", err ) );
			return;
		}
		autoScrollActive = true;
		autoScrollStarting = false;
		voicePaused = false;
		setReadingMode( "voice" );
		autoScrollHandle.syncToViewport();
		lastManualScrollTs = 0;
		setIndicator( voiceIndicator() );
	} catch ( err ) {
		if ( cancelled() ) return;
		autoScrollStarting = false;
		console.error( "[auto-scroll] start failed", err );
		setIndicator( "Error", "error" );
		setTimeout( () => {
			if ( !autoScrollActive && !autoScrollStarting && !isSteadyRunning() ) setIndicator( null );
		}, 3000 );
		alert( `Failed to start auto-scroll: ${ err.message }` );
	} finally {
		autoScrollConnecting = false;
	}
}

async function stopAutoScrollSession() {
	if ( !autoScrollActive && !autoScrollStarting ) return;
	autoScrollActive = false;
	autoScrollStarting = false;
	voicePaused = false;
	setReadingMode( "idle" );
	autoScrollSessionId++;
	autoScrollHandle = null;
	clearTimeout( manualScrollSyncTimer );
	setIndicator( null );
	try {
		await stopAutoScroll();
	} catch ( err ) {
		console.warn( "[auto-scroll] stop error", err );
	}
}

function toggleAutoScrollSession() {
	if ( autoScrollActive || autoScrollStarting ) {
		stopAutoScrollSession();
	} else {
		startAutoScrollSession();
	}
}

if ( autoScrollIndicator ) {
	autoScrollIndicator.addEventListener( "click", () => {
		stopSteadySession();
		stopAutoScrollSession();
	} );
}

window.electron.onToggleAutoScroll( toggleAutoScrollSession );
window.electron.onDeepgramKey( ( payload ) => {
	pendingDeepgramKey = payload;
	tryStartFlow();
} );

// --- Speech model modal (on-device recognition) ---

const speechModelModal = document.getElementById( "speech-model-modal" );
const speechModelText = document.getElementById( "speech-model-text" );
const speechModelProgress = document.getElementById( "speech-model-progress" );
const speechModelError = document.getElementById( "speech-model-error" );
const speechModelDownloadBtn = document.getElementById( "speech-model-download" );
const speechModelCancelBtn = document.getElementById( "speech-model-cancel" );
const speechModelCloseBtn = document.getElementById( "speech-model-close" );

const megabytes = bytes => Math.round( bytes / 1e6 );

function renderSpeechModel( status ) {
	const downloading = status.downloading;
	speechModelProgress.classList.toggle( "hidden", !downloading );
	speechModelProgress.max = status.total;
	speechModelProgress.value = status.received;
	speechModelError.textContent = status.error ?? "";
	speechModelError.classList.toggle( "hidden", !status.error );
	speechModelDownloadBtn.classList.toggle( "hidden", downloading || status.installed );
	speechModelDownloadBtn.textContent = `Download (${ megabytes( status.total ) } MB)`;
	speechModelCancelBtn.classList.toggle( "hidden", !downloading );
	if ( downloading ) {
		speechModelText.textContent = `Downloading the speech model… ${ megabytes( status.received ) } of ${ megabytes( status.total ) } MB. You can close this window; the download continues.`;
	} else if ( status.installed ) {
		speechModelText.textContent = "The speech model is installed. Voice scrolling runs on this computer, without the internet. Press Cmd/Ctrl+Shift+L to start.";
	} else {
		speechModelText.textContent = `Voice scrolling on this computer needs a one-time download of an English speech model (about ${ megabytes( status.total ) } MB). After that, nothing you say leaves your computer. To use Deepgram instead, choose Script > Speech Recognition > Deepgram (Online).`;
	}
	// Keep keyboard focus in the dialog, so Space and the arrows don't reach
	// steady scroll behind it.
	if ( !speechModelModal.classList.contains( "hidden" ) ) {
		const primary = [ speechModelDownloadBtn, speechModelCancelBtn, speechModelCloseBtn ]
			.find( btn => !btn.classList.contains( "hidden" ) );
		if ( !speechModelModal.contains( document.activeElement ) || document.activeElement.classList.contains( "hidden" ) ) {
			primary.focus();
		}
	}
}

function showSpeechModelModal() {
	speechModelModal.classList.remove( "hidden" );
	window.electron.speechModelStatus();
}

function hideSpeechModelModal() {
	speechModelModal.classList.add( "hidden" );
}

window.electron.onSpeechModel( renderSpeechModel );
window.electron.onShowSpeechModelDialog( showSpeechModelModal );
speechModelDownloadBtn.addEventListener( "click", () => window.electron.speechModelDownload() );
speechModelCancelBtn.addEventListener( "click", () => window.electron.speechModelCancel() );
speechModelCloseBtn.addEventListener( "click", hideSpeechModelModal );
document.addEventListener( "keydown", ( e ) => {
	if ( e.key === "Escape" && !speechModelModal.classList.contains( "hidden" ) ) {
		hideSpeechModelModal();
	}
} );

// Switching engines stops voice scrolling; the next start uses the new one.
window.electron.onSpeechEngine( ( engine ) => {
	if ( autoScrollActive || autoScrollStarting ) {
		stopAutoScrollSession();
	}
	showTransientHint( engine === "local" ? "Speech recognition: on this computer" : "Speech recognition: Deepgram", NOTICE_MS );
} );

// --- Google Doc modal ---

const googleDocModal = document.getElementById( "google-doc-modal" );
const googleDocInput = document.getElementById( "google-doc-input" );
const googleDocError = document.getElementById( "google-doc-error" );
const googleDocOpenBtn = document.getElementById( "google-doc-open" );
const googleDocCancelBtn = document.getElementById( "google-doc-cancel" );
// Each open gets a number; the result for it carries the same number.
let googleDocRequest = 0;
let googleDocPending = null;
const NOTICE_MS = 3000;

function setGoogleDocError( message ) {
	googleDocError.textContent = message ?? "";
	googleDocError.classList.toggle( "hidden", !message );
}

function setGoogleDocBusy( busy ) {
	googleDocOpenBtn.disabled = busy;
	googleDocInput.disabled = busy;
	googleDocOpenBtn.textContent = busy ? "Opening…" : "Open";
}

function showGoogleDocModal() {
	if ( isEditMode ) {
		alert( "Exit the editor before opening a Google Doc." );
		return;
	}
	googleDocInput.value = "";
	setGoogleDocError( null );
	setGoogleDocBusy( false );
	googleDocModal.classList.remove( "hidden" );
	setTimeout( () => googleDocInput.focus(), 0 );
}

function hideGoogleDocModal() {
	googleDocModal.classList.add( "hidden" );
	setGoogleDocBusy( false );
}

googleDocOpenBtn.addEventListener( "click", () => {
	const link = googleDocInput.value.trim();
	if ( !link ) return;
	setGoogleDocError( null );
	setGoogleDocBusy( true );
	googleDocRequest++;
	googleDocPending = googleDocRequest;
	window.electron.openGoogleDoc( link, googleDocRequest );
} );

function cancelGoogleDocModal() {
	// A download may still be running; tell main not to open it.
	if ( googleDocPending ) {
		window.electron.cancelGoogleDoc();
		googleDocPending = null;
	}
	hideGoogleDocModal();
}

googleDocCancelBtn.addEventListener( "click", cancelGoogleDocModal );

googleDocInput.addEventListener( "keydown", ( e ) => {
	if ( e.key === "Enter" ) {
		googleDocOpenBtn.click();
	}
} );

// Escape cancels even while downloading, when the input is disabled and
// has lost focus.
document.addEventListener( "keydown", ( e ) => {
	if ( e.key === "Escape" && !googleDocModal.classList.contains( "hidden" ) ) {
		cancelGoogleDocModal();
	}
} );

window.electron.onShowGoogleDocDialog( showGoogleDocModal );

window.electron.onGoogleDocResult( ( result ) => {
	// Ignore the result of an open that was cancelled, which can arrive
	// after a newer one has started.
	if ( result.request !== googleDocPending ) return;
	googleDocPending = null;
	if ( result.ok || result.cancelled ) {
		hideGoogleDocModal();
	} else {
		setGoogleDocBusy( false );
		setGoogleDocError( result.message );
		googleDocInput.focus();
	}
} );

window.electron.onMenuReloadGoogleDoc( () => window.electron.reloadGoogleDoc() );

window.electron.onNotice( text => showTransientHint( text, NOTICE_MS ) );

// Click-through: the window's drag area would otherwise still catch clicks.
window.electron.onClickThrough( on => document.body.classList.toggle( "click-through", on ) );

// --- API key modal ---

function showApiKeyModal() {
	if ( !apiKeyModal ) return;
	apiKeyInput.value = "";
	apiKeyModal.classList.remove( "hidden" );
	setTimeout( () => apiKeyInput.focus(), 0 );
}

function hideApiKeyModal() {
	if ( !apiKeyModal ) return;
	apiKeyModal.classList.add( "hidden" );
	apiKeyInput.value = "";
}

if ( apiKeySaveBtn ) {
	apiKeySaveBtn.addEventListener( "click", () => {
		const value = apiKeyInput.value.trim();
		if ( !value ) return;
		window.electron.setDeepgramKey( value );
		hideApiKeyModal();
	} );
}

if ( apiKeyCancelBtn ) {
	apiKeyCancelBtn.addEventListener( "click", () => {
		pendingStartAfterKeySave = false;
		hideApiKeyModal();
	} );
}

if ( apiKeyClearBtn ) {
	apiKeyClearBtn.addEventListener( "click", () => {
		pendingStartAfterKeySave = false;
		window.electron.setDeepgramKey( "" );
		hideApiKeyModal();
	} );
}

if ( apiKeyInput ) {
	apiKeyInput.addEventListener( "keydown", ( e ) => {
		if ( e.key === "Enter" ) {
			apiKeySaveBtn?.click();
		} else if ( e.key === "Escape" ) {
			apiKeyCancelBtn?.click();
		}
	} );
}

window.electron.onMenuSetDeepgramKey( () => {
	pendingStartAfterKeySave = false;
	showApiKeyModal();
} );

window.electron.onDeepgramKeySaved( ( payload ) => {
	if ( pendingStartAfterKeySave && payload.hasKey ) {
		pendingStartAfterKeySave = false;
		startAutoScrollSession();
	}
} );

// --- Auto-scroll speed control ---

function applyAutoScrollSpeed( value, save = true ) {
	const clamped = Math.max( SCROLL_SPEED_MIN, Math.min( SCROLL_SPEED_MAX, value ) );
	autoScrollSpeed = Math.round( clamped * 100 ) / 100;
	setScrollSpeed( autoScrollSpeed );
	if ( save ) {
		window.electron.saveAutoScrollSpeed( autoScrollSpeed );
	}
}

function showTransientHint( text, durationMs ) {
	if ( !autoScrollIndicator ) return;
	autoScrollIndicator.textContent = text;
	autoScrollIndicator.classList.remove( "hidden", "connecting", "error" );
	if ( speedHintTimer ) clearTimeout( speedHintTimer );
	speedHintTimer = setTimeout( () => {
		speedHintTimer = null;
		if ( autoScrollActive ) {
			setIndicator( voiceIndicator() );
		} else if ( autoScrollStarting ) {
			setIndicator( "Connecting…", "connecting" );
		} else if ( isSteadyRunning() ) {
			setIndicator( steadyIndicatorText() );
		} else {
			setIndicator( null );
		}
	}, durationMs );
}

function showSpeedHint() {
	const text = `Speed ${ autoScrollSpeed.toFixed( 2 ).replace( /\.?0+$/, "" ) }×`;
	showTransientHint( text, SPEED_HINT_MS );
}

function adjustAutoScrollSpeed( action ) {
	if ( action === "up" ) {
		applyAutoScrollSpeed( autoScrollSpeed + SCROLL_SPEED_STEP );
	} else if ( action === "down" ) {
		applyAutoScrollSpeed( autoScrollSpeed - SCROLL_SPEED_STEP );
	} else if ( action === "reset" ) {
		applyAutoScrollSpeed( SCROLL_SPEED_DEFAULT );
	} else {
		return;
	}
	showSpeedHint();
}

window.electron.onAutoScrollSpeed( ( value ) => {
	applyAutoScrollSpeed( value, false );
} );

window.electron.onMenuAdjustAutoScrollSpeed( adjustAutoScrollSpeed );

// --- Steady scroll (fixed words per minute) ---

const END_OF_SCRIPT_HINT_MS = 2000;

function steadyIndicatorText() {
	return `Scrolling · ${ getWpm() } wpm`;
}

function startSteadySession() {
	if ( isSteadyRunning() ) return;
	if ( isEditMode ) {
		alert( "Exit the editor before starting steady scroll." );
		return;
	}
	if ( autoScrollActive || autoScrollStarting ) {
		stopAutoScrollSession();
	}
	setReadingMode( "steady" );
	startSteadyScroll( {
		el: md,
		onProgress: pacing.poll,
		wordsPerMinute: getWpm(),
		onFinished: () => {
			setReadingMode( "idle" );
			pacing.finish();
			setIndicator( null );
			showTransientHint( "End of script", END_OF_SCRIPT_HINT_MS );
		}
	} );
	setIndicator( steadyIndicatorText() );
}

function stopSteadySession() {
	if ( !isSteadyRunning() ) return;
	stopSteadyScroll();
	setReadingMode( "idle" );
	setIndicator( null );
}

function toggleSteadySession() {
	if ( isSteadyRunning() ) {
		stopSteadySession();
	} else {
		startSteadySession();
	}
}

function applySteadyWpm( value, save = true ) {
	setWpm( value );
	if ( save ) {
		window.electron.saveSteadyScrollWpm( getWpm() );
	}
}

function adjustSteadyWpm( action ) {
	if ( action === "up" ) {
		applySteadyWpm( getWpm() + WPM_STEP );
	} else if ( action === "down" ) {
		applySteadyWpm( getWpm() - WPM_STEP );
	} else if ( action === "reset" ) {
		applySteadyWpm( WPM_DEFAULT );
	} else {
		return;
	}
	if ( isSteadyRunning() ) {
		setIndicator( steadyIndicatorText() );
	} else {
		showTransientHint( `Steady scroll ${ getWpm() } wpm`, SPEED_HINT_MS );
	}
}

window.addEventListener( "resize", () => {
	if ( isSteadyRunning() ) recalculateSteady();
	refreshReadingAids();
} );

// --- Reading aids: sentence highlight and focus band (View menu) ---

// Redraws both, after anything that moves text or the reading line.
function refreshReadingAids() {
	updateFocusBand( { hidden: isEditMode } );
	if ( isEditMode ) {
		clearSentence();
	} else if ( !autoScrollActive ) {
		// While listening, the voice position moves the highlight instead.
		showSentenceAtReadingLine();
	}
}

let sentenceFrame = 0;
window.addEventListener( "scroll", () => {
	if ( isEditMode ) return;
	moveFocusBand();
	if ( autoScrollActive || sentenceFrame ) return;
	sentenceFrame = requestAnimationFrame( () => {
		sentenceFrame = 0;
		showSentenceAtReadingLine();
	} );
}, { passive: true } );

window.electron.onDisplayOptions( ( { sentenceHighlight, focusBand } ) => {
	setSentenceHighlight( sentenceHighlight );
	setFocusBand( md, focusBand );
	refreshReadingAids();
} );

window.electron.onSteadyScrollWpm( ( value ) => {
	applySteadyWpm( value, false );
} );
window.electron.onToggleSteadyScroll( toggleSteadySession );
window.electron.onMenuAdjustSteadyWpm( adjustSteadyWpm );

// --- Reading line ---

const readingLineMarker = document.getElementById( "reading-line-marker" );
const READING_LINE_MARKER_MS = 1500;
let readingLineMarkerTimer = null;

function applyReadingLine( value, save = true ) {
	setReadingLine( value );
	refreshReadingAids();
	if ( save ) {
		window.electron.saveReadingLine( getReadingLine() );
	}
}

function showReadingLineMarker() {
	if ( !readingLineMarker ) return;
	readingLineMarker.classList.remove( "hidden" );
	// Measure where the marker lands before applying its offset.
	readingLineMarker.style.top = "0px";
	const originY = readingLineMarker.getBoundingClientRect().top;
	readingLineMarker.style.top = `${ getReadingLine() * window.innerHeight - originY }px`;
	clearTimeout( readingLineMarkerTimer );
	readingLineMarkerTimer = setTimeout( () => {
		readingLineMarker.classList.add( "hidden" );
	}, READING_LINE_MARKER_MS );
}

function adjustReadingLine( action ) {
	if ( isEditMode ) return;
	if ( action === "up" ) {
		applyReadingLine( getReadingLine() - READING_LINE_STEP );
	} else if ( action === "down" ) {
		applyReadingLine( getReadingLine() + READING_LINE_STEP );
	} else if ( action === "reset" ) {
		applyReadingLine( READING_LINE_DEFAULT );
	} else {
		return;
	}
	// Keep the current word on the new line while listening.
	if ( autoScrollActive && autoScrollHandle ) {
		scrollToWord( autoScrollHandle.getPosition(), autoScrollHandle.wordIndex.ranges );
	}
	showReadingLineMarker();
	showTransientHint( `Reading line ${ Math.round( getReadingLine() * 100 ) }%`, READING_LINE_MARKER_MS );
}

window.electron.onReadingLine( ( value ) => {
	applyReadingLine( value, false );
} );

window.electron.onMenuAdjustReadingLine( adjustReadingLine );

// --- Microphone selection ---

async function populateMicSelect() {
	if ( !micSelect ) return;
	let devices = [];
	try {
		devices = await navigator.mediaDevices.enumerateDevices();
	} catch ( err ) {
		console.warn( "[mic] enumerateDevices failed", err );
	}
	const inputs = devices.filter( d => d.kind === "audioinput" );
	micSelect.innerHTML = "";

	const defaultOpt = document.createElement( "option" );
	defaultOpt.value = "";
	defaultOpt.textContent = "System default";
	micSelect.appendChild( defaultOpt );

	let hasLabels = false;
	let matchedSelection = false;
	for ( const d of inputs ) {
		const opt = document.createElement( "option" );
		opt.value = d.deviceId;
		opt.textContent = d.label || `Microphone (${ d.deviceId.slice( 0, 6 ) }…)`;
		if ( d.label ) hasLabels = true;
		if ( d.deviceId === audioDeviceId ) {
			opt.selected = true;
			matchedSelection = true;
		}
		micSelect.appendChild( opt );
	}
	if ( !matchedSelection ) {
		defaultOpt.selected = true;
	}

	if ( inputs.length === 0 ) {
		micHint.textContent = "No microphones detected.";
	} else if ( !hasLabels ) {
		micHint.textContent = "Start auto-scroll once and grant mic access to see device names.";
	} else {
		micHint.textContent = "Used by auto-scroll for speech recognition. Takes effect next time auto-scroll starts.";
	}
}

function showMicModal() {
	if ( !micModal ) return;
	populateMicSelect();
	micModal.classList.remove( "hidden" );
	setTimeout( () => micSelect?.focus(), 0 );
}

function hideMicModal() {
	micModal?.classList.add( "hidden" );
}

if ( micSaveBtn ) {
	micSaveBtn.addEventListener( "click", () => {
		const value = micSelect.value || "";
		audioDeviceId = value || null;
		window.electron.setAudioDeviceId( value );
		hideMicModal();
	} );
}

if ( micCancelBtn ) {
	micCancelBtn.addEventListener( "click", hideMicModal );
}

if ( micSelect ) {
	micSelect.addEventListener( "keydown", ( e ) => {
		if ( e.key === "Enter" ) micSaveBtn?.click();
		else if ( e.key === "Escape" ) hideMicModal();
	} );
}

if ( navigator.mediaDevices?.addEventListener ) {
	navigator.mediaDevices.addEventListener( "devicechange", () => {
		if ( micModal && !micModal.classList.contains( "hidden" ) ) {
			populateMicSelect();
		}
	} );
}

window.electron.onMenuSelectMicrophone( showMicModal );
window.electron.onAudioDeviceId( ( payload ) => {
	audioDeviceId = payload?.deviceId || null;
} );
window.electron.getAudioDeviceId();
