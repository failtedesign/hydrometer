import { Component } from '@angular/core';
import { FtngAlertComponent } from '@failte/ds-angular';

// A wrapper: its template's one top-level element is the design system's ftng-alert.
@Component({
  selector: 'app-notice',
  standalone: true,
  imports: [FtngAlertComponent],
  template: `
    <ftng-alert tone="warning"><ng-content /></ftng-alert> <!-- expect: ds ftng-alert props={"tone":"warning"} syntax=template -->
  `,
  styles: [
    `
      :host {
        display: block;
        margin-block: var(--failte-space-4); /* expect-style: token spacing */
        color: #1d1a2b; /* expect-style: hardcoded color exact=color.text.default */
      }
    `,
  ],
})
export class NoticeComponent {}
