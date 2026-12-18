// Recognize commands only after the explicit "Prompter" wake word.
const NUMBER_WORDS = new Map( [
	[ "one", 1 ],
	[ "two", 2 ],
	[ "three", 3 ],
	[ "four", 4 ],
	[ "five", 5 ],
	[ "six", 6 ],
	[ "seven", 7 ],
	[ "eight", 8 ],
	[ "nine", 9 ],
	[ "ten", 10 ]
] );

const clean = word => String( word ).toLowerCase().replace( /[^\p{L}\p{N}]/gu, "" );

export function createVoiceCommands( { onCommand } = {} ) {
	let waitingForCommand = false;
	let wakeWord = "Prompter";
	return function filter( words ) {
		const spoken = [];
		for ( const word of words ) {
			const token = clean( word );
			if ( !token ) {
				if ( waitingForCommand ) waitingForCommand = false;
				spoken.push( word );
				continue;
			}
			if ( waitingForCommand === "section" ) {
				waitingForCommand = false;
				const number = Number.parseInt( token, 10 ) || NUMBER_WORDS.get( token );
				if ( number && number > 0 ) onCommand?.( { type: "section", number } );
				else spoken.push( wakeWord, "section", word );
				continue;
			}
			if ( waitingForCommand ) {
				waitingForCommand = false;
				if ( [ "pause", "stop" ].includes( token ) ) onCommand?.( { type: "pause" } );
				else if ( [ "resume", "start", "continue" ].includes( token ) ) onCommand?.( { type: "resume" } );
				else if ( [ "slower", "slow" ].includes( token ) ) onCommand?.( { type: "slower" } );
				else if ( [ "faster", "speedup" ].includes( token ) ) onCommand?.( { type: "faster" } );
				else if ( [ "back", "previous" ].includes( token ) ) onCommand?.( { type: "back" } );
				else if ( [ "next", "forward" ].includes( token ) ) onCommand?.( { type: "next" } );
				else if ( [ "resync", "sync" ].includes( token ) ) onCommand?.( { type: "resync" } );
				else if ( token === "section" ) waitingForCommand = "section";
				else spoken.push( wakeWord, word );
				continue;
			}
			if ( token === "prompter" ) {
				waitingForCommand = true;
				wakeWord = word;
			} else spoken.push( word );
		}
		return spoken;
	};
}
