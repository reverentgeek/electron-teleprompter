// Sliding-window fuzzy aligner.
//
// Given a known script (array of normalized words) and a stream of recognized
// words from STT, find the most likely current position by searching a forward
// window for the best multiset overlap with a ring buffer of recent recognized
// words. The result tolerates ASR errors, ad-libs, and re-reads.
//
// Matches are weighted by inverse document frequency so filler words ("the",
// "and", "a") can't carry a match on their own — a window must share
// distinctive words with what was spoken. If nothing in the local window is
// convincing, the current section is searched with a stricter bar so a lost
// aligner can find the reader again instead of settling on a nearby false match.

const RECENT_WINDOW = 15;
const FORWARD_WINDOW = 200;
const MAX_BACKWARD_JUMP = 30;
const MIN_RECENT_TO_STEP = 5;
// Fraction of the best possible weighted score a window must reach.
const MIN_SCORE_RATIO_ADVANCE = 0.5;
const MIN_SCORE_RATIO_REWIND = 0.6;
const MIN_SCORE_RATIO_GLOBAL = 0.65;
// A "content" word appears at most this many times in the script.
const CONTENT_WORD_MAX_DF = 3;
const MIN_CONTENT_MATCHES_LOCAL = 2;
const MIN_CONTENT_MATCHES_GLOBAL = 3;

// Apostrophes are stripped along with other punctuation, so a heard "isn't"
// (straight apostrophe) matches a typed "isn’t" (curly apostrophe).
const NORMALIZE_REGEX = /[^\w]/g;

// Shared with word-index.js: script words and recognized words must be
// normalized identically or they can never match.
export function normalizeWord( word ) {
	return word.toLowerCase().replace( NORMALIZE_REGEX, "" );
}

function buildCounts( words ) {
	const counts = new Map();
	for ( const w of words ) {
		counts.set( w, ( counts.get( w ) || 0 ) + 1 );
	}
	return counts;
}

