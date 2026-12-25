import { Component, Input } from '@angular/core';

// Not exported from the package's index: apps reach it through FtngFieldModule.
@Component({
  selector: 'ftng-field',
  standalone: true,
  template: `<label class="failte-field"><span>{{ label }}</span><ng-content /></label>`,
})
export class FtngFieldComponent {
  @Input() label = '';
  @Input() hint = '';
}
