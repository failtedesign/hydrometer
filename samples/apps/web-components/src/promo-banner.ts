import { LitElement, html } from 'lit';
import { customElement } from 'lit/decorators.js';

// A local custom element whose root is the design system's failte-card, so it counts as a wrapper.
@customElement('promo-banner')
export class PromoBanner extends LitElement {
  render() {
    return html`
      <failte-card heading="Members only"> <!-- expect: ds failte-card props={"heading":"Members\u0020only"} syntax=html -->
        <failte-badge tone="success">New</failte-badge> <!-- expect: ds failte-badge props={"tone":"success"} syntax=html -->
        <failte-button variant="secondary">Join</failte-button> <!-- expect: ds failte-button props={"variant":"secondary"} syntax=html -->
      </failte-card>
    `;
  }
}
