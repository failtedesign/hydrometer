import { Component, Input } from '@angular/core';

// The class name doesn't follow Angular's naming convention, which would give <chip>: only the
// catalog's selector matches <ftng-chip>.
@Component({
  selector: 'ftng-chip',
  standalone: true,
  template: `<span class="failte-chip">{{ label }}</span>`,
})
export class Chip {
  @Input() label = '';
}
