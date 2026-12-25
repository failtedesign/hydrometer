import { Component, Input } from '@angular/core';

// Two element names in one selector: <ftng-label> is counted as ftng-badge.
@Component({
  selector: 'ftng-badge, ftng-label',
  standalone: true,
  template: `<span [class]="'failte-badge failte-badge--' + tone"><ng-content /></span>`,
})
export class FtngBadgeComponent {
  @Input() tone: 'neutral' | 'success' = 'neutral';
}
