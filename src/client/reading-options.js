const DEFAULTS = { font: "system", margin: 0, alignment: "left", shadow: "none", headingScale: 1, cueVisibility: "show", customCss: "" };
const FONTS = { system: "Helvetica, Arial, sans-serif", atkinson: "Atkinson Hyperlegible, sans-serif", opendyslexic: "OpenDyslexic, sans-serif" };

export function setupReadingOptions( { root, onLayoutChange = () => {}, onSave = () => {} } ) {
	let settings = { ...DEFAULTS };
	const custom = document.createElement( "style" );

	const style = document.createElement( "style" );
	style.id = "reading-options-style";
	document.head.append( style, custom );
	const dialog = document.createElement( "dialog" );
	dialog.className = "reading-options-dialog";
	dialog.setAttribute( "aria-labelledby", "reading-options-title" );
	dialog.innerHTML = `<form method="dialog"><h2 id="reading-options-title">Reading preferences</h2>
		<label>Font <select name="font"><option value="system">System</option><option value="atkinson">Atkinson Hyperlegible</option><option value="opendyslexic">OpenDyslexic</option></select></label>
		<label>Side margins <input name="margin" type="range" min="0" max="2" step="0.1"></label>
		<label>Alignment <select name="alignment"><option value="left">Left</option><option value="center">Centered</option></select></label>
		<label>Text shadow <select name="shadow"><option value="none">None</option><option value="outline">Outline</option><option value="shadow">Shadow</option></select></label>
		<label>Heading size <input name="headingScale" type="range" min="0.8" max="2" step="0.1"></label>
		<label>Inline cues <select name="cueVisibility"><option value="show">Show</option><option value="dim">Dim</option><option value="hide">Hide</option></select></label>
		<label>Custom CSS <textarea name="customCss" rows="5" spellcheck="false" aria-describedby="reading-css-help"></textarea></label>
		<p id="reading-css-help">Applies to all scripts. Use :scope for the whole script or p { color: ivory } for paragraphs.</p>
		<div class="reading-options-actions"><button value="cancel">Cancel</button><button value="save" class="primary">Apply</button></div></form>`;
	document.body.append( dialog );
	const form = dialog.querySelector( "form" );
	form.addEventListener( "submit", ( event ) => {
		if ( event.submitter?.value !== "save" ) return;
		event.preventDefault();
		const data = new FormData( form );
		apply( Object.fromEntries( data.entries() ) );
		dialog.close();
		onSave( { ...settings } );
	} );
	function decorate() {
		if ( !root ) return;
		// Convert authored HTML comments into visible notes. Comments never enter
		// the spoken word stream, and are hidden while either scrolling mode runs.
		const walker = document.createTreeWalker( root, NodeFilter.SHOW_COMMENT );
		const comments = [];
		let n;
		while ( ( n = walker.nextNode() ) ) comments.push( n );
		for ( const comment of comments ) {
			if ( comment.parentElement.closest( "code, pre, script, style" ) ) continue;
			const note = document.createElement( "span" );
			note.className = "production-comment";
			note.textContent = comment.nodeValue.trim();
			comment.replaceWith( note );
		}
	}
	function apply( next = {} ) {
		settings = { ...DEFAULTS, ...next };
		settings.margin = clamp( settings.margin, 0, 2, DEFAULTS.margin );
		settings.headingScale = clamp( settings.headingScale, 0.8, 2, DEFAULTS.headingScale );
		settings.font = Object.hasOwn( FONTS, settings.font ) ? settings.font : "system";
		settings.alignment = [ "left", "center" ].includes( settings.alignment ) ? settings.alignment : "left";
		settings.shadow = [ "none", "outline", "shadow" ].includes( settings.shadow ) ? settings.shadow : "none";
		settings.cueVisibility = [ "show", "dim", "hide" ].includes( settings.cueVisibility ) ? settings.cueVisibility : "show";
		const shadows = {
			none: "none",
			outline: "-1px -1px 1px #000, 1px -1px 1px #000, -1px 1px 1px #000, 1px 1px 1px #000",
			shadow: "0 2px 5px #000"
		};
		const cues = { show: "", hide: "display: none", dim: "opacity: .45" };
		style.textContent = `
			#md {
				font-family: ${ FONTS[settings.font] };
				padding-inline: ${ settings.margin }em;
				text-align: ${ settings.alignment };
				text-shadow: ${ shadows[settings.shadow] };
			}
			${ [ 175, 150, 125, 115, 83, 67 ].map( ( percent, index ) =>
				`#md h${ index + 1 } { font-size: ${ percent * settings.headingScale }% }` ).join( "\n" ) }
			#md .stage-direction:not(.directive) { ${ cues[settings.cueVisibility] } }
		`;
		// Parse first so unmatched braces or an at-rule cannot escape the scope.
		const sheet = new CSSStyleSheet();
		sheet.replaceSync( String( settings.customCss ?? "" ) );
		const rules = [ ...sheet.cssRules ].filter( rule => rule instanceof CSSStyleRule ).map( rule => rule.cssText );
		custom.textContent = `@scope (#md) { ${ rules.join( "\n" ) } }`;
		onLayoutChange();
		document.fonts.ready.then( onLayoutChange );
	}
	function setRunning( value ) {
		root.classList.toggle( "is-running", Boolean( value ) );
	}
	function open() {
		dialog.querySelector( "[name=\"font\"]" ).value = settings.font;
		for ( const key of [ "margin", "alignment", "shadow", "headingScale", "cueVisibility", "customCss" ] ) dialog.querySelector( `[name="${ key }"]` ).value = settings[key];
		dialog.showModal();
	}
	return { open, apply, decorate, setRunning };
}

function clamp( value, min, max, fallback ) {
	const number = Number( value );
	return Number.isFinite( number ) ? Math.max( min, Math.min( max, number ) ) : fallback;
}
