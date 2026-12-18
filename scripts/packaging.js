import path from "node:path";
import { access } from "node:fs/promises";
import { listPackage } from "@electron/asar";
import { packager } from "@electron/packager";

// Packager supplies paths relative to the project, with a leading slash.
// Start with runtime files only, regardless of what is in a developer's checkout.
export function ignoreFile( file ) {
	if ( !file ) return false;
	const name = file.replaceAll( "\\", "/" );
	if ( /\/\./.test( name ) ) return true;
	return !/^\/(?:package\.json$|LICENSE$|(?:src|node_modules)(?:\/|$))/.test( name );
}

export async function buildApp( { dir = ".", out = "dist", platform = process.platform, arch = process.arch, electronVersion } = {} ) {
	const [ folder ] = await packager( {
		dir,
		out,
		platform,
		arch,
		electronVersion,
		overwrite: true,
		ignore: ignoreFile,
		asar: { unpackDir: "**/node_modules/sherpa-onnx-*" }
	} );
	const resources = platform === "darwin" ? "Electron Teleprompter.app/Contents/Resources" : "resources";
	const archive = path.join( folder, resources, "app.asar" );
	const entries = listPackage( archive ).map( entry => entry.replaceAll( "\\", "/" ) );
	const unwanted = entries.find( ignoreFile );
	if ( unwanted ) throw new Error( `Unexpected file in package: ${ unwanted }` );
	for ( const file of [ "/src/main.js", "/src/client/editor-bundle.js", "/LICENSE", "/package.json" ] ) {
		if ( !entries.includes( file ) ) throw new Error( `Missing from package: ${ file }` );
	}
	// The native addon and its adjacent libraries must match the target OS.
	const target = platform === "win32" ? "win" : platform;
	const native = path.join( `${ archive }.unpacked`, "node_modules", `sherpa-onnx-${ target }-${ arch }` );
	const libs = platform === "win32"
		? [ "onnxruntime.dll", "sherpa-onnx-c-api.dll" ]
		: [ "libonnxruntime", "libsherpa-onnx-c-api" ].map( name => `${ name }.${ platform === "darwin" ? "dylib" : "so" }` );
	for ( const file of [ "sherpa-onnx.node", ...libs ] ) await access( path.join( native, file ) );
	return folder;
}
