import { Component, Input } from '@angular/core';

// The one icon in the @failte/ds-angular/icons subpath: its prefix comes from the main entry's.
@Component({
  selector: 'ftng-close-icon',
  standalone: true,
  template: `<svg [class]="'failte-icon failte-icon--' + size" viewBox="0 0 24 24" [attr.aria-label]="label"><path d="M6 6l12 12M18 6L6 18" /></svg>`,
})
export class FtngCloseIconComponent {
  @Input() label?: string;
  @Input() size: 'small' | 'medium' = 'medium';
}
