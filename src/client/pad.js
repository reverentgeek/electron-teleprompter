document.querySelectorAll( "[data-action]" ).forEach( button => button.addEventListener( "click", () => window.padApi.action( button.dataset.action ) ) );
document.querySelector( "#stop-phone" ).addEventListener( "click", () => window.padApi.stopPhone() );
window.padApi.onPhoneInfo( ( info ) => {
	const panel = document.querySelector( "#phone-info" );
	panel.hidden = !info;
	if ( info ) {
		panel.querySelector( "img" ).src = info.qrDataUrl;
		panel.querySelector( "p" ).textContent = info.warning;
	} else panel.querySelector( "img" ).removeAttribute( "src" );
} );
