// All inputs use the same small set of actions. Settings are local to the app.
const ACTIONS = {
	steady: "Toggle steady scroll",
	voice: "Toggle voice follow",
	faster: "Faster",
	slower: "Slower",
	previous: "Previous section",
	next: "Next section",
	top: "Return to top",
	up: "Scroll up",
	down: "Scroll down"
};
const BUTTONS = { 0: "steady", 1: "voice", 4: "slower", 5: "faster", 12: "up", 13: "down", 14: "previous", 15: "next" };

export function parseWordFixes( text ) {
	const fixes = new Map();
	for ( const line of text.split( /\r?\n/ ) ) {
		if ( !line.trim() ) continue;
		const match = line.match( /^\s*([^\s=]+)\s*=\s*([^\s=]+)\s*$/ );
		if ( !match ) throw new Error( "Enter one word pair per line, such as Neal = Neil." );
		fixes.set( match[1], match[2] );
	}
	return Object.fromEntries( fixes );
}

export function setupControls( { onSave, onAction } ) {
	let settings = {};
	let timer;
	let pressed = new Set();
	const dialog = document.createElement( "dialog" );
	dialog.className = "reading-options-dialog";
	dialog.setAttribute( "aria-label", "Controls" );
	dialog.innerHTML = `<form method="dialog">
		<h2>Controls</h2>
		<label>Voice commands <input type="checkbox" name="voiceCommands"></label>
		<p>Say “Prompter” followed by pause, resume, faster, slower, back, next, section three or resync. Pausing keeps the microphone on for commands.</p>
		<label>Word corrections <textarea name="fixes" rows="3" placeholder="Neal = Neil"></textarea></label>
		<p>One heard word = script word per line. Voice changes take effect next time you start listening.</p>
		<label>Game controller <input type="checkbox" name="gamepad"></label>
		<p>A toggles steady scroll, B toggles voice, shoulder buttons set speed and the D-pad scrolls or jumps sections.</p>
		<h3>Clicker and pedal keys</h3>
		<p>Choose an action, then press a key. Backspace clears the assignment. These keys work only in preview.</p>
		<div class="key-bindings"></div>
		<p role="alert"></p>
		<div class="reading-options-actions"><button value="cancel" formnovalidate>Cancel</button><button value="save" class="primary">Apply</button></div>
	</form>`;
	document.body.append( dialog );
	const form = dialog.querySelector( "form" );
	const alert = form.querySelector( "[role=alert]" );
	const bindings = form.querySelector( ".key-bindings" );
	const inputs = new Map();
	for ( const [ action, label ] of Object.entries( ACTIONS ) ) {
		const row = document.createElement( "label" );
		const field = document.createElement( "input" );
		field.readOnly = true;
		field.placeholder = "Unassigned";
		field.addEventListener( "keydown", ( event ) => {
			if ( event.key === "Tab" || event.key === "Escape" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ) return;
			event.preventDefault();
			if ( !event.code ) return;
			for ( const input of inputs.values() ) if ( input.value === event.code ) input.value = "";
			field.value = event.code === "Backspace" ? "" : event.code;
		} );
		inputs.set( action, field );
		row.append( label, field );
		bindings.append( row );
	}
	function open() {
		alert.textContent = "";
		form.elements.voiceCommands.checked = !!settings.voiceCommands;
		form.elements.gamepad.checked = !!settings.gamepad;
		form.elements.fixes.value = Object.entries( settings.wordFixes ?? {} ).map( pair => pair.join( " = " ) ).join( "\n" );
		for ( const [ action, input ] of inputs ) input.value = Object.keys( settings.keys ?? {} ).find( key => settings.keys[key] === action ) ?? "";
		dialog.showModal();
	}
	form.addEventListener( "submit", ( event ) => {
		if ( event.submitter?.value !== "save" ) return;
		event.preventDefault();
		const keys = {};
		for ( const [ action, input ] of inputs ) if ( input.value ) keys[input.value] = action;
		try {
			apply( {
				voiceCommands: form.elements.voiceCommands.checked,
				gamepad: form.elements.gamepad.checked,
				wordFixes: parseWordFixes( form.elements.fixes.value ),
				keys
			} );
		} catch ( err ) {
			alert.textContent = err.message;
			return;
		}
		dialog.close();
		onSave( settings );
	} );

	function poll() {
		const next = new Set();
		for ( const pad of navigator.getGamepads() ) {
			if ( !pad ) continue;
			for ( const [ index, action ] of Object.entries( BUTTONS ) ) {
				if ( !pad.buttons[index]?.pressed ) continue;
				const key = pad.index + "-" + index;
				if ( !pressed.has( key ) ) onAction( action );
				next.add( key );
			}
		}
		pressed = next;
	}
	function apply( next ) {
		settings = next;
		clearInterval( timer );
		pressed.clear();
		if ( settings.gamepad && navigator.getGamepads ) timer = setInterval( poll, 40 );
	}
	function handleKey( event ) {
		if ( event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ) return false;
		const action = settings.keys?.[event.code];
		if ( !Object.hasOwn( ACTIONS, action ) ) return false;
		event.preventDefault();
		if ( !event.repeat ) onAction( action );
		return true;
	}
	return { apply, open, handleKey, getSettings: () => settings };
}

export function chooseMarker( root, jump ) {
	const markers = root.querySelectorAll( ".directive[data-directive=marker]" );
	if ( !markers.length ) return false;
	const dialog = document.createElement( "dialog" );
	dialog.className = "reading-options-dialog";
	dialog.innerHTML = "<form method=\"dialog\"><label>Jump to marker<select></select></label><div class=\"reading-options-actions\"><button value=\"cancel\">Cancel</button><button class=\"primary\" value=\"jump\">Jump</button></div></form>";
	const select = dialog.querySelector( "select" );
	for ( const marker of markers ) select.add( new Option( marker.dataset.name ) );
	dialog.addEventListener( "close", () => {
		if ( dialog.returnValue === "jump" ) jump( select.value );
		dialog.remove();
	} );
	document.body.append( dialog );
	dialog.showModal();
	return true;
}
