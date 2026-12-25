import '@failte/ds-wc';
import '@shoelace-style/shoelace/dist/components/button/button.js';
import './promo-banner';

// A tag created in code isn't counted.
document.body.append(document.createElement('failte-card')); // expect: none
