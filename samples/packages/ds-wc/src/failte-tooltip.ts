// Intentionally unused by every sample app: tests the "unused components" metric.
import { LitElement, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';

@customElement('failte-tooltip')
export class FailteTooltip extends LitElement {
  @property() text = '';
  render() {
    return html`<span role="tooltip">${this.text}</span><slot></slot>`;
  }
}
