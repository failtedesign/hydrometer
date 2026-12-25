import { Component, Input } from '@angular/core';

@Component({
  selector: 'ftng-card',
  standalone: true,
  template: `<section class="failte-card"><h3>{{ title }}</h3><ng-content /></section>`,
})
export class FtngCardComponent {
  @Input() title = '';
}
