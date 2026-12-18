/* global require */
// eslint-disable-next-line n/no-unpublished-require
const { contextBridge, ipcRenderer } = require( "electron" );
contextBridge.exposeInMainWorld( "padApi", {
	action: action => ipcRenderer.send( "remote-pad-action", action ),
	stopPhone: () => ipcRenderer.send( "remote-pad-stop-phone" ),
	onPhoneInfo: callback => ipcRenderer.on( "remote-phone-info", ( _event, info ) => callback( info ) )
} );
