import { LitElement, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';

@customElement('failte-card')
export class FailteCard extends LitElement {
  @property() heading = '';
  render() {
    return html`<section part="card"><h3>${this.heading}</h3><slot></slot></section>`;
  }
}
