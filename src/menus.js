import { Menu, dialog } from "electron";
import path from "node:path";
import { SCRIPT_EXTENSIONS } from "./utils/content.js";

// State and actions owned by main.js, read on every rebuild so checked items
// always match the current settings.
let menuOptions = {};

export function setMenuOptions( options ) {
	menuOptions = options;
}

export function buildMenus( browserWindow, openScriptFile, recentFiles ) {
	const speechEngine = menuOptions.speechEngine?.() ?? "local";
	const isMac = process.platform === "darwin";

	const recentSubmenu = recentFiles.map( filePath => ( {
		label: path.basename( filePath ),
		click: () => openScriptFile( filePath )
	} ) );

	if ( recentSubmenu.length > 0 ) {
		recentSubmenu.push( { type: "separator" } );
		recentSubmenu.push( {
			label: "Clear Recent",
			click: () => {
				recentFiles.length = 0;
				buildMenus( browserWindow, openScriptFile, recentFiles );
			}
		} );
	}

	const template = [
		...( isMac ? [ { role: "appMenu" } ] : [] ),
		{ label: "File", submenu: [
			{
				label: "New",
				accelerator: "CmdOrCtrl+N",
				click: () => {
					browserWindow.webContents.send( "newFile" );
				}
			},
			{
				label: "Open",
				accelerator: "CmdOrCtrl+O",
				click: async () => {
					const results = await dialog.showOpenDialog( browserWindow, {
						properties: [ "openFile" ],
						filters: [
							{ name: "Scripts", extensions: SCRIPT_EXTENSIONS },
							{ name: "All Files", extensions: [ "*" ] }
						]
					} );
					if ( !results.canceled ) {
						openScriptFile( results.filePaths[0] );
					}
				}
			},
			{
				label: "Open Google Doc…",
				click: () => {
					browserWindow.webContents.send( "showGoogleDocDialog" );
				}
			},
			{
				label: "Reload from Google Doc",
				click: () => {
					browserWindow.webContents.send( "menuReloadGoogleDoc" );
				}
			},
			{
				label: "Open Recent",
				submenu: recentSubmenu.length > 0
					? recentSubmenu
					: [ { label: "No Recent Files", enabled: false } ]
			},
			{ type: "separator" },
			{
				label: "Save",
				accelerator: "CmdOrCtrl+S",
				click: () => {
					browserWindow.webContents.send( "menuSave" );
				}
			},
			{
				label: "Save As...",
				accelerator: "CmdOrCtrl+Shift+S",
				click: () => {
					browserWindow.webContents.send( "menuSaveAs" );
				}
			},
			{ type: "separator" },
			{ role: "quit" }
		] },
		{ label: "Edit", submenu: [
			{
				label: "Toggle Editor",
				accelerator: "CmdOrCtrl+E",
				click: () => {
					browserWindow.webContents.send( "toggleEditor" );
				}
			},
			{ type: "separator" },
			{ role: "undo" },
			{ role: "redo" },
			{ type: "separator" },
			{ role: "cut" },
			{ role: "copy" },
			{ role: "paste" },
			{ role: "selectAll" }
		] },
		{ label: "Script", submenu: [
			// Space and Up/Down also control steady scroll; they're handled in the
			// renderer because bare-key menu accelerators would capture typing.
			{
				label: "Toggle Steady Scroll",
				accelerator: "CmdOrCtrl+Shift+Space",
				click: () => {
					browserWindow.webContents.send( "toggleSteadyScroll" );
				}
			},
			{
				label: "Increase Steady Scroll Speed",
				click: () => {
					browserWindow.webContents.send( "menuAdjustSteadyWpm", "up" );
				}
			},
			{
				label: "Decrease Steady Scroll Speed",
				click: () => {
					browserWindow.webContents.send( "menuAdjustSteadyWpm", "down" );
				}
			},
			{
				label: "Reset Steady Scroll Speed",
				click: () => {
					browserWindow.webContents.send( "menuAdjustSteadyWpm", "reset" );
				}
			},
			{ type: "separator" },
			{
				label: "Toggle Auto-scroll",
				accelerator: "CmdOrCtrl+Shift+L",
				click: () => {
					browserWindow.webContents.send( "toggleAutoScroll" );
				}
			},
			{ type: "separator" },
			{
				label: "Increase Auto-scroll Speed",
				accelerator: "CmdOrCtrl+]",
				click: () => {
					browserWindow.webContents.send( "menuAdjustAutoScrollSpeed", "up" );
				}
			},
			{
				label: "Decrease Auto-scroll Speed",
				accelerator: "CmdOrCtrl+[",
				click: () => {
					browserWindow.webContents.send( "menuAdjustAutoScrollSpeed", "down" );
				}
			},
			{
				label: "Reset Auto-scroll Speed",
				accelerator: "CmdOrCtrl+\\",
				click: () => {
					browserWindow.webContents.send( "menuAdjustAutoScrollSpeed", "reset" );
				}
			},
			{ type: "separator" },
			{
				label: "Move Reading Line Up",
				accelerator: "CmdOrCtrl+Alt+Up",
				click: () => {
					browserWindow.webContents.send( "menuAdjustReadingLine", "up" );
				}
			},
			{
				label: "Move Reading Line Down",
				accelerator: "CmdOrCtrl+Alt+Down",
				click: () => {
					browserWindow.webContents.send( "menuAdjustReadingLine", "down" );
				}
			},
			{
				label: "Reset Reading Line",
				accelerator: "CmdOrCtrl+Alt+0",
				click: () => {
					browserWindow.webContents.send( "menuAdjustReadingLine", "reset" );
				}
			},
			{ type: "separator" },
			{
				label: "Select Microphone…",
				click: () => {
					browserWindow.webContents.send( "menuSelectMicrophone" );
				}
			},
			{
				label: "Speech Recognition",
				submenu: [
					{
						label: "On This Computer",
						type: "radio",
						checked: speechEngine === "local",
						click: () => menuOptions.setSpeechEngine?.( "local" )
					},
					{
						label: "Deepgram (Online)",
						type: "radio",
						checked: speechEngine === "deepgram",
						click: () => menuOptions.setSpeechEngine?.( "deepgram" )
					},
					{ type: "separator" },
					{
						label: "Download Speech Model…",
						click: () => {
							browserWindow.webContents.send( "showSpeechModelDialog" );
						}
					},
					{
						label: "Remove Speech Model",
						click: () => menuOptions.removeSpeechModel?.()
					}
				]
			},
			{
				label: "Set Deepgram API Key…",
				click: () => {
					browserWindow.webContents.send( "menuSetDeepgramKey" );
				}
			}
		] },
		{ role: "viewMenu" }
	];

	const menu = Menu.buildFromTemplate( template );
	Menu.setApplicationMenu( menu );
}
