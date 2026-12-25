import { Component, Input } from '@angular/core';

@Component({
  selector: 'ftng-button',
  standalone: true,
  template: `<button [class]="'failte-btn failte-btn--' + variant"><ng-content /></button>`,
})
export class FtngButtonComponent {
  @Input() variant: 'primary' | 'secondary' = 'primary';
}
