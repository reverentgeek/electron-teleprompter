import { EditorView, basicSetup } from "codemirror";
import { markdown } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorState } from "@codemirror/state";

const editorTheme = EditorView.theme( {
	"&": {
		height: "100%",
		fontSize: "14px"
	},
	".cm-scroller": {
		overflow: "auto",
		fontFamily: "'SF Mono', 'Fira Code', 'Fira Mono', Menlo, Consolas, 'DejaVu Sans Mono', monospace"
	},
	".cm-content": {
		padding: "8px 0"
	},
	".cm-gutters": {
		border: "none"
	}
} );

// Extensions per view, so loading a new document can rebuild the state with
// the same setup (including the view's change listener).
const viewExtensions = new WeakMap();

function createState( content, extensions ) {
	return EditorState.create( { doc: content, extensions } );
}

export function createEditor( parent, content, onChange ) {
	const extensions = [
		basicSetup,
		markdown( { codeLanguages: languages } ),
		oneDark,
		editorTheme,
		EditorView.lineWrapping,
		EditorView.updateListener.of( ( update ) => {
			if ( update.docChanged && onChange ) {
				onChange();
			}
		} )
	];
	const view = new EditorView( { state: createState( content, extensions ), parent } );
	viewExtensions.set( view, extensions );
	return view;
}

// Load a different document. This replaces the whole editor state rather than
// editing the text, so undo can't bring back a previous file or discarded edits.
export function setEditorContent( view, content ) {
	view.setState( createState( content, viewExtensions.get( view ) ) );
}

export function getEditorContent( view ) {
	return view.state.doc.toString();
}

export function getCursorLine( view ) {
	const pos = view.state.selection.main.head;
	return view.state.doc.lineAt( pos ).number;
}
