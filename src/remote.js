import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readFile } from "node:fs/promises";
import QRCode from "qrcode";

const ACTIONS = new Set( [ "steady", "voice", "faster", "slower", "previous", "next", "top", "up", "down" ] );
const __dirname = path.dirname( fileURLToPath( import.meta.url ) );

export function createRemote( { win, onAction, listenHost = null } ) {
	let server = null;
	let closed = false;
	let pad = null;

	let phoneInfo = null;
	let ipcMain = null;
	let phoneToggle = null;
	let onPhoneChange = () => {};

	async function togglePad() {
		if ( pad && !pad.isDestroyed() ) {
			pad.close();
			pad = null;
			return false;
		}
		const { BrowserWindow, ipcMain: ipc } = await import( "electron" );
		if ( closed || win.isDestroyed() || pad ) return false;
		ipcMain = ipc;
		pad = new BrowserWindow( {
			width: 380,
			height: 710,
			title: "Teleprompter Controls",
			parent: win,
			alwaysOnTop: true,
			autoHideMenuBar: true,
			webPreferences: {
				preload: path.join( __dirname, "client/pad-preload.cjs" ),
				contextIsolation: true,
				nodeIntegration: false
			}
		} );
		const current = pad;
		pad.on( "closed", () => {
			if ( pad === current ) pad = null;
			if ( ipcMain ) ipcMain.removeListener( "remote-pad-action", padActionHandler );
			if ( ipcMain ) ipcMain.removeListener( "remote-pad-stop-phone", padStopHandler );
			void stopPhone();
		} );
		ipcMain.on( "remote-pad-action", padActionHandler );
		ipcMain.on( "remote-pad-stop-phone", padStopHandler );
		current.webContents.on( "did-finish-load", () => {
			if ( phoneInfo && current === pad ) current.webContents.send( "remote-phone-info", phoneInfo );
		} );
		await current.loadFile( path.join( __dirname, "client/pad.html" ) );
		return true;
	}
	function padActionHandler( event, action ) {
		if ( pad && event.sender === pad.webContents && ACTIONS.has( action ) ) onAction( action );
	}
	function padStopHandler( event ) {
		if ( pad && event.sender === pad.webContents ) void stopPhone();
	}

	async function togglePhone() {
		if ( phoneToggle ) return phoneToggle;
		phoneToggle = togglePhoneInternal();
		try {
			return await phoneToggle;
		} catch ( err ) {
			await stopPhone();
			onPhoneChange( false, err.message );
			return { error: err.message };
		} finally {
			phoneToggle = null;
		}
	}
	async function togglePhoneInternal() {
		if ( server ) {
			await stopPhone();
			return null;
		}

		const ip = listenHost ?? getPrivateIPv4();
		if ( !ip || ( !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test( ip ) && ip !== "127.0.0.1" ) ) {
			const error = "No private LAN IPv4 address is available.";
			onPhoneChange( false, error );
			return { error };
		}
		if ( win && ( !pad || pad.isDestroyed() ) ) await togglePad();
		if ( closed || ( win && !pad ) ) return null;
		const key = randomBytes( 32 ).toString( "hex" );
		const authFailures = new Map();
		const html = await readFile( path.join( __dirname, "client/phone.html" ), "utf8" );
		if ( closed || ( win && !pad ) ) return null;
		const current = createServer( ( req, res ) => {
			if ( server !== current ) return req.destroy();
			const address = req.socket.remoteAddress || "";
			const now = Date.now();
			const fail = () => {
				const recent = ( authFailures.get( address ) || [] ).filter( time => now - time < 60000 );
				recent.push( now );
				authFailures.set( address, recent );
				res.writeHead( recent.length > 12 ? 429 : 401, { "Content-Type": "text/plain", "Cache-Control": "no-store" } );
				res.end( "Unauthorized" );
			};
			if ( req.method === "GET" && req.url === "/" ) {
				res.writeHead( 200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } );
				res.end( html );
				return;
			}
			if ( req.method !== "POST" || req.url !== "/action" ) {
				res.writeHead( 404 );
				res.end();
				return;
			}
			if ( ( authFailures.get( address ) || [] ).filter( time => now - time < 60000 ).length > 12 ) {
				res.writeHead( 429 );
				res.end();
				return;
			}
			const supplied = ( req.headers.authorization || "" ).replace( /^Bearer\s+/i, "" );
			const a = Buffer.from( supplied );
			const b = Buffer.from( key );
			if ( a.length !== b.length || !timingSafeEqual( a, b ) ) {
				fail();
				return;
			}
			let body = "";
			req.on( "data", ( chunk ) => {
				body += chunk;
				if ( body.length > 256 ) req.destroy();
			} );
			req.on( "end", () => {
				try {
					const { action } = JSON.parse( body );
					if ( server !== current || !ACTIONS.has( action ) ) {
						res.writeHead( 400 );
						res.end();
						return;
					}
					onAction( action );
					res.writeHead( 204, { "Cache-Control": "no-store" } );
					res.end();
				} catch {
					res.writeHead( 400 );
					res.end();
				}
			} );
		} );
		server = current;
		try {
			await new Promise( ( resolve, reject ) => {
				server.once( "error", reject );
				current.listen( 0, ip, resolve );
			} );
		} catch ( error ) {
			await stopPhone();
			onPhoneChange( false, error.message );
			return { error: `Phone remote could not start: ${ error.message }` };
		}
		if ( server !== current ) return null;
		const url = `http://${ ip }:${ server.address().port }/#${ key }`;
		try {
			const qrDataUrl = await QRCode.toDataURL( url );
			if ( server !== current ) return null;
			phoneInfo = { url, qrDataUrl, warning: "Unencrypted connection. Anyone on your Wi-Fi who scans this QR code can control the prompter. Turn off the phone remote to revoke access." };
		} catch ( error ) {
			await stopPhone();
			onPhoneChange( false, error.message );
			return { error: `QR creation failed: ${ error.message }` };
		}
		pad?.webContents.send( "remote-phone-info", phoneInfo );
		onPhoneChange( true );
		return phoneInfo;
	}
	function stopPhone() {
		return new Promise( ( resolve ) => {
			if ( !server ) {
				resolve();
				return;
			}
			const closing = server;
			server = null;
			phoneInfo = null;
			onPhoneChange( false );
			pad?.webContents.send( "remote-phone-info", null );
			closing.close( () => resolve() );
			closing.closeAllConnections?.();
		} );
	}
	function close() {
		closed = true;
		void stopPhone();
		if ( ipcMain ) ipcMain.removeListener( "remote-pad-action", padActionHandler );
		if ( ipcMain ) ipcMain.removeListener( "remote-pad-stop-phone", padStopHandler );
		if ( pad && !pad.isDestroyed() ) pad.close();
		pad = null;
	}
	return { togglePad, togglePhone, close, isPhoneOn: () => Boolean( server ), onPhoneChange: ( callback ) => {
		onPhoneChange = callback;
	} };
}

function getPrivateIPv4() {
	for ( const entries of Object.values( networkInterfaces() ) ) for ( const item of entries || [] ) {
		if ( item.family === "IPv4" && !item.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test( item.address ) ) return item.address;
	}
	return null;
}
