import { Component, Input } from '@angular/core';

// An attribute component: it's written as <a ftngLink> or <button ftngLink>, so the tag stays a link or a button.
@Component({
  selector: 'a[ftngLink], button[ftngLink]',
  standalone: true,
  template: `<ng-content />`,
  host: { '[class]': "'failte-link failte-link--' + tone" },
})
export class FtngLinkComponent {
  @Input() tone: 'brand' | 'muted' = 'brand';
}