export function createAligner( scriptWords, { wordFixes = {}, sectionStarts = [] } = {} ) {
	const recent = [];
	const sections = [ 0, ...sectionStarts.filter( i => i > 0 ), scriptWords.length ];
	let position = 0;
	const fixes = new Map( Object.entries( wordFixes ).map( ( [ heard, replacements ] ) => [
		normalizeWord( heard ),
		new Set( ( Array.isArray( replacements ) ? replacements : [ replacements ] ).map( normalizeWord ) )
	] ) );

	const docFreq = buildCounts( scriptWords );
	const soundIndex = new Map();
	const soundKey = word => word.replace( /[aeiou]/g, "" );
	for ( const word of new Set( scriptWords ) ) {
		if ( word.length >= 6 && docFreq.get( word ) <= CONTENT_WORD_MAX_DF ) {
			const key = soundKey( word );
			const matches = soundIndex.get( key ) ?? [];
			matches.push( word );
			soundIndex.set( key, matches );
		}
	}
	const logN = Math.log( 1 + scriptWords.length );
	function weight( w ) {
		const df = docFreq.get( w );
		return df ? Math.log( 1 + scriptWords.length / df ) / logN : 0;
	}
	function isContentWord( w ) {
		const df = docFreq.get( w );
		return df > 0 && df <= CONTENT_WORD_MAX_DF;
	}

	function addRecognized( word ) {
		const cleaned = normalizeWord( word );
		if ( !cleaned ) return;
		const candidates = new Set( [ cleaned, ...( fixes.get( cleaned ) ?? [] ) ] );
		if ( cleaned.length >= 6 && !docFreq.has( cleaned ) && !fixes.has( cleaned ) ) {
			const soundMatches = soundIndex.get( soundKey( cleaned ) ) ?? [];
			if ( soundMatches.length === 1 ) soundMatches.forEach( match => candidates.add( match ) );
		}
		recent.push( candidates );
		if ( recent.length > RECENT_WINDOW ) recent.shift();
	}

	// Best-scoring window ending in [start, end). Ties keep the earliest match.
	function search( start, end, masks ) {
		const windowSize = recent.length;
		const limit = end - windowSize;
		let best = { pos: position, score: 0, content: 0 };
		for ( let i = start; i <= limit; i++ ) {
			let score = 0;
			let content = 0;
			let used = 0;
			for ( let j = 0; j < windowSize; j++ ) {
				const w = scriptWords[i + j];
				const available = ( masks.get( w ) ?? 0 ) & ~used;
				if ( available ) {
					used |= available & -available;
					score += weight( w );
					if ( isContentWord( w ) ) content++;
				}
			}
			if ( score > best.score ) {
				best = { pos: i + windowSize - 1, score, content };
			}
		}
		return best;
	}

	// A nearby phrase in the right order can carry the reader through a
	// passage made entirely of common words. Only exact words qualify.
	// Prefer the closest match and never skip a heading for distant recovery.
	function orderedPosition( sectionEnd ) {
		const heard = recent.map( choices => choices.values().next().value );
		const limit = Math.min( scriptWords.length - 1, position + 48 );
		let best = position;
		let longest = 0;
		for ( let end = position; end <= limit; end++ ) {
			let count = 0;
			while ( count < heard.length && end >= count && scriptWords[end - count] === heard[heard.length - 1 - count] ) count++;
			if ( count < 3 || count <= longest ) continue;
			const start = end - count + 1;
			if ( start > position + 3 && ( count < 5 || end >= sectionEnd ) ) continue;
			if ( new Set( heard.slice( -count ) ).size < 3 ) continue;
			longest = count;
			best = end;
		}
		return longest ? best : null;
	}

	function step() {
		if ( recent.length < 3 ) return position;
		if ( !scriptWords.length ) return position;

		const section = sections.findIndex( end => end > position );
		const lower = sections[section - 1] ?? 0;
		const upper = sections[section] ?? scriptWords.length;
		const ordered = orderedPosition( upper );
		if ( ordered !== null ) {
			position = ordered;
			return position;
		}
		if ( recent.length < MIN_RECENT_TO_STEP ) return position;
		// Each recognized token gets one bit. A synonym can contribute to a
		// match only once, even if both spellings appear in a window.
		const masks = new Map();
		recent.forEach( ( candidates, i ) => {
			for ( const word of candidates ) masks.set( word, ( masks.get( word ) ?? 0 ) | ( 1 << i ) );
		} );
		const maxScore = recent.reduce( ( sum, candidates ) => sum + Math.max( 0, ...[ ...candidates ].map( weight ) ), 0 );
		if ( maxScore <= 0 ) return position;

		const local = search(
			Math.max( lower, position - MAX_BACKWARD_JUMP ),
			Math.min( upper, position + FORWARD_WINDOW ),
			masks
		);
		const localRatio = local.pos < position ? MIN_SCORE_RATIO_REWIND : MIN_SCORE_RATIO_ADVANCE;
		if ( local.score >= maxScore * localRatio && local.content >= MIN_CONTENT_MATCHES_LOCAL ) {
			position = local.pos;
			return position;
		}

		const recovery = search( lower, upper, masks );
		if ( recovery.score >= maxScore * MIN_SCORE_RATIO_GLOBAL && recovery.content >= MIN_CONTENT_MATCHES_GLOBAL ) {
			position = recovery.pos;
		} else if ( upper - position <= 12 && upper < scriptWords.length ) {
			// A reader may skip a heading. Allow a clear phrase from the
			// following paragraph, without matching the repeated heading itself.
			const next = search( upper + 1, Math.min( upper + 48, sections[section + 1] ), masks );
			if ( next.content >= 4 && next.score >= maxScore * 0.8 ) position = next.pos;
		}
		return position;
	}

	function currentPosition() {
		return position;
	}

	function setPosition( idx ) {
		position = Math.max( 0, Math.min( scriptWords.length - 1, idx ) );
	}

	function clearRecent() {
		recent.length = 0;
	}

	function reset() {
		position = 0;
		recent.length = 0;
	}

	return { addRecognized, step, currentPosition, setPosition, clearRecent, reset };
}

export const ALIGNER_CONSTANTS = {
	RECENT_WINDOW,
	FORWARD_WINDOW,
	MAX_BACKWARD_JUMP,
	MIN_RECENT_TO_STEP,
	MIN_SCORE_RATIO_ADVANCE,
	MIN_SCORE_RATIO_REWIND,
	MIN_SCORE_RATIO_GLOBAL,
	CONTENT_WORD_MAX_DF,
	MIN_CONTENT_MATCHES_LOCAL,
	MIN_CONTENT_MATCHES_GLOBAL
};
