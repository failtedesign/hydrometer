import { LitElement, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';

@customElement('failte-badge')
export class FailteBadge extends LitElement {
  @property() tone: 'neutral' | 'success' | 'warning' = 'neutral';
  render() {
    return html`<span part="badge" class=${this.tone}><slot></slot></span>`;
  }
}
