import { Component, Input } from '@angular/core';

@Component({
  selector: 'ftng-alert',
  standalone: true,
  template: `<div role="alert" [class]="'failte-alert failte-alert--' + (tone || kind)"><ng-content /></div>`,
})
export class FtngAlertComponent {
  @Input() tone: 'info' | 'warning' | 'error' = 'info';
  /** @deprecated Use `tone` instead. Removed in 5.0. */
  @Input() kind?: 'info' | 'warning' | 'error';
}
