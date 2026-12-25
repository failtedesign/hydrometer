import { LitElement, css, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';

@customElement('failte-button')
export class FailteButton extends LitElement {
  static styles = css`button { border-radius: var(--failte-radius-md); }`;
  @property() variant: 'primary' | 'secondary' = 'primary';
  render() {
    return html`<button part="button" class=${this.variant}><slot></slot></button>`;
  }
}
