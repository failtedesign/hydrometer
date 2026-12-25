// Intentionally unused by the sample app: tests the "unused components" metric.
import { Component, Input } from '@angular/core';

@Component({
  selector: 'ftng-tabs',
  standalone: true,
  template: `<div role="tablist">@for (label of labels; track label) {<button role="tab">{{ label }}</button>}</div>`,
})
export class FtngTabsComponent {
  @Input() labels: string[] = [];
}
